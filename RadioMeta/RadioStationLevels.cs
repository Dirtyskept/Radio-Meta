using System;
using System.Collections.Generic;
using System.Collections.Concurrent;
using System.Globalization;
using System.Linq;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Net;
using MediaBrowser.Model.Services;

namespace RadioMeta;

/// <summary>A station's level for players (1.3.160). GainDb is present only when Ready.</summary>
public sealed class RadioStationLevelResponse
{
    public bool Ready { get; set; }
    public double? Lufs { get; set; }
    public double Seconds { get; set; }
    public double TargetLufs { get; set; }
    public double? GainDb { get; set; }
    /// <summary>Set when a report was not accepted; the rest still describes the stored level.</summary>
    public string? Error { get; set; }
}

public sealed class RadioStationLevelListItem
{
    public string ItemId { get; set; } = string.Empty;
    public string StationName { get; set; } = string.Empty;
    public bool Ready { get; set; }
    public double Lufs { get; set; }
    public double Seconds { get; set; }
    public double GainDb { get; set; }
    public DateTimeOffset UpdatedUtc { get; set; }
}

public sealed class RadioStationLevelListResponse
{
    public string Error { get; set; } = string.Empty;
    public double TargetLufs { get; set; }
    public List<RadioStationLevelListItem> Items { get; set; } = new();
}

// Any signed-in user: a station's level.
[Route("/RadioMeta/StationLevel", "GET")]
[Authenticated]
public sealed class GetRadioStationLevel : IReturn<RadioStationLevelResponse>
{
    public string ItemId { get; set; } = string.Empty;
}

// Any signed-in user's device: one measured stretch for a station.
[Route("/RadioMeta/StationLevel", "POST")]
[Authenticated]
public sealed class PostRadioStationLevel : IReturn<RadioStationLevelResponse>
{
    public string ItemId { get; set; } = string.Empty;
    public double Lufs { get; set; }
    public double Seconds { get; set; }
}

// Admin (settings page): all stored levels.
[Route("/RadioMeta/StationLevels", "GET")]
[Authenticated(Roles = "Admin")]
public sealed class GetRadioStationLevels : IReturn<RadioStationLevelListResponse>
{
}

// Admin (settings page): forget a station's level so it is learned again.
[Route("/RadioMeta/StationLevels/Reset", "POST")]
[Authenticated(Roles = "Admin")]
public sealed class ResetRadioStationLevel : IReturn<RadioStationLevelListResponse>
{
    public string ItemId { get; set; } = string.Empty;
}

/// <summary>
/// Routes for "Auto level radio" (1.3.160). The app measures; Radio Meta stores and
/// shares. A report is accepted only for a live station (an audio item with no
/// running time) and only with sensible numbers (-70..0 LUFS, 20..600 s), so a
/// faulty or hostile client can't wreck a level.
/// </summary>
[Authenticated]
public sealed class RadioStationLevelsApiService : IService, IRequiresRequest
{
    private readonly ILibraryManager _libraryManager;
    private readonly IAuthorizationContext _authorizationContext;

    public RadioStationLevelsApiService(ILibraryManager libraryManager, IAuthorizationContext authorizationContext)
    {
        _libraryManager = libraryManager;
        _authorizationContext = authorizationContext;
    }

    public IRequest Request { get; set; } = null!;

    // Gains are limited on the server too, so even a wrecked level can't ask for
    // more than this (the app limits boosts further).
    internal const double MaxAbsGainDb = 24;

    // A device can't report more listening than time has passed: per caller and
    // station, the seconds of a report must fit in the time since its last
    // accepted report (plus slack). Kept in memory only; old entries are pruned.
    private const double ReportSlackSeconds = 30;
    private static readonly ConcurrentDictionary<string, DateTimeOffset> LastReports = new(StringComparer.Ordinal);

    public object Get(GetRadioStationLevel request)
    {
        var plugin = RadioMetaPlugin.Instance;
        var target = plugin?.GetStationLevelTargetLufs() ?? PluginConfiguration.DefaultStationLevelTargetLufs;
        var itemId = NormalizeItemId(request?.ItemId);
        var caller = GetCaller();
        if (caller?.User is null || !TryGetLiveStation(itemId, caller.User, out _))
        {
            return CreateResponse(null, target);
        }

        return CreateResponse(plugin?.StationLevelStore?.Get(itemId), target);
    }

    public object Post(PostRadioStationLevel request)
    {
        var plugin = RadioMetaPlugin.Instance;
        var target = plugin?.GetStationLevelTargetLufs() ?? PluginConfiguration.DefaultStationLevelTargetLufs;
        var store = plugin?.StationLevelStore;
        var itemId = NormalizeItemId(request?.ItemId);
        if (store is null)
        {
            var notReady = CreateResponse(null, target);
            notReady.Error = "Radio Meta station levels are not available.";
            return notReady;
        }

        if (request is null || itemId.Length == 0 || !RadioStationLevelStore.IsValidReport(request.Lufs, request.Seconds))
        {
            var rejected = CreateResponse(store.Get(itemId), target);
            rejected.Error = "The report was not accepted (loudness must be -70 to 0 LUFS and the stretch 20 to 600 seconds).";
            return rejected;
        }

        var caller = GetCaller();
        if (caller?.User is null || !TryGetLiveStation(itemId, caller.User, out var stationName))
        {
            var rejected = CreateResponse(null, target);
            rejected.Error = "The report was not accepted: the item is not a live station you can play.";
            return rejected;
        }

        var now = DateTimeOffset.UtcNow;
        var reportKey = caller.UserId.ToString(CultureInfo.InvariantCulture) + "|" +
            caller.DeviceId.ToString(CultureInfo.InvariantCulture) + "|" + itemId;
        if (LastReports.TryGetValue(reportKey, out var last) &&
            request.Seconds > (now - last).TotalSeconds + ReportSlackSeconds)
        {
            var rejected = CreateResponse(store.Get(itemId), target);
            rejected.Error = "The report was not accepted: it covers more listening than time has passed since the last report.";
            return rejected;
        }

        var entry = store.Add(itemId, stationName, request.Lufs, request.Seconds, now);
        if (entry is not null)
        {
            LastReports[reportKey] = now;
            PruneLastReports(now);
        }
        var response = CreateResponse(entry ?? store.Get(itemId), target);
        if (entry is null) response.Error = "The report was not accepted.";
        return response;
    }

    public object Get(GetRadioStationLevels request)
    {
        var plugin = RadioMetaPlugin.Instance;
        if (!CallerIsAdmin() || plugin is null)
        {
            return new RadioStationLevelListResponse { Error = "Administrator access is required." };
        }

        return CreateList(plugin);
    }

    public object Post(ResetRadioStationLevel request)
    {
        var plugin = RadioMetaPlugin.Instance;
        if (!CallerIsAdmin() || plugin is null)
        {
            return new RadioStationLevelListResponse { Error = "Administrator access is required." };
        }

        plugin.StationLevelStore?.Remove(NormalizeItemId(request?.ItemId));
        return CreateList(plugin);
    }

    private static RadioStationLevelListResponse CreateList(RadioMetaPlugin plugin)
    {
        var target = plugin.GetStationLevelTargetLufs();
        var store = plugin.StationLevelStore;
        if (store is null)
        {
            return new RadioStationLevelListResponse { TargetLufs = target, Error = "Radio Meta station levels are not available." };
        }

        return new RadioStationLevelListResponse
        {
            TargetLufs = target,
            Items = store.List()
                .OrderBy(entry => entry.StationName, StringComparer.OrdinalIgnoreCase)
                .Select(entry => new RadioStationLevelListItem
                {
                    ItemId = entry.ItemId,
                    StationName = entry.StationName,
                    Ready = entry.Ready,
                    Lufs = Round(entry.Lufs),
                    Seconds = Math.Round(entry.Seconds),
                    GainDb = Round(LimitGain(target - entry.Lufs)),
                    UpdatedUtc = entry.UpdatedUtc
                })
                .ToList()
        };
    }

    internal static RadioStationLevelResponse CreateResponse(RadioStationLevelEntry? entry, double target)
    {
        if (entry is null)
        {
            return new RadioStationLevelResponse { Ready = false, Seconds = 0, TargetLufs = target };
        }

        var response = new RadioStationLevelResponse
        {
            Ready = entry.Ready,
            Lufs = Round(entry.Lufs),
            Seconds = Math.Round(entry.Seconds),
            TargetLufs = target
        };
        if (entry.Ready) response.GainDb = Round(LimitGain(target - entry.Lufs));
        return response;
    }

    internal static double LimitGain(double gainDb) => Math.Clamp(gainDb, -MaxAbsGainDb, MaxAbsGainDb);

    private static void PruneLastReports(DateTimeOffset now)
    {
        if (LastReports.Count < 256) return;
        foreach (var pair in LastReports)
        {
            if (now - pair.Value > TimeSpan.FromHours(1)) LastReports.TryRemove(pair.Key, out _);
        }
    }

    private static double Round(double value) => Math.Round(value, 2);

    // Emby's item ids for clients are numbers; one spelling per item ("0123" -> "123").
    // Anything else (including the admin list's reset of a removed item) is kept as given.
    private static string NormalizeItemId(string? itemId)
    {
        var value = (itemId ?? string.Empty).Trim();
        if (value.Length > 64) return string.Empty;
        return long.TryParse(value, NumberStyles.None, CultureInfo.InvariantCulture, out var internalId) && internalId > 0
            ? internalId.ToString(CultureInfo.InvariantCulture)
            : value;
    }

    private AuthorizationInfo? GetCaller()
    {
        try { return _authorizationContext.GetAuthorizationInfo(Request); }
        catch { return null; }
    }

    // A live station (audio with no running time) that this user is allowed to see.
    private bool TryGetLiveStation(string itemId, User user, out string stationName)
    {
        stationName = string.Empty;
        try
        {
            if (!long.TryParse(itemId, NumberStyles.None, CultureInfo.InvariantCulture, out var internalId) || internalId <= 0) return false;
            var item = _libraryManager.GetItemById(internalId);
            if (item is null || !string.Equals(item.MediaType, "Audio", StringComparison.OrdinalIgnoreCase)) return false;
            if (!item.IsVisible(user)) return false;
            if (item.RunTimeTicks.HasValue && item.RunTimeTicks.Value > 0) return false;
            stationName = (item.Name ?? string.Empty).Trim();
            return true;
        }
        catch
        {
            return false;
        }
    }

    private bool CallerIsAdmin()
    {
        try
        {
            var caller = _authorizationContext.GetAuthorizationInfo(Request);
            return caller?.User?.Policy?.IsAdministrator == true;
        }
        catch
        {
            return false;
        }
    }
}

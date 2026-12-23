using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Net;
using MediaBrowser.Model.Services;

namespace RadioMeta;

public sealed class RadioLearnedSoundIndexUser
{
    public string UserId { get; set; } = string.Empty;
    public string Name { get; set; } = string.Empty;
    public int Count { get; set; }
}

public sealed class RadioLearnedSoundIndexStation
{
    public string StationId { get; set; } = string.Empty;
    public string StationName { get; set; } = string.Empty;
    public int Count { get; set; }
    public DateTimeOffset UpdatedUtc { get; set; }
    public List<RadioLearnedSoundIndexUser> Users { get; set; } = new();
}

public sealed class RadioLearnedSoundIndexResponse
{
    public string Error { get; set; } = string.Empty;
    public bool IsAdmin { get; set; }
    public string UserId { get; set; } = string.Empty;
    public List<RadioLearnedSoundIndexStation> Stations { get; set; } = new();
}

public sealed class RadioLearnedSoundStationResponse
{
    public string Error { get; set; } = string.Empty;
    public string StationId { get; set; } = string.Empty;
    public string StationName { get; set; } = string.Empty;
    public DateTimeOffset UpdatedUtc { get; set; }
    public List<RadioLearnedSound> Sounds { get; set; } = new();
}

public sealed class RadioLearnedSoundPictureResponse
{
    public string Error { get; set; } = string.Empty;
    public string Picture { get; set; } = string.Empty;
}

public sealed class RadioLearnedSoundSaveResponse
{
    public string Error { get; set; } = string.Empty;
    /// <summary>The sound was deleted on the server (the app removes it too).</summary>
    public bool Deleted { get; set; }
    /// <summary>The same sound was already kept under this id (the app uses it instead).</summary>
    public string DuplicateOf { get; set; } = string.Empty;
    public RadioLearnedSound? Sound { get; set; }
}

public sealed class RadioLearnedSoundDeleteResponse
{
    public string Error { get; set; } = string.Empty;
    public int Deleted { get; set; }
}

// Any signed-in user: the stations with learned sounds (the app checks which changed).
[Route("/RadioMeta/LearnedSounds", "GET")]
[Authenticated]
public sealed class GetRadioLearnedSounds : IReturn<RadioLearnedSoundIndexResponse>
{
}

// Any signed-in user: one station's sounds (prints and markers; deleted ones as markers).
[Route("/RadioMeta/LearnedSounds/Station", "GET")]
[Authenticated]
public sealed class GetRadioLearnedSoundStation : IReturn<RadioLearnedSoundStationResponse>
{
    public string StationId { get; set; } = string.Empty;
}

// Any signed-in user: a sound's picture for the editor (base64, 48 bands per step).
[Route("/RadioMeta/LearnedSounds/Picture", "GET")]
[Authenticated]
public sealed class GetRadioLearnedSoundPicture : IReturn<RadioLearnedSoundPictureResponse>
{
    public string StationId { get; set; } = string.Empty;
    public string SoundId { get; set; } = string.Empty;
}

// Any signed-in user: add a sound, or change the markers of one they taught (admins: any).
[Route("/RadioMeta/LearnedSounds/Sound", "POST")]
[Authenticated]
public sealed class PostRadioLearnedSound : IReturn<RadioLearnedSoundSaveResponse>
{
    public string StationId { get; set; } = string.Empty;
    public string Id { get; set; } = string.Empty;
    public string Kind { get; set; } = string.Empty;
    public string Bits { get; set; } = string.Empty;
    public int Anchor { get; set; }
    public int? LiftAnchor { get; set; }
    public int? LearnedAnchor { get; set; }
    public double? StepSeconds { get; set; }
    public double? TapOffset { get; set; }
    public DateTimeOffset LearnedAt { get; set; }
    public bool Edited { get; set; }
    /// <summary>Optional: the editor picture (base64).</summary>
    public string Picture { get; set; } = string.Empty;
}

// Any signed-in user deletes their own sounds; an administrator deletes anyone's:
// the given ids, or a station's, or one user's (optionally on one station).
[Route("/RadioMeta/LearnedSounds/Delete", "POST")]
[Authenticated]
public sealed class DeleteRadioLearnedSounds : IReturn<RadioLearnedSoundDeleteResponse>
{
    public string StationId { get; set; } = string.Empty;
    public List<string> SoundIds { get; set; } = new();
    /// <summary>Whose sounds (an Emby user id). Not called UserId, which Emby may treat as the caller.</summary>
    public string OfUserId { get; set; } = string.Empty;
}

/// <summary>
/// Routes for shared learned break sounds (1.3.167). Reading needs only a sign-in;
/// a sound is added or changed only for a station the caller can see; its maker or
/// an administrator may change or delete it. The server checks this, not the app.
/// </summary>
[Authenticated]
public sealed class RadioLearnedSoundsApiService : IService, IRequiresRequest
{
    private readonly ILibraryManager _libraryManager;
    private readonly IAuthorizationContext _authorizationContext;

    public RadioLearnedSoundsApiService(ILibraryManager libraryManager, IAuthorizationContext authorizationContext)
    {
        _libraryManager = libraryManager;
        _authorizationContext = authorizationContext;
    }

    public IRequest Request { get; set; } = null!;

    public object Get(GetRadioLearnedSounds request)
    {
        var store = RadioMetaPlugin.Instance?.LearnedSoundStore;
        var caller = GetCaller();
        if (store is null || caller?.User is null)
        {
            return new RadioLearnedSoundIndexResponse { Error = "Radio Meta learned sounds are not available." };
        }

        var isAdmin = caller.User.Policy?.IsAdministrator == true;
        return new RadioLearnedSoundIndexResponse
        {
            IsAdmin = isAdmin,
            UserId = UserIdText(caller),
            // A user sees only stations they can play (admins: all, to manage them).
            Stations = store.ListStations()
                .Where(station => isAdmin || TryGetStation(station.StationId, caller.User, out _))
                .OrderBy(station => station.StationName, StringComparer.OrdinalIgnoreCase)
                .Select(station => new RadioLearnedSoundIndexStation
                {
                    StationId = station.StationId,
                    StationName = station.StationName,
                    UpdatedUtc = station.UpdatedUtc,
                    Count = station.Sounds.Count(sound => !sound.Deleted),
                    Users = station.Sounds.Where(sound => !sound.Deleted)
                        .GroupBy(sound => sound.CreatedByUserId, StringComparer.OrdinalIgnoreCase)
                        .Select(group => new RadioLearnedSoundIndexUser
                        {
                            UserId = group.Key,
                            Name = group.Select(sound => sound.CreatedByName).LastOrDefault(name => !string.IsNullOrWhiteSpace(name)) ?? string.Empty,
                            Count = group.Count()
                        })
                        .OrderBy(user => user.Name, StringComparer.OrdinalIgnoreCase)
                        .ToList()
                })
                .ToList()
        };
    }

    public object Get(GetRadioLearnedSoundStation request)
    {
        var store = RadioMetaPlugin.Instance?.LearnedSoundStore;
        var stationId = NormalizeStationId(request?.StationId);
        var caller = GetCaller();
        if (store is null || caller?.User is null)
        {
            return new RadioLearnedSoundStationResponse { Error = "Radio Meta learned sounds are not available.", StationId = stationId };
        }

        var station = stationId.Length == 0 || !CanSee(stationId, caller.User) ? null : store.GetStation(stationId);
        if (station is null)
        {
            return new RadioLearnedSoundStationResponse { StationId = stationId };
        }

        return new RadioLearnedSoundStationResponse
        {
            StationId = station.StationId,
            StationName = station.StationName,
            UpdatedUtc = station.UpdatedUtc,
            Sounds = station.Sounds
        };
    }

    public object Get(GetRadioLearnedSoundPicture request)
    {
        var store = RadioMetaPlugin.Instance?.LearnedSoundStore;
        var caller = GetCaller();
        if (store is null || caller?.User is null)
        {
            return new RadioLearnedSoundPictureResponse { Error = "Radio Meta learned sounds are not available." };
        }

        var stationId = NormalizeStationId(request?.StationId);
        var soundId = (request?.SoundId ?? string.Empty).Trim();
        var station = stationId.Length == 0 || !CanSee(stationId, caller.User) ? null : store.GetStation(stationId);
        if (station is null || !station.Sounds.Any(sound => sound.Id == soundId && !sound.Deleted && sound.HasPicture))
        {
            return new RadioLearnedSoundPictureResponse { Error = "No picture is kept for this sound." };
        }

        var picture = store.GetPicture(soundId);
        return picture is null
            ? new RadioLearnedSoundPictureResponse { Error = "No picture is kept for this sound." }
            : new RadioLearnedSoundPictureResponse { Picture = Convert.ToBase64String(picture) };
    }

    public object Post(PostRadioLearnedSound request)
    {
        var store = RadioMetaPlugin.Instance?.LearnedSoundStore;
        var caller = GetCaller();
        if (store is null || caller?.User is null)
        {
            return new RadioLearnedSoundSaveResponse { Error = "Radio Meta learned sounds are not available." };
        }

        var stationId = NormalizeStationId(request?.StationId);
        var soundId = (request?.Id ?? string.Empty).Trim();
        if (request is null || stationId.Length == 0 || !RadioLearnedSoundStore.IsValidId(soundId) ||
            !RadioLearnedSoundStore.IsValidKind(request.Kind))
        {
            return new RadioLearnedSoundSaveResponse { Error = "The sound was not accepted (station, id or kind is missing or wrong)." };
        }

        if (!TryGetStation(stationId, caller.User, out var stationName))
        {
            return new RadioLearnedSoundSaveResponse { Error = "The sound was not accepted: the station is not an item you can play." };
        }

        if ((request.Bits?.Length ?? 0) > RadioLearnedSoundStore.MaxBitsTextLength ||
            (request.Picture?.Length ?? 0) > RadioLearnedSoundStore.MaxPictureTextLength)
        {
            return new RadioLearnedSoundSaveResponse { Error = "The sound was not accepted (too large)." };
        }
        if (request.StepSeconds is double step && (double.IsNaN(step) || step <= 0 || step > 1))
        {
            return new RadioLearnedSoundSaveResponse { Error = "The sound was not accepted (step length is wrong)." };
        }
        if (request.TapOffset is double tap && (double.IsNaN(tap) || double.IsInfinity(tap) || Math.Abs(tap) > 60))
        {
            return new RadioLearnedSoundSaveResponse { Error = "The sound was not accepted (tap timing is wrong)." };
        }

        byte[]? picture = null;
        if (!string.IsNullOrEmpty(request.Picture))
        {
            try { picture = Convert.FromBase64String(request.Picture); }
            catch (FormatException) { picture = null; }
            if (picture is not null && picture.Length > RadioLearnedSoundStore.MaxPictureBytes) picture = null;
        }

        var incoming = new RadioLearnedSound
        {
            Id = soundId,
            Kind = request.Kind,
            Bits = request.Bits ?? string.Empty,
            Anchor = request.Anchor,
            LiftAnchor = request.LiftAnchor,
            LearnedAnchor = request.LearnedAnchor,
            StepSeconds = request.StepSeconds,
            TapOffset = request.TapOffset,
            LearnedAt = request.LearnedAt,
            Edited = request.Edited
        };
        var result = store.Save(stationId, stationName, incoming, picture, UserIdText(caller),
            (caller.User.Name ?? string.Empty).Trim(), caller.User.Policy?.IsAdministrator == true, DateTimeOffset.UtcNow);
        return new RadioLearnedSoundSaveResponse
        {
            Error = result.Error ?? string.Empty,
            Deleted = result.Deleted,
            DuplicateOf = result.DuplicateOf ?? string.Empty,
            Sound = result.Sound
        };
    }

    public object Post(DeleteRadioLearnedSounds request)
    {
        var store = RadioMetaPlugin.Instance?.LearnedSoundStore;
        var caller = GetCaller();
        if (store is null || caller?.User is null)
        {
            return new RadioLearnedSoundDeleteResponse { Error = "Radio Meta learned sounds are not available." };
        }

        var stationId = NormalizeStationId(request?.StationId);
        var ids = request?.SoundIds?.Select(id => (id ?? string.Empty).Trim())
            .Where(RadioLearnedSoundStore.IsValidId).ToList();
        var ofUser = (request?.OfUserId ?? string.Empty).Trim();
        if (stationId.Length == 0 && (ids is null || ids.Count == 0) && ofUser.Length == 0)
        {
            return new RadioLearnedSoundDeleteResponse { Error = "Nothing to delete was given." };
        }

        var deleted = store.Delete(stationId.Length == 0 ? null : stationId, ids is { Count: > 0 } ? ids : null,
            ofUser.Length == 0 ? null : ofUser, UserIdText(caller), caller.User.Policy?.IsAdministrator == true,
            DateTimeOffset.UtcNow);
        return new RadioLearnedSoundDeleteResponse { Deleted = deleted };
    }

    // Emby's item ids for clients are numbers; one spelling per item ("0123" -> "123").
    private static string NormalizeStationId(string? itemId)
    {
        var value = (itemId ?? string.Empty).Trim();
        return long.TryParse(value, NumberStyles.None, CultureInfo.InvariantCulture, out var internalId) && internalId > 0
            ? internalId.ToString(CultureInfo.InvariantCulture)
            : string.Empty;
    }

    private static string UserIdText(AuthorizationInfo caller) =>
        caller.User?.Id.ToString("N", CultureInfo.InvariantCulture) ?? string.Empty;

    private AuthorizationInfo? GetCaller()
    {
        try { return _authorizationContext.GetAuthorizationInfo(Request); }
        catch { return null; }
    }

    private bool CanSee(string stationId, User user) =>
        user.Policy?.IsAdministrator == true || TryGetStation(stationId, user, out _);

    // A live station this user can see, as Embience counts one: audio or a channel
    // item with no running time, a .strm link, or a Live TV channel.
    private bool TryGetStation(string itemId, User user, out string stationName)
    {
        stationName = string.Empty;
        try
        {
            if (!long.TryParse(itemId, NumberStyles.None, CultureInfo.InvariantCulture, out var internalId) || internalId <= 0) return false;
            var item = _libraryManager.GetItemById(internalId);
            if (item is null || !item.IsVisible(user)) return false;
            var noRunTime = !item.RunTimeTicks.HasValue || item.RunTimeTicks.Value <= 0;
            var typeName = item.GetType().Name;
            var strm = (item.Path ?? string.Empty).EndsWith(".strm", StringComparison.OrdinalIgnoreCase);
            var live = strm ||
                (noRunTime && string.Equals(item.MediaType, "Audio", StringComparison.OrdinalIgnoreCase)) ||
                (noRunTime && typeName.StartsWith("Channel", StringComparison.Ordinal)) ||
                typeName.Contains("TvChannel", StringComparison.Ordinal);
            if (!live) return false;
            stationName = (item.Name ?? string.Empty).Trim();
            return true;
        }
        catch
        {
            return false;
        }
    }
}

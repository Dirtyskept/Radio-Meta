using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.Json;

namespace RadioMeta;

/// <summary>
/// Per-station loudness levels for "Auto level radio" (1.3.160). Players (the
/// Embience app) measure each station's loudness (LUFS, ITU-R BS.1770, silence
/// gated out) and report stretches of at least 20 s; this store keeps one running
/// average per station so every device shares the same level, and saves it to disk.
///
/// Averaging is weighted by seconds and done in the power domain (LUFS -> power ->
/// average -> LUFS). The weight of the stored value is capped at 60 minutes, so new
/// listening slowly takes over when a station changes its sound. Seconds keeps
/// growing (total measured); only the weighting is capped.
/// </summary>
public sealed class RadioStationLevelStore
{
    public const double ReadySeconds = 120;
    public const double MaxWeightSeconds = 3600;
    public const double MinReportSeconds = 20;
    public const double MaxReportSeconds = 600;
    public const double MinLufs = -70;
    public const double MaxLufs = 0;
    private const int MaxStations = 5000;

    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        WriteIndented = true,
        PropertyNameCaseInsensitive = true
    };

    private readonly string _filePath;
    private readonly Action<string>? _logError;
    private readonly object _gate = new();
    private readonly Dictionary<string, RadioStationLevelEntry> _entries = new(StringComparer.OrdinalIgnoreCase);

    public RadioStationLevelStore(string filePath, Action<string>? logError = null)
    {
        _filePath = filePath ?? throw new ArgumentNullException(nameof(filePath));
        _logError = logError;
        Load();
    }

    /// <summary>True when a report's numbers make sense (the item check is done by the caller).</summary>
    public static bool IsValidReport(double lufs, double seconds) =>
        !double.IsNaN(lufs) && !double.IsInfinity(lufs) && lufs >= MinLufs && lufs <= MaxLufs &&
        !double.IsNaN(seconds) && !double.IsInfinity(seconds) && seconds >= MinReportSeconds && seconds <= MaxReportSeconds;

    /// <summary>Adds one measured stretch to the station's running average. Returns the new entry, or null if rejected.</summary>
    public RadioStationLevelEntry? Add(string itemId, string stationName, double lufs, double seconds, DateTimeOffset now)
    {
        if (string.IsNullOrWhiteSpace(itemId) || !IsValidReport(lufs, seconds)) return null;
        itemId = itemId.Trim();
        lock (_gate)
        {
            if (!_entries.TryGetValue(itemId, out var entry))
            {
                if (_entries.Count >= MaxStations) return null;
                entry = new RadioStationLevelEntry { ItemId = itemId };
                _entries[itemId] = entry;
            }

            entry.Lufs = CombineLufs(entry.Lufs, entry.WeightSeconds, lufs, seconds);
            entry.WeightSeconds = Math.Min(MaxWeightSeconds, entry.WeightSeconds + seconds);
            entry.Seconds += seconds;
            entry.UpdatedUtc = now;
            if (!string.IsNullOrWhiteSpace(stationName)) entry.StationName = stationName.Trim();
            Save();
            return entry.Clone();
        }
    }

    /// <summary>
    /// The power-domain, seconds-weighted average. The stored value's weight is capped
    /// so that, together with the new stretch, it never counts for more than
    /// MaxWeightSeconds.
    /// </summary>
    public static double CombineLufs(double oldLufs, double oldWeight, double newLufs, double newSeconds)
    {
        var effectiveOld = Math.Max(0, Math.Min(oldWeight, MaxWeightSeconds - newSeconds));
        if (effectiveOld <= 0) return newLufs;
        var oldPower = Math.Pow(10, oldLufs / 10);
        var newPower = Math.Pow(10, newLufs / 10);
        var power = (oldPower * effectiveOld + newPower * newSeconds) / (effectiveOld + newSeconds);
        return 10 * Math.Log10(power);
    }

    public RadioStationLevelEntry? Get(string itemId)
    {
        if (string.IsNullOrWhiteSpace(itemId)) return null;
        lock (_gate)
        {
            return _entries.TryGetValue(itemId.Trim(), out var entry) ? entry.Clone() : null;
        }
    }

    public List<RadioStationLevelEntry> List()
    {
        lock (_gate)
        {
            return _entries.Values.Select(entry => entry.Clone()).ToList();
        }
    }

    public bool Remove(string itemId)
    {
        if (string.IsNullOrWhiteSpace(itemId)) return false;
        lock (_gate)
        {
            if (!_entries.Remove(itemId.Trim())) return false;
            Save();
            return true;
        }
    }

    private void Load()
    {
        try
        {
            if (!File.Exists(_filePath)) return;
            var loaded = JsonSerializer.Deserialize<List<RadioStationLevelEntry>>(File.ReadAllText(_filePath), JsonOptions);
            if (loaded is null) return;
            foreach (var entry in loaded)
            {
                if (entry is null || string.IsNullOrWhiteSpace(entry.ItemId) ||
                    double.IsNaN(entry.Lufs) || double.IsInfinity(entry.Lufs) ||
                    !(entry.Seconds > 0) || _entries.Count >= MaxStations) continue;
                entry.ItemId = entry.ItemId.Trim();
                entry.Lufs = Math.Clamp(entry.Lufs, MinLufs, MaxLufs);
                // An older or hand-edited file without a weight counts its measured seconds.
                entry.WeightSeconds = entry.WeightSeconds > 0
                    ? Math.Min(entry.WeightSeconds, MaxWeightSeconds)
                    : Math.Min(entry.Seconds, MaxWeightSeconds);
                _entries[entry.ItemId] = entry;
            }
        }
        catch (Exception ex)
        {
            _logError?.Invoke("Radio station levels could not be loaded (" + ex.GetType().Name + ").");
        }
    }

    private void Save()
    {
        var temporaryPath = _filePath + ".tmp";
        try
        {
            var directory = Path.GetDirectoryName(_filePath);
            if (!string.IsNullOrWhiteSpace(directory)) Directory.CreateDirectory(directory);
            var json = JsonSerializer.Serialize(_entries.Values.OrderBy(entry => entry.ItemId, StringComparer.Ordinal).ToList(), JsonOptions);
            File.WriteAllText(temporaryPath, json);
            File.Move(temporaryPath, _filePath, overwrite: true);
        }
        catch (Exception ex)
        {
            _logError?.Invoke("Radio station levels could not be saved (" + ex.GetType().Name + ").");
            try { if (File.Exists(temporaryPath)) File.Delete(temporaryPath); } catch { }
        }
    }
}

public sealed class RadioStationLevelEntry
{
    public string ItemId { get; set; } = string.Empty;
    public string StationName { get; set; } = string.Empty;
    /// <summary>Running average loudness (LUFS).</summary>
    public double Lufs { get; set; }
    /// <summary>Total seconds ever measured (keeps growing).</summary>
    public double Seconds { get; set; }
    /// <summary>Weight of the stored average, capped at 60 minutes.</summary>
    public double WeightSeconds { get; set; }
    public DateTimeOffset UpdatedUtc { get; set; }

    public bool Ready => Seconds >= RadioStationLevelStore.ReadySeconds;

    public RadioStationLevelEntry Clone() => (RadioStationLevelEntry)MemberwiseClone();
}

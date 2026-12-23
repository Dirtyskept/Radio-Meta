using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace RadioMeta;

/// <summary>
/// Learned break sounds shared by every user (1.3.167). Players (the Embience app)
/// teach a station's break starts and ends; each sound is a fingerprint (one 32-bit
/// print per ~23 ms step) with its markers and, optionally, a picture (loudness by
/// pitch, 48 bands per step) for the app's editor. One person teaches a station and
/// every user's app gets it from here. The playable sound clips stay on the device
/// that made them.
///
/// Files: one JSON file per station in the store folder, pictures in "pictures".
/// A deleted sound is kept as a marker (Deleted, no prints) for 90 days, so devices
/// that still have it remove it too.
/// </summary>
public sealed class RadioLearnedSoundStore
{
    public const int MaxBitsSteps = 1000;
    public const int MaxPictureBytes = 1000 * 48;
    public const int MaxSoundsPerStation = 200;
    /// <summary>Kept per station including deleted markers (the oldest markers go first).</summary>
    public const int MaxRecordsPerStation = 1000;
    public const int MaxStations = 5000;
    public const int MaxSoundsPerUser = 3000;
    /// <summary>Longest base64 text accepted for prints and pictures (before decoding).</summary>
    public static int MaxBitsTextLength => (MaxBitsSteps * 4 + 2) / 3 * 4;
    public static int MaxPictureTextLength => (MaxPictureBytes + 2) / 3 * 4;
    private static readonly TimeSpan DeletedKeptFor = TimeSpan.FromDays(90);
    private static readonly Regex IdPattern = new("^[A-Za-z0-9-]{1,64}$", RegexOptions.CultureInvariant);
    private static readonly HashSet<string> Kinds = new(StringComparer.Ordinal) { "start", "end", "notBreak", "notEnd" };

    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        WriteIndented = false,
        PropertyNameCaseInsensitive = true
    };

    private readonly string _folder;
    private readonly string _pictureFolder;
    private readonly Action<string>? _logError;
    private readonly object _gate = new();
    private readonly Dictionary<string, RadioLearnedStation> _stations = new(StringComparer.Ordinal);

    public RadioLearnedSoundStore(string folder, Action<string>? logError = null)
    {
        _folder = folder ?? throw new ArgumentNullException(nameof(folder));
        _pictureFolder = Path.Combine(_folder, "pictures");
        _logError = logError;
        Directory.CreateDirectory(_folder);
        Directory.CreateDirectory(_pictureFolder);
        Load();
    }

    public static bool IsValidId(string? id) => id is not null && IdPattern.IsMatch(id);
    public static bool IsValidKind(string? kind) => kind is not null && Kinds.Contains(kind);

    /// <summary>Every station with sounds (deleted markers left out of the counts).</summary>
    public List<RadioLearnedStation> ListStations()
    {
        lock (_gate)
        {
            PruneDeleted(DateTimeOffset.UtcNow);
            return _stations.Values.Select(Copy).ToList();
        }
    }

    public RadioLearnedStation? GetStation(string stationId)
    {
        lock (_gate)
        {
            return _stations.TryGetValue(stationId, out var station) ? Copy(station) : null;
        }
    }

    public byte[]? GetPicture(string soundId)
    {
        if (!IsValidId(soundId)) return null;
        try
        {
            var path = PicturePath(soundId);
            return File.Exists(path) ? File.ReadAllBytes(path) : null;
        }
        catch (Exception ex)
        {
            _logError?.Invoke("Radio Meta learned sounds: a picture could not be read (" + ex.GetType().Name + ").");
            return null;
        }
    }

    /// <summary>
    /// Adds a new sound or updates an existing one's markers. A new sound that matches
    /// one already kept closely enough is not added: the kept one is returned
    /// (duplicateOf set). Updating or picture-adding is allowed for its maker or an
    /// administrator. Returns the stored sound, or an error.
    /// </summary>
    public RadioLearnedSaveResult Save(string stationId, string stationName, RadioLearnedSound incoming,
        byte[]? picture, string userId, string userName, bool isAdmin, DateTimeOffset now)
    {
        lock (_gate)
        {
            if (!_stations.TryGetValue(stationId, out var station))
            {
                if (_stations.Count >= MaxStations) return RadioLearnedSaveResult.Fail("Too many stations have learned sounds.");
                station = new RadioLearnedStation { StationId = stationId, StationName = stationName };
                _stations[stationId] = station;
            }
            if (!string.IsNullOrWhiteSpace(stationName)) station.StationName = stationName;

            var existing = station.Sounds.FirstOrDefault(sound => sound.Id == incoming.Id);
            if (existing is not null)
            {
                if (existing.Deleted) return RadioLearnedSaveResult.Fail("This sound was deleted.", deleted: true);
                if (!isAdmin && !string.Equals(existing.CreatedByUserId, userId, StringComparison.OrdinalIgnoreCase))
                {
                    return RadioLearnedSaveResult.Fail("Only the user who taught this sound, or an administrator, can change it.");
                }
                var steps = existing.Steps;
                existing.Anchor = ClampAnchor(incoming.Anchor, steps);
                existing.LiftAnchor = ClampLift(existing.Kind, existing.Anchor, incoming.LiftAnchor, steps);
                existing.TapOffset = incoming.TapOffset;
                existing.Edited = existing.Edited || incoming.Edited;
                if (picture is not null && !existing.HasPicture && WritePicture(existing.Id, picture, steps)) existing.HasPicture = true;
                existing.UpdatedUtc = now;
                station.UpdatedUtc = now;
                Save(station);
                return RadioLearnedSaveResult.Ok(Copy(existing), null);
            }

            // A deleted sound of the same id elsewhere: not brought back.
            if (_stations.Values.Any(other => other.Sounds.Any(sound => sound.Id == incoming.Id)))
            {
                return RadioLearnedSaveResult.Fail("A sound with this id is kept for another station.");
            }

            var bits = DecodeBits(incoming.Bits);
            if (bits.Length == 0 || bits.Length > MaxBitsSteps)
            {
                return RadioLearnedSaveResult.Fail("The sound was not accepted (its prints are missing or too long).");
            }
            var duplicate = station.Sounds.FirstOrDefault(sound =>
                !sound.Deleted && sound.Kind == incoming.Kind && IsSameSound(sound, bits, incoming.Anchor, incoming.StepSeconds));
            var mayChangeDuplicate = duplicate is not null &&
                (isAdmin || string.Equals(duplicate.CreatedByUserId, userId, StringComparison.OrdinalIgnoreCase));
            // An edited sound matching someone else's unedited one is kept as its own
            // (its maker's edit isn't thrown away); otherwise the sound is kept once.
            if (duplicate is not null && !(incoming.Edited && !duplicate.Edited && !mayChangeDuplicate))
            {
                // The edited one is kept.
                if (incoming.Edited && !duplicate.Edited)
                {
                    duplicate.Anchor = ClampAnchor(incoming.Anchor, duplicate.Steps);
                    duplicate.LiftAnchor = ClampLift(duplicate.Kind, duplicate.Anchor, incoming.LiftAnchor, duplicate.Steps);
                    duplicate.Edited = true;
                    duplicate.UpdatedUtc = now;
                    station.UpdatedUtc = now;
                    Save(station);
                }
                else if (duplicate.Sightings < int.MaxValue)
                {
                    // (Counted in memory; saved with the next change.)
                    duplicate.Sightings += 1;
                }
                return RadioLearnedSaveResult.Ok(Copy(duplicate), duplicate.Id);
            }

            if (station.Sounds.Count(sound => !sound.Deleted) >= MaxSoundsPerStation)
            {
                return RadioLearnedSaveResult.Fail("This station already has " + MaxSoundsPerStation + " learned sounds.");
            }
            if (_stations.Values.Sum(other => other.Sounds.Count(sound => !sound.Deleted &&
                    string.Equals(sound.CreatedByUserId, userId, StringComparison.OrdinalIgnoreCase))) >= MaxSoundsPerUser)
            {
                return RadioLearnedSaveResult.Fail("You already have " + MaxSoundsPerUser + " learned sounds.");
            }
            // Room for the new record: the oldest deleted markers go first.
            while (station.Sounds.Count >= MaxRecordsPerStation)
            {
                var oldest = station.Sounds.Where(sound => sound.Deleted).OrderBy(sound => sound.UpdatedUtc).FirstOrDefault();
                if (oldest is null) return RadioLearnedSaveResult.Fail("This station has too many learned sounds.");
                station.Sounds.Remove(oldest);
            }

            var added = new RadioLearnedSound
            {
                Id = incoming.Id,
                Kind = incoming.Kind,
                // Stored in its plain form (no padding or spaces).
                Bits = EncodeBits(bits),
                Anchor = ClampAnchor(incoming.Anchor, bits.Length),
                LearnedAnchor = incoming.LearnedAnchor is int learned ? ClampAnchor(learned, bits.Length) : null,
                StepSeconds = incoming.StepSeconds,
                TapOffset = incoming.TapOffset,
                LearnedAt = incoming.LearnedAt == default ? now : incoming.LearnedAt,
                Edited = incoming.Edited,
                CreatedByUserId = userId,
                CreatedByName = userName,
                UpdatedUtc = now,
                Sightings = 1
            };
            added.LiftAnchor = ClampLift(added.Kind, added.Anchor, incoming.LiftAnchor, bits.Length);
            if (picture is not null && WritePicture(added.Id, picture, bits.Length)) added.HasPicture = true;
            station.Sounds.Add(added);
            station.UpdatedUtc = now;
            Save(station);
            return RadioLearnedSaveResult.Ok(Copy(added), null);
        }
    }

    /// <summary>
    /// Deletes sounds: the given ids, or all of one user's, or a whole station
    /// (optionally only one user's there). A non-administrator deletes only their own.
    /// Returns how many were deleted.
    /// </summary>
    public int Delete(string? stationId, IReadOnlyCollection<string>? soundIds, string? ofUserId,
        string callerUserId, bool isAdmin, DateTimeOffset now)
    {
        lock (_gate)
        {
            var ids = soundIds is null ? null : new HashSet<string>(soundIds, StringComparer.Ordinal);
            var count = 0;
            foreach (var station in _stations.Values)
            {
                if (!string.IsNullOrEmpty(stationId) && station.StationId != stationId) continue;
                var changed = false;
                foreach (var sound in station.Sounds)
                {
                    if (sound.Deleted) continue;
                    if (ids is not null && !ids.Contains(sound.Id)) continue;
                    if (!string.IsNullOrEmpty(ofUserId) &&
                        !string.Equals(sound.CreatedByUserId, ofUserId, StringComparison.OrdinalIgnoreCase)) continue;
                    if (ids is null && string.IsNullOrEmpty(stationId) && string.IsNullOrEmpty(ofUserId)) continue;
                    if (!isAdmin && !string.Equals(sound.CreatedByUserId, callerUserId, StringComparison.OrdinalIgnoreCase)) continue;
                    MarkDeleted(sound, now);
                    changed = true;
                    count++;
                }
                if (changed)
                {
                    station.UpdatedUtc = now;
                    Save(station);
                }
            }
            return count;
        }
    }

    private void MarkDeleted(RadioLearnedSound sound, DateTimeOffset now)
    {
        sound.Deleted = true;
        sound.Bits = string.Empty;
        sound.HasPicture = false;
        sound.UpdatedUtc = now;
        try
        {
            var path = PicturePath(sound.Id);
            if (File.Exists(path)) File.Delete(path);
        }
        catch (Exception ex)
        {
            _logError?.Invoke("Radio Meta learned sounds: a picture could not be deleted (" + ex.GetType().Name + ").");
        }
    }

    /// <summary>
    /// The same sound learned twice: the prints from each marker on (the break's own
    /// sound, not what came before), best of a small shift either way, differ in under
    /// a quarter of their bits over at least 2 seconds. Different sound differs in
    /// about half.
    /// </summary>
    internal static int ClampAnchor(int anchor, int steps) => Math.Clamp(anchor, 0, Math.Max(0, steps - 1));

    /// <summary>A lift marker only on a break start, after the duck and inside the prints; else none.</summary>
    internal static int? ClampLift(string kind, int anchor, int? lift, int steps)
    {
        if (kind != "start" || lift is not int value || anchor + 1 > steps - 1) return null;
        return Math.Clamp(value, anchor + 1, steps - 1);
    }

    internal static string EncodeBits(uint[] bits)
    {
        var bytes = new byte[bits.Length * 4];
        for (var i = 0; i < bits.Length; i++) BitConverter.TryWriteBytes(bytes.AsSpan(i * 4, 4), bits[i]);
        return Convert.ToBase64String(bytes);
    }

    internal static bool IsSameSound(RadioLearnedSound kept, uint[] bits, int anchor, double? stepSeconds = null)
    {
        // Prints made at a different step length can't be compared step by step.
        if (kept.StepSeconds is double a1 && stepSeconds is double b1 && Math.Abs(a1 - b1) > 0.01 * Math.Max(a1, b1)) return false;
        var keptBits = DecodeBits(kept.Bits);
        if (keptBits.Length == 0 || bits.Length == 0) return false;
        const int window = 260;
        const int minimum = 86;
        const int shiftRange = 10;
        var best = double.MaxValue;
        for (var shift = -shiftRange; shift <= shiftRange; shift++)
        {
            var a = kept.Anchor;
            var b = anchor + shift;
            if (a < 0 || b < 0) continue;
            var length = Math.Min(window, Math.Min(keptBits.Length - a, bits.Length - b));
            if (length < minimum) continue;
            long differing = 0;
            for (var i = 0; i < length; i++)
            {
                differing += System.Numerics.BitOperations.PopCount(keptBits[a + i] ^ bits[b + i]);
            }
            best = Math.Min(best, differing / (32.0 * length));
        }
        return best < 0.25;
    }

    internal static uint[] DecodeBits(string? base64)
    {
        if (string.IsNullOrEmpty(base64)) return Array.Empty<uint>();
        try
        {
            var bytes = Convert.FromBase64String(base64);
            if (bytes.Length % 4 != 0) return Array.Empty<uint>();
            var bits = new uint[bytes.Length / 4];
            for (var i = 0; i < bits.Length; i++) bits[i] = BitConverter.ToUInt32(bytes, i * 4);
            return bits;
        }
        catch (FormatException)
        {
            return Array.Empty<uint>();
        }
    }

    private string PicturePath(string soundId) => Path.Combine(_pictureFolder, soundId + ".pic");

    private bool WritePicture(string soundId, byte[] picture, int steps)
    {
        // One row of 48 pitch bands per print.
        if (picture.Length == 0 || picture.Length > MaxPictureBytes || picture.Length != steps * 48) return false;
        try
        {
            var path = PicturePath(soundId);
            var temp = path + ".tmp";
            File.WriteAllBytes(temp, picture);
            File.Move(temp, path, true);
            return true;
        }
        catch (Exception ex)
        {
            _logError?.Invoke("Radio Meta learned sounds: a picture could not be saved (" + ex.GetType().Name + ").");
            return false;
        }
    }

    private void PruneDeleted(DateTimeOffset now)
    {
        foreach (var station in _stations.Values.ToList())
        {
            var removed = station.Sounds.RemoveAll(sound => sound.Deleted && now - sound.UpdatedUtc > DeletedKeptFor);
            if (removed == 0) continue;
            if (station.Sounds.Count == 0)
            {
                _stations.Remove(station.StationId);
                try
                {
                    var path = StationPath(station.StationId);
                    if (File.Exists(path)) File.Delete(path);
                }
                catch (Exception ex)
                {
                    _logError?.Invoke("Radio Meta learned sounds: a station file could not be removed (" + ex.GetType().Name + ").");
                }
            }
            else
            {
                Save(station);
            }
        }
    }

    // Station ids are Emby item ids (digits); anything else never reaches a file name.
    private string StationPath(string stationId) => Path.Combine(_folder, "station-" + stationId + ".json");

    private void Load()
    {
        try
        {
            foreach (var path in Directory.EnumerateFiles(_folder, "station-*.json"))
            {
                try
                {
                    var station = JsonSerializer.Deserialize<RadioLearnedStation>(File.ReadAllText(path), JsonOptions);
                    if (station is null || !IsValidStationId(station.StationId)) continue;
                    // (A file whose name doesn't match its station is left alone.)
                    if (!string.Equals(Path.GetFileName(path), "station-" + station.StationId + ".json", StringComparison.Ordinal)) continue;
                    station.Sounds ??= new List<RadioLearnedSound>();
                    station.Sounds.RemoveAll(sound => sound is null || !IsValidId(sound.Id) || !IsValidKind(sound.Kind));
                    _stations[station.StationId] = station;
                }
                catch (Exception ex)
                {
                    _logError?.Invoke("Radio Meta learned sounds: a station file could not be read (" + ex.GetType().Name + ").");
                }
            }
        }
        catch (Exception ex)
        {
            _logError?.Invoke("Radio Meta learned sounds could not be loaded (" + ex.GetType().Name + ").");
        }
    }

    public static bool IsValidStationId(string? stationId) =>
        !string.IsNullOrEmpty(stationId) && stationId.Length <= 32 && stationId.All(char.IsAsciiDigit);

    private void Save(RadioLearnedStation station)
    {
        try
        {
            var path = StationPath(station.StationId);
            var temp = path + ".tmp";
            File.WriteAllText(temp, JsonSerializer.Serialize(station, JsonOptions));
            File.Move(temp, path, true);
        }
        catch (Exception ex)
        {
            _logError?.Invoke("Radio Meta learned sounds could not be saved (" + ex.GetType().Name + ").");
        }
    }

    private static RadioLearnedStation Copy(RadioLearnedStation station) => new()
    {
        StationId = station.StationId,
        StationName = station.StationName,
        UpdatedUtc = station.UpdatedUtc,
        Sounds = station.Sounds.Select(Copy).ToList()
    };

    private static RadioLearnedSound Copy(RadioLearnedSound sound) => new()
    {
        Id = sound.Id,
        Kind = sound.Kind,
        Bits = sound.Bits,
        Anchor = sound.Anchor,
        LiftAnchor = sound.LiftAnchor,
        LearnedAnchor = sound.LearnedAnchor,
        StepSeconds = sound.StepSeconds,
        TapOffset = sound.TapOffset,
        LearnedAt = sound.LearnedAt,
        Edited = sound.Edited,
        HasPicture = sound.HasPicture,
        CreatedByUserId = sound.CreatedByUserId,
        CreatedByName = sound.CreatedByName,
        UpdatedUtc = sound.UpdatedUtc,
        Deleted = sound.Deleted,
        Sightings = sound.Sightings
    };
}

public sealed class RadioLearnedStation
{
    public string StationId { get; set; } = string.Empty;
    public string StationName { get; set; } = string.Empty;
    public DateTimeOffset UpdatedUtc { get; set; }
    public List<RadioLearnedSound> Sounds { get; set; } = new();
}

/// <summary>One learned sound, as the app keeps it (Bits: the prints as little-endian UInt32s, base64).</summary>
public sealed class RadioLearnedSound
{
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
    public bool HasPicture { get; set; }
    public string CreatedByUserId { get; set; } = string.Empty;
    public string CreatedByName { get; set; } = string.Empty;
    public DateTimeOffset UpdatedUtc { get; set; }
    public bool Deleted { get; set; }
    public int Sightings { get; set; }

    internal int Steps => string.IsNullOrEmpty(Bits) ? 0 : RadioLearnedSoundStore.DecodeBits(Bits).Length;
}

public sealed class RadioLearnedSaveResult
{
    public RadioLearnedSound? Sound { get; private set; }
    public string? DuplicateOf { get; private set; }
    public string? Error { get; private set; }
    public bool Deleted { get; private set; }

    public static RadioLearnedSaveResult Ok(RadioLearnedSound sound, string? duplicateOf) =>
        new() { Sound = sound, DuplicateOf = duplicateOf };

    public static RadioLearnedSaveResult Fail(string error, bool deleted = false) =>
        new() { Error = error, Deleted = deleted };
}

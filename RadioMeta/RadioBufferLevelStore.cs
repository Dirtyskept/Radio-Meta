using System;
using System.Collections.Concurrent;
using System.Collections.Generic;

namespace RadioMeta;

/// <summary>
/// Buffer levels reported by players for the Dashboard's LIVE line (1.3.159).
/// A web player playing a live station reports its own LIVE-line gauge level
/// (0..1, already on its own scale) for its own session. Kept in memory only and
/// dropped when a session stops reporting, so nothing is stored on disk.
/// </summary>
internal static class RadioBufferLevelStore
{
    // Players report at least every 10 s while a station plays, but browsers
    // slow timers in background tabs, so a level is kept for 30 s before it is
    // treated as gone and the card falls back to the plain line.
    internal static readonly TimeSpan MaxAge = TimeSpan.FromSeconds(30);

    private static readonly ConcurrentDictionary<string, (double Level, DateTimeOffset At)> Levels =
        new(StringComparer.OrdinalIgnoreCase);

    internal static void Set(string sessionId, double level, DateTimeOffset now)
    {
        if (string.IsNullOrEmpty(sessionId)) return;
        Levels[sessionId] = (Math.Clamp(level, 0d, 1d), now);
        // Pruned here too, so old sessions don't pile up when nobody watches the Dashboard.
        if (Levels.Count > 32) GetFresh(now);
    }

    internal static void Clear(string sessionId)
    {
        if (!string.IsNullOrEmpty(sessionId)) Levels.TryRemove(sessionId, out _);
    }

    internal static List<RadioBufferLevelDto> GetFresh(DateTimeOffset now)
    {
        var result = new List<RadioBufferLevelDto>();
        foreach (var pair in Levels)
        {
            var age = now - pair.Value.At;
            if (age > MaxAge || age < TimeSpan.Zero)
            {
                Levels.TryRemove(pair.Key, out _);
                continue;
            }
            result.Add(new RadioBufferLevelDto
            {
                SessionId = pair.Key,
                Level = pair.Value.Level,
                AgeMs = (long)age.TotalMilliseconds
            });
        }
        return result;
    }

    internal static void Reset() => Levels.Clear();
}

public sealed class RadioBufferLevelDto
{
    public string SessionId { get; set; } = string.Empty;
    public double Level { get; set; }
    public long AgeMs { get; set; }
}

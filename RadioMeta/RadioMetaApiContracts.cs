using System;
using System.Collections.Generic;
using System.Linq;
using System.IO;
using MediaBrowser.Controller.Net;
using MediaBrowser.Model.Services;

namespace RadioMeta;

public sealed class RadioPlayHistoryResponse
{
    public string Error { get; set; } = string.Empty;
    public int Limit { get; set; }
    public List<RadioPlayHistoryEntryDto> Items { get; set; } = new();
}

public sealed class RadioPlayHistoryEntryDto
{
    public Guid Id { get; set; }
    public string StationName { get; set; } = string.Empty;
    public string Artist { get; set; } = string.Empty;
    public string SongTitle { get; set; } = string.Empty;
    public string OriginalSongTitle { get; set; } = string.Empty;
    public DateTimeOffset PlayedAt { get; set; }
    // The station's current Emby library name, shown in History. StationName stays
    // the .strm file name, which corrections and rules use.
    public string DisplayStationName { get; set; } = string.Empty;
}

[Route("/RadioMeta/History", "GET")]
[Authenticated(Roles = "Admin")]
public sealed class GetRadioPlayHistory : IReturn<RadioPlayHistoryResponse>
{
}

public sealed class RadioPlayHistoryMutationResponse
{
    public string Error { get; set; } = string.Empty;
    public string Message { get; set; } = string.Empty;
    public int RemovedCount { get; set; }
}

[Route("/RadioMeta/History/Delete", "POST")]
[Authenticated(Roles = "Admin")]
public sealed class DeleteRadioPlayHistoryEntry : IReturn<RadioPlayHistoryMutationResponse>
{
    public Guid Id { get; set; }
}

[Route("/RadioMeta/History/Clear", "POST")]
[Authenticated(Roles = "Admin")]
public sealed class ClearRadioPlayHistory : IReturn<RadioPlayHistoryMutationResponse>
{
}

public sealed class RadioHistoryTitleEditResponse
{
    public string Error { get; set; } = string.Empty;
    public string Message { get; set; } = string.Empty;
    public string RuleDescription { get; set; } = string.Empty;
    public string Scope { get; set; } = string.Empty;
}

[Route("/RadioMeta/History/Edit", "POST")]
[Authenticated(Roles = "Admin")]
public sealed class EditRadioPlayHistoryTitle : IReturn<RadioHistoryTitleEditResponse>
{
    public Guid Id { get; set; }
    public string CorrectedTitle { get; set; } = string.Empty;
    public string CorrectedArtist { get; set; } = string.Empty;
    // SongOnly stores an exact station/title correction. Station infers a reusable suffix rule.
    // Exact artist corrections are supported only for SongOnly; station-wide suffix rules stay title-only.
    public string Scope { get; set; } = "SongOnly";
    // Additional comma/semicolon-separated labels to preserve for a reusable station rule.
    public string PreserveLabels { get; set; } = string.Empty;
}

public sealed class RadioMetadataIgnorePhrasesResponse
{
    public string Error { get; set; } = string.Empty;
    public string Message { get; set; } = string.Empty;
    public List<RadioMetadataIgnorePhraseRule> Rules { get; set; } = new();
}

[Route("/RadioMeta/IgnorePhrases", "GET")]
[Authenticated(Roles = "Admin")]
public sealed class GetRadioMetadataIgnorePhrases : IReturn<RadioMetadataIgnorePhrasesResponse>
{
}

[Route("/RadioMeta/IgnorePhrases", "POST")]
[Authenticated(Roles = "Admin")]
public sealed class SaveRadioMetadataIgnorePhrases : IReturn<RadioMetadataIgnorePhrasesResponse>
{
    public List<RadioMetadataIgnorePhraseRule> Rules { get; set; } = new();
}

public sealed class RadioStationMetadataModesResponse
{
    public string Error { get; set; } = string.Empty;
    public string Message { get; set; } = string.Empty;
    public List<RadioStationMetadataModeRule> Rules { get; set; } = new();
}

[Route("/RadioMeta/StationModes", "GET")]
[Authenticated(Roles = "Admin")]
public sealed class GetRadioStationMetadataModes : IReturn<RadioStationMetadataModesResponse>
{
}

[Route("/RadioMeta/StationModes", "POST")]
[Authenticated(Roles = "Admin")]
public sealed class SaveRadioStationMetadataModes : IReturn<RadioStationMetadataModesResponse>
{
    public List<RadioStationMetadataModeRule> Rules { get; set; } = new();
}

public sealed class RadioTitleCleanupRulesResponse
{
    public string Error { get; set; } = string.Empty;
    public string Message { get; set; } = string.Empty;
    public List<RadioTitleCleanupRule> Rules { get; set; } = new();
}

[Route("/RadioMeta/TitleCleanup", "GET")]
[Authenticated(Roles = "Admin")]
public sealed class GetRadioTitleCleanupRules : IReturn<RadioTitleCleanupRulesResponse>
{
}

[Route("/RadioMeta/TitleCleanup", "POST")]
[Authenticated(Roles = "Admin")]
public sealed class SaveRadioTitleCleanupRules : IReturn<RadioTitleCleanupRulesResponse>
{
    public List<RadioTitleCleanupRule> Rules { get; set; } = new();
}

public sealed class RadioTitleCorrectionsResponse
{
    public string Error { get; set; } = string.Empty;
    public string Message { get; set; } = string.Empty;
    public List<RadioTitleCorrectionRule> Corrections { get; set; } = new();
}

[Route("/RadioMeta/TitleCorrections", "GET")]
[Authenticated(Roles = "Admin")]
public sealed class GetRadioTitleCorrections : IReturn<RadioTitleCorrectionsResponse>
{
}

[Route("/RadioMeta/TitleCorrections", "POST")]
[Authenticated(Roles = "Admin")]
public sealed class SaveRadioTitleCorrections : IReturn<RadioTitleCorrectionsResponse>
{
    public List<RadioTitleCorrectionRule> Corrections { get; set; } = new();
}


public sealed class RadioPathSettingsResponse
{
    public string Error { get; set; } = string.Empty;
    public string Message { get; set; } = string.Empty;
    public string StationFolder { get; set; } = string.Empty;
    public string FfprobePath { get; set; } = string.Empty;
    public string ExpandedStationFolder { get; set; } = string.Empty;
    public bool AutomaticStationDetection { get; set; }
    public bool StationFolderAvailable { get; set; }
    public string ResolvedFfprobePath { get; set; } = string.Empty;
    public bool FfprobeAvailable { get; set; }
    public bool EnableAdaptiveMetadataRouting { get; set; } = true;
    // Also read metadata for audio .strm stations outside the station folder.
    public bool EnableStationsOutsideFolder { get; set; } = true;
    // Auto level radio (1.3.160): the loudness every station is levelled to.
    public double StationLevelTargetLufs { get; set; } = PluginConfiguration.DefaultStationLevelTargetLufs;
    // Web players' buffer bar (1.3.164).
    public string BufferBar { get; set; } = PluginConfiguration.DefaultBufferBar;
}

[Route("/RadioMeta/PathSettings", "GET")]
[Authenticated(Roles = "Admin")]
public sealed class GetRadioPathSettings : IReturn<RadioPathSettingsResponse>
{
}

[Route("/RadioMeta/PathSettings", "POST")]
[Authenticated(Roles = "Admin")]
public sealed class SaveRadioPathSettings : IReturn<RadioPathSettingsResponse>
{
    public string StationFolder { get; set; } = string.Empty;
    public string FfprobePath { get; set; } = string.Empty;
    // Nullable so older dashboard clients which do not send this adaptive-routing field
    // preserve the currently saved value instead of silently turning routing back on.
    public bool? EnableAdaptiveMetadataRouting { get; set; }
    // Nullable for the same reason: older dashboards keep the saved value.
    public bool? EnableStationsOutsideFolder { get; set; }
    // Nullable too (1.3.160): -30 to -6 LUFS; missing keeps the saved value.
    public double? StationLevelTargetLufs { get; set; }
    // Nullable too (1.3.164): 30, 45, 60 or 120 ("classic", removed in 1.3.166,
    // is saved as 45); missing keeps the saved value.
    public string? BufferBar { get; set; }
}

public sealed class RadioCurrentTrackDto
{
    public string SessionId { get; set; } = string.Empty;
    public string StationName { get; set; } = string.Empty;
    public string Artist { get; set; } = string.Empty;
    public string SongTitle { get; set; } = string.Empty;
    public string RawSongTitle { get; set; } = string.Empty;
    public string Source { get; set; } = string.Empty;
    public DateTimeOffset UpdatedAt { get; set; }
}

public sealed class RadioCurrentTracksResponse
{
    public string Error { get; set; } = string.Empty;
    // The running plugin version, so a browser can tell when its cached player
    // script is older than the server's (it then shows a Ctrl+F5 reminder).
    public string PluginVersion { get; set; } = RadioMetaBuildInfo.Version;
    public List<RadioCurrentTrackDto> Items { get; set; } = new();
}

// Admin-only: every active session's current track, for Radio Meta Diagnostics.
[Route("/RadioMeta/CurrentTracks", "GET")]
[Authenticated(Roles = "Admin")]
public sealed class GetRadioCurrentTracks : IReturn<RadioCurrentTracksResponse>
{
}

// Any signed-in user: the current tracks of the caller's own sessions only
// (admins receive every session). Used by the embedded player as a fallback.
[Route("/RadioMeta/MyCurrentTracks", "GET")]
[Authenticated]
public sealed class GetRadioMyCurrentTracks : IReturn<RadioCurrentTracksResponse>
{
}

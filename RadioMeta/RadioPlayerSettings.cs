using System;
using MediaBrowser.Controller.Net;
using MediaBrowser.Model.Services;

namespace RadioMeta;

/// <summary>Settings the web player script reads (1.3.164).</summary>
public sealed class RadioPlayerSettingsResponse
{
    /// <summary>"classic" (the LIVE gauge) or "30", "45", "60", "120" (bar with times, scale in seconds).</summary>
    public string BufferBar { get; set; } = PluginConfiguration.DefaultBufferBar;
}

public sealed class RadioBufferLevelAcceptedResponse
{
    public bool Accepted { get; set; }
}

// Any signed-in user: the web players read their buffer bar style here.
[Route("/RadioMeta/PlayerSettings", "GET")]
[Authenticated]
public sealed class GetRadioPlayerSettings : IReturn<RadioPlayerSettingsResponse>
{
}

// Kept so apps that report their buffer (Embience) get a normal reply instead
// of "not found" in the Emby log. The report is accepted and discarded: the
// Dashboard's Now Playing card stays the plain LIVE line (decided 1.3.161),
// because it can't show a device's buffer reliably when the network drops.
[Route("/RadioMeta/MyBufferLevel", "POST")]
[Authenticated]
public sealed class PostRadioMyBufferLevel : IReturn<RadioBufferLevelAcceptedResponse>
{
    public double Level { get; set; }
    public double? Seconds { get; set; }
}

[Authenticated]
public sealed class RadioPlayerSettingsApiService : IService
{
    public object Get(GetRadioPlayerSettings request) => new RadioPlayerSettingsResponse
    {
        BufferBar = RadioMetaPlugin.Instance?.GetBufferBar() ?? PluginConfiguration.DefaultBufferBar
    };

    public object Post(PostRadioMyBufferLevel request) => new RadioBufferLevelAcceptedResponse { Accepted = true };
}

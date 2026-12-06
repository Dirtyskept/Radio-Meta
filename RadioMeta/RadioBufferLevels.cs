using System;
using System.Collections.Generic;
using System.Linq;
using MediaBrowser.Controller.Net;
using MediaBrowser.Controller.Session;
using MediaBrowser.Model.Services;

namespace RadioMeta;

public sealed class RadioBufferLevelsResponse
{
    public string Error { get; set; } = string.Empty;
    public List<RadioBufferLevelDto> Items { get; set; } = new();
}

public sealed class RadioBufferLevelReportResponse
{
    public bool Accepted { get; set; }
}

// Any signed-in user: reports the gauge level of the caller's own playback
// session. Level 0..1; a negative level clears it (no station / unknown).
[Route("/RadioMeta/MyBufferLevel", "POST")]
[Authenticated]
public sealed class PostRadioMyBufferLevel : IReturn<RadioBufferLevelReportResponse>
{
    public double Level { get; set; }
}

// Admin only, like the Dashboard: the fresh levels of every reporting session.
[Route("/RadioMeta/BufferLevels", "GET")]
[Authenticated(Roles = "Admin")]
public sealed class GetRadioBufferLevels : IReturn<RadioBufferLevelsResponse>
{
}

/// <summary>
/// POST /RadioMeta/MyBufferLevel and GET /RadioMeta/BufferLevels. The reporting
/// session is found from the request's own access token (user and device), so a
/// caller can only ever set the level of its own session.
/// </summary>
[Authenticated]
public sealed class RadioBufferLevelsApiService : IService, IRequiresRequest
{
    private readonly IAuthorizationContext _authorizationContext;
    private readonly ISessionManager _sessionManager;

    public RadioBufferLevelsApiService(IAuthorizationContext authorizationContext, ISessionManager sessionManager)
    {
        _authorizationContext = authorizationContext;
        _sessionManager = sessionManager;
    }

    /// <summary>Set by Emby for each request (IRequiresRequest).</summary>
    public IRequest Request { get; set; } = null!;

    public object Post(PostRadioMyBufferLevel request)
    {
        AuthorizationInfo? caller;
        try { caller = _authorizationContext.GetAuthorizationInfo(Request); }
        catch { caller = null; }
        if (caller?.User is null || request is null) return new RadioBufferLevelReportResponse();

        var sessionId = FindCallerSessionId(caller);
        if (sessionId.Length == 0) return new RadioBufferLevelReportResponse();

        if (double.IsNaN(request.Level) || request.Level < 0)
        {
            RadioBufferLevelStore.Clear(sessionId);
        }
        else
        {
            RadioBufferLevelStore.Set(sessionId, request.Level, DateTimeOffset.UtcNow);
        }
        return new RadioBufferLevelReportResponse { Accepted = true };
    }

    public object Get(GetRadioBufferLevels request)
    {
        // The route is marked admin-only; checked here as well, because this
        // service also serves the any-user POST.
        AuthorizationInfo? caller;
        try { caller = _authorizationContext.GetAuthorizationInfo(Request); }
        catch { caller = null; }
        if (caller?.User?.Policy?.IsAdministrator != true)
        {
            return new RadioBufferLevelsResponse { Error = "Administrator access is required." };
        }
        return new RadioBufferLevelsResponse { Items = RadioBufferLevelStore.GetFresh(DateTimeOffset.UtcNow) };
    }

    private string FindCallerSessionId(AuthorizationInfo caller)
    {
        var reported = caller.ReportedDeviceId ?? string.Empty;
        var session = _sessionManager.Sessions.FirstOrDefault(candidate =>
            candidate is not null && !string.IsNullOrEmpty(candidate.Id) &&
            candidate.UserInternalId == caller.UserId &&
            (candidate.InternalDeviceId == caller.DeviceId ||
             (reported.Length > 0 && string.Equals(candidate.DeviceId, reported, StringComparison.OrdinalIgnoreCase))));
        return session?.Id ?? string.Empty;
    }
}

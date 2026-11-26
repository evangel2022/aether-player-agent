namespace AetherPlayer.Host;

/// <summary>
/// Build-configuration switches.
///
/// HOST-003-B/C: some diagnostics must exist while developing and must NOT exist in a
/// shipped build. The distinction is made at compile time via the standard
/// <c>DEBUG</c> constant (defined for <c>Debug</c> only --verified with
/// <c>dotnet msbuild -getProperty:DefineConstants</c>: Debug -><c>TRACE;DEBUG</c>,
/// Release -><c>TRACE;RELEASE</c>).
///
/// Anything guarded by <see cref="EnableDevTools"/> or <see cref="EnableCdpHook"/> is
/// compiled out of Release entirely --the code is not merely disabled at runtime, it is
/// absent from the release IL, so no command-line argument or page script can reach it.
/// </summary>
internal static class BuildInfo
{
#if DEBUG
    /// <summary>Debug only: keep browser DevTools available for development.</summary>
    public const bool EnableDevTools = true;

    /// <summary>Debug only: allow the CDP (remote debugging) test hook.</summary>
    public const bool EnableCdpHook = true;

    public const string Configuration = "Debug";
#else
    /// <summary>Release: DevTools is always off (HOST-003-B).</summary>
    public const bool EnableDevTools = false;

    /// <summary>Release: the CDP test hook is compiled out (HOST-003-C).</summary>
    public const bool EnableCdpHook = false;

    public const string Configuration = "Release";
#endif
}

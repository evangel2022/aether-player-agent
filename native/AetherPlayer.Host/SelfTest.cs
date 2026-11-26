using System.Text.Json;
using AetherPlayer.Host.Messaging;

namespace AetherPlayer.Host;

/// <summary>
/// Headless verification used by the automated tests.
///
/// It exercises exactly the code paths the windowed app uses for UI discovery and message
/// handling, but without creating a window or starting WebView2, so it runs in CI and in a
/// console with no desktop session. Output is a single JSON line prefixed with
/// <c>AETHER_SELFTEST=</c> for machine parsing.
/// </summary>
internal static class SelfTest
{
    public static int Run()
    {
        var failures = new List<string>();
        var checks = new List<object>();

        void Check(string id, bool ok, string detail)
        {
            checks.Add(new { id, ok, detail });
            if (!ok)
            {
                failures.Add($"{id}: {detail}");
            }
        }

        // --- UI discovery ---
        var uiRoot = UiRoot.Find();
        Check("ui.root.resolved", uiRoot is not null, uiRoot ?? "(null)");
        Check(
            "ui.entry.exists",
            uiRoot is not null && File.Exists(Path.Combine(uiRoot, UiRoot.EntryPoint.Replace('/', Path.DirectorySeparatorChar))),
            UiRoot.EntryPoint);
        Check("ui.url", Uri.TryCreate(UiRoot.ToStartUrl(), UriKind.Absolute, out var startUri) && startUri!.Scheme == "https",
            UiRoot.ToStartUrl());

        // --- Message protocol ---
        var dispatcher = new MessageDispatcher("selftest", () => "selftest-runtime");

        var ping = dispatcher.Dispatch("""{"v":1,"type":"host.ping"}""");
        Check("msg.ping", ping.Ok && ping.Type == "host.pong", ping.Type);

        var info = dispatcher.Dispatch("""{"v":1,"type":"host.getInfo"}""");
        Check("msg.info", info.Ok && info.Type == "host.info", info.Type);

        var unknown = dispatcher.Dispatch("""{"v":1,"type":"host.doesNotExist"}""");
        Check("msg.unknown.rejected", !unknown.Ok && unknown.Code == HostErrorCodes.UnknownType, unknown.Code ?? "(null)");

        var malformed = dispatcher.Dispatch("{not json");
        Check("msg.malformed.rejected", !malformed.Ok && malformed.Code == HostErrorCodes.MalformedJson, malformed.Code ?? "(null)");

        var badVersion = dispatcher.Dispatch("""{"v":999,"type":"host.ping"}""");
        Check("msg.version.rejected", !badVersion.Ok && badVersion.Code == HostErrorCodes.UnsupportedVersion, badVersion.Code ?? "(null)");

        var noType = dispatcher.Dispatch("""{"v":1}""");
        Check("msg.notype.rejected", !noType.Ok && noType.Code == HostErrorCodes.MissingType, noType.Code ?? "(null)");

        // P1-2G: playback verbs are implemented now, but the selftest has no engine, so the
        // correct answer is a dependency/engine rejection -- never a silent success.
        var playback = dispatcher.Dispatch("""{"v":1,"type":"player.open","payload":{"path":"C:\\does\\not\\exist.mkv"}}""");
        Check("msg.playback.requires.engine",
            !playback.Ok && (playback.Code == HostErrorCodes.EngineNotConnected
                             || playback.Code == HostErrorCodes.EngineDependencyNotConfigured),
            playback.Code ?? "(null)");

        // A deferred verb must answer with its dedicated code, not a generic unknown-type.
        var deferred = dispatcher.Dispatch("""{"v":1,"type":"player.seek"}""");
        Check("msg.deferred.not.implemented",
            !deferred.Ok && deferred.Code == HostErrorCodes.NotImplementedInThisStage,
            deferred.Code ?? "(null)");

        // A command-injection style type must be rejected like any other unknown type.
        var injection = dispatcher.Dispatch("""{"v":1,"type":"powershell -c whoami"}""");
        Check("msg.injection.rejected", !injection.Ok && injection.Code == HostErrorCodes.UnknownType, injection.Code ?? "(null)");

        var payload = JsonSerializer.Serialize(new
        {
            ok = failures.Count == 0,
            checks,
            failures,
        });
        Console.WriteLine("AETHER_SELFTEST=" + payload);
        return failures.Count == 0 ? 0 : 1;
    }
}

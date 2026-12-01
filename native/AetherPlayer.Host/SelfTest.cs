using System.Text.Json;
using AetherPlayer.Host.Engine;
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

        // PH2-1d implements every verb the P0 UI exposes, so the deferred list is now empty
        // by design. The mechanism stays in the dispatcher; this asserts a removed verb is
        // still rejected as unknown rather than silently accepted.
        var deferred = dispatcher.Dispatch("""{"v":1,"type":"player.setPictureInPicture","payload":{}}""");
        Check("msg.unknown.not.implemented",
            !deferred.Ok && deferred.Code == HostErrorCodes.UnknownType,
            deferred.Code ?? "(null)");

        // A command-injection style type must be rejected like any other unknown type.
        var injection = dispatcher.Dispatch("""{"v":1,"type":"powershell -c whoami"}""");
        Check("msg.injection.rejected", !injection.Ok && injection.Code == HostErrorCodes.UnknownType, injection.Code ?? "(null)");

        // --- Web JSON contract (P1-2G Stage 1-B) ---
        //
        // These assert the ACTUAL serialized text the page receives, using the very options
        // PostToWeb uses, so a future change to the wire format fails here rather than in
        // the browser where it shows up as an undefined property.
        var wire = HostForm.WebWireOptions;

        // T01: player.status camelCase fields.
        var playingStatus = new EngineStatus(
            EngineState.Playing, @"C:\m\a.mkv", null, 1280, 720, 961.994, 5.5,
            "H.264", "aac", true, 0, true, true);
        var statusJson = JsonSerializer.Serialize(
            new HostResponse { Type = "player.status", Payload = playingStatus }, wire);
        Check("json.status.camelCase",
            statusJson.Contains("\"state\":\"Playing\"", StringComparison.Ordinal)
            && !statusJson.Contains("\"State\"", StringComparison.Ordinal)
            && statusJson.Contains("\"sawFileLoaded\":true", StringComparison.Ordinal)
            && !statusJson.Contains("\"SawFileLoaded\"", StringComparison.Ordinal)
            && statusJson.Contains("\"decodeErrorCount\":0", StringComparison.Ordinal)
            && statusJson.Contains("\"mediaPath\":", StringComparison.Ordinal)
            && statusJson.Contains("\"videoWidth\":1280", StringComparison.Ordinal),
            statusJson.Length > 120 ? statusJson[..120] : statusJson);

        // T02: FirstFrame mapping.
        var firstFrameJson = JsonSerializer.Serialize(
            new HostResponse
            {
                Type = "player.status",
                Payload = playingStatus with { State = EngineState.FirstFrame, SawFirstFrame = true },
            }, wire);
        Check("json.status.firstFrame",
            firstFrameJson.Contains("\"state\":\"FirstFrame\"", StringComparison.Ordinal)
            && firstFrameJson.Contains("\"sawFirstFrame\":true", StringComparison.Ordinal),
            "state/sawFirstFrame");

        // T03: Failed status fields.
        var failedJson = JsonSerializer.Serialize(
            new HostResponse
            {
                Type = "player.status",
                Payload = playingStatus with
                {
                    State = EngineState.Failed,
                    FailureKind = "MEDIA_INVALID",
                    FailureDetail = "unrecognized file format",
                },
            }, wire);
        Check("json.status.failed",
            failedJson.Contains("\"state\":\"Failed\"", StringComparison.Ordinal)
            && failedJson.Contains("\"failureKind\":\"MEDIA_INVALID\"", StringComparison.Ordinal)
            && failedJson.Contains("\"failureDetail\":\"unrecognized file format\"", StringComparison.Ordinal),
            "failureKind/failureDetail");

        // T04: nested status inside player.result.
        var resultJson = JsonSerializer.Serialize(
            new HostResponse
            {
                Type = "player.result",
                Payload = new { command = "open", accepted = true, status = playingStatus },
            }, wire);
        Check("json.result.nested",
            resultJson.Contains("\"command\":\"open\"", StringComparison.Ordinal)
            && resultJson.Contains("\"accepted\":true", StringComparison.Ordinal)
            && resultJson.Contains("\"status\":{\"state\":\"Playing\"", StringComparison.Ordinal)
            && !resultJson.Contains("\"State\"", StringComparison.Ordinal),
            "nested status is camelCase");

        // T05: host.info keeps its existing (already camelCase) field names.
        var infoReply = dispatcher.Dispatch("""{"v":1,"type":"host.getInfo"}""");
        var infoJson = JsonSerializer.Serialize(infoReply, wire);
        Check("json.hostinfo.stable",
            infoJson.Contains("\"engine\":\"not-configured\"", StringComparison.Ordinal)
            && infoJson.Contains("\"product\":\"Aether Player Agent\"", StringComparison.Ordinal)
            && infoJson.Contains("\"protocolVersion\":1", StringComparison.Ordinal),
            "engine/product/protocolVersion");

        // T06: envelope keys unchanged -- [JsonPropertyName] must win over the policy.
        var envelopeJson = JsonSerializer.Serialize(infoReply, wire);
        Check("json.envelope.stable",
            envelopeJson.StartsWith("{\"v\":1,\"type\":\"host.info\",\"ok\":true,", StringComparison.Ordinal)
            && !envelopeJson.Contains("\"Version\"", StringComparison.Ordinal)
            && !envelopeJson.Contains("\"Type\"", StringComparison.Ordinal),
            envelopeJson.Length > 90 ? envelopeJson[..90] : envelopeJson);

        // --- P1-2G-1B-PH2-1a: seek IPC contract ---
        //
        // The dispatcher is constructed without an engine here, so every seek must fail
        // with a machine code rather than reaching a null engine.
        var seekNoEngine = dispatcher.Dispatch("""{"v":1,"type":"player.seek","payload":{"positionSeconds":5}}""");
        Check("seek.rejected.without.engine",
            !seekNoEngine.Ok && (seekNoEngine.Code == HostErrorCodes.EngineNotConnected
                                 || seekNoEngine.Code == HostErrorCodes.EngineDependencyNotConfigured),
            seekNoEngine.Code ?? "(null)");

        var seekNotDeferred = dispatcher.Dispatch("""{"v":1,"type":"player.seek"}""");
        Check("seek.no.longer.deferred",
            !seekNotDeferred.Ok && seekNotDeferred.Code != HostErrorCodes.NotImplementedInThisStage,
            seekNotDeferred.Code ?? "(null)");


        // --- PH2-1a: player.status now carries a live clock ---
        var tickingStatus = new EngineStatus(
            EngineState.Playing, @"C:\m\a.mkv", null, 1280, 720,
            DurationSeconds: 961.994, PositionSeconds: 42.5,
            VideoCodec: "H.264", AudioCodec: "aac", AudioOutputActive: true,
            DecodeErrorCount: 0, SawFirstFrame: true, SawFileLoaded: true);
        var tickingJson = JsonSerializer.Serialize(
            new HostResponse { Type = "player.status", Payload = tickingStatus }, wire);
        Check("json.status.clock.camelCase",
            tickingJson.Contains("\"positionSeconds\":42.5", StringComparison.Ordinal)
            && tickingJson.Contains("\"durationSeconds\":961.994", StringComparison.Ordinal)
            && !tickingJson.Contains("\"PositionSeconds\"", StringComparison.Ordinal),
            "positionSeconds/durationSeconds");

        // --- P1-2G-1B-PH2-1b: audio / speed / loop IPC contract ---
        //
        // No engine is attached here, so every command must fail with a machine code before
        // it can reach a null engine.
        foreach (var (type, body) in new[]
                 {
                     ("player.setVolume", """{"volume":50}"""),
                     ("player.setMute", """{"mute":true}"""),
                     ("player.setRate", """{"rate":1.25}"""),
                     ("player.setLoop", """{"loop":true}"""),
                 })
        {
            var r = dispatcher.Dispatch($$"""{"v":1,"type":"{{type}}","payload":{{body}}}""");
            Check($"ph2-1b.{type}.requires.engine",
                !r.Ok && (r.Code == HostErrorCodes.EngineNotConnected
                          || r.Code == HostErrorCodes.EngineDependencyNotConfigured),
                r.Code ?? "(null)");
        }

        // These four must no longer answer NOT_IMPLEMENTED_IN_THIS_STAGE.
        var stillDeferred2 = dispatcher.Dispatch("""{"v":1,"type":"player.setRate","payload":{"rate":2}}""");
        Check("ph2-1b.setRate.no.longer.deferred",
            !stillDeferred2.Ok && stillDeferred2.Code != HostErrorCodes.NotImplementedInThisStage,
            stillDeferred2.Code ?? "(null)");


        // --- PH2-1b: status carries the audio/speed/loop fields, in camelCase ---
        var settingsStatus = new EngineStatus(
            EngineState.Playing, @"C:\m\a.mkv", null, 1280, 720,
            DurationSeconds: 100, PositionSeconds: 10,
            VideoCodec: "H.264", AudioCodec: "aac", AudioOutputActive: true,
            DecodeErrorCount: 0, SawFirstFrame: true, SawFileLoaded: true,
            Volume: 42.5, Mute: true, Speed: 1.25, LoopFile: true);
        var settingsJson = JsonSerializer.Serialize(
            new HostResponse { Type = "player.status", Payload = settingsStatus }, wire);
        Check("json.status.audio.speed.loop",
            settingsJson.Contains("\"volume\":42.5", StringComparison.Ordinal)
            && settingsJson.Contains("\"mute\":true", StringComparison.Ordinal)
            && settingsJson.Contains("\"speed\":1.25", StringComparison.Ordinal)
            && settingsJson.Contains("\"loopFile\":true", StringComparison.Ordinal)
            && !settingsJson.Contains("\"Volume\"", StringComparison.Ordinal)
            && !settingsJson.Contains("\"LoopFile\"", StringComparison.Ordinal),
            "volume/mute/speed/loopFile");

        // --- P1-2G-1B-PH2-1c: native fullscreen IPC contract ---
        //
        // This dispatcher was built without a fullscreen callback, so the command must be
        // rejected rather than silently reported as done.
        var fs = dispatcher.Dispatch("""{"v":1,"type":"host.setFullscreen","payload":{"fullscreen":true}}""");
        Check("ph2-1c.fullscreen.requires.host",
            !fs.Ok && fs.Code == HostErrorCodes.InternalError,
            fs.Code ?? "(null)");

        // Malformed payloads are rejected before the callback is ever consulted.
        foreach (var (label, body) in new[]
                 {
                     ("missing", "{}"),
                     ("string", """{"fullscreen":"yes"}"""),
                     ("numeric", """{"fullscreen":1}"""),
                 })
        {
            var r = dispatcher.Dispatch($$"""{"v":1,"type":"host.setFullscreen","payload":{{body}}}""");
            Check($"ph2-1c.fullscreen.rejects.{label}",
                !r.Ok && r.Code == HostErrorCodes.InvalidPayload,
                r.Code ?? "(null)");
        }

        var ws = dispatcher.Dispatch("""{"v":1,"type":"host.getWindowState"}""");
        var wsJson = JsonSerializer.Serialize(ws, wire);
        Check("ph2-1c.windowState.shape",
            ws.Ok && ws.Type == "host.windowStateReply"
            && wsJson.Contains("\"fullscreen\":false", StringComparison.Ordinal),
            wsJson.Length > 90 ? wsJson[..90] : wsJson);

        // --- P1-2G-1B-PH2-1c-R1: fullscreen snapshot restoration ---
        //
        // Leaving fullscreen must put the window back exactly as it was. TopMost used to be
        // hardcoded to false on exit, which silently unpinned a window that was always-on-top
        // before fullscreen started.
        Check("ph2-1c-r1.topmost.restores.true", HostForm.RestoreTopMost(true), "true -> true");
        Check("ph2-1c-r1.topmost.restores.false", !HostForm.RestoreTopMost(false), "false -> false");
        Check("ph2-1c-r1.topmost.default.without.snapshot", !HostForm.RestoreTopMost(null), "(no snapshot) -> false");

        // --- P1-2G-1B-PH2-1c-R2: video-surface key subclassing ---
        //
        // The video surface is a raw Win32 STATIC window, so the form's KeyPreview never
        // sees its keys. VideoHost subclasses it via NativeWindow; the EscapeRequested hook
        // is what the host uses to leave fullscreen. A window is not created here (this
        // self-test is headless), so the assertions cover the plumbing the host relies on.
        Check("ph2-1c-r2.videohost.disposable",
            typeof(VideoHost).GetInterface("IDisposable") is not null,
            "VideoHost implements IDisposable");
        Check("ph2-1c-r2.videohost.escape.hook",
            typeof(VideoHost).GetProperty("EscapeRequested") is not null,
            "EscapeRequested property present");
        Check("ph2-1c-r2.escape.hook.returns.bool",
            typeof(VideoHost).GetProperty("EscapeRequested")?.PropertyType
                == typeof(Func<bool>),
            "EscapeRequested is Func<bool>");

        // --- P1-2G-1B-PH2-1d: rotation / tracks / screenshot IPC contract ---
        //
        // No engine is attached here, so every new verb must fail with a machine code
        // before it can touch a null engine.
        foreach (var (type, body) in new[]
                 {
                     ("player.setRotation", """{"degrees":90}"""),
                     ("player.getTracks", "{}"),
                     ("player.selectAudioTrack", """{"id":1}"""),
                     ("player.selectSubtitle", """{"id":-1}"""),
                     ("player.loadSubtitle", """{"path":"C:\\nope.srt"}"""),
                     ("player.screenshot", "{}"),
                 })
        {
            var r = dispatcher.Dispatch($$"""{"v":1,"type":"{{type}}","payload":{{body}}}""");
            Check($"ph2-1d.{type}.requires.engine",
                !r.Ok && (r.Code == HostErrorCodes.EngineNotConnected
                          || r.Code == HostErrorCodes.EngineDependencyNotConfigured),
                r.Code ?? "(null)");
        }

        // Rotation arguments are validated before the engine is consulted.
        foreach (var (label, body) in new[]
                 {
                     ("nonrightangle", """{"degrees":45}"""),
                     ("string", """{"degrees":"90"}"""),
                     ("missing", "{}"),
                 })
        {
            var r = dispatcher.Dispatch($$"""{"v":1,"type":"player.setRotation","payload":{{body}}}""");
            Check($"ph2-1d.rotation.rejects.{label}",
                !r.Ok && r.Code == HostErrorCodes.InvalidPayload,
                r.Code ?? "(null)");
        }

        // The status payload carries the presentation fields in camelCase.
        var presentStatus = new EngineStatus(
            EngineState.Playing, @"C:\m\a.mkv", null, 1280, 720,
            DurationSeconds: 100, PositionSeconds: 10,
            VideoCodec: "H.264", AudioCodec: "aac", AudioOutputActive: true,
            DecodeErrorCount: 0, SawFirstFrame: true, SawFileLoaded: true,
            Rotation: 90, DisplayWidth: 720, DisplayHeight: 1280,
            AudioTrackId: 1, SubtitleTrackId: 2,
            TrackList: """[{"id":1,"type":"audio","selected":true}]""",
            ScreenshotPath: @"C:\shots\a.png");
        var presentJson = JsonSerializer.Serialize(
            new HostResponse { Type = "player.status", Payload = presentStatus }, wire);
        Check("json.status.presentation",
            presentJson.Contains("\"rotation\":90", StringComparison.Ordinal)
            && presentJson.Contains("\"displayWidth\":720", StringComparison.Ordinal)
            && presentJson.Contains("\"displayHeight\":1280", StringComparison.Ordinal)
            && presentJson.Contains("\"audioTrackId\":1", StringComparison.Ordinal)
            && presentJson.Contains("\"subtitleTrackId\":2", StringComparison.Ordinal)
            && presentJson.Contains("\"trackList\":", StringComparison.Ordinal)
            && presentJson.Contains("\"screenshotPath\":", StringComparison.Ordinal)
            && !presentJson.Contains("\"DisplayWidth\"", StringComparison.Ordinal),
            "rotation/displayWidth/audioTrackId/subtitleTrackId/trackList/screenshotPath");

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

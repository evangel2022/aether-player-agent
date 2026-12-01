using System.Diagnostics;

namespace AetherPlayer.Host.Engine;

/// <summary>Playback states reported to the UI. Distinct from raw mpv events on purpose.</summary>
public enum EngineState
{
    /// <summary>No engine instance or no file has been opened.</summary>
    Idle,
    /// <summary>A command was accepted, the file has not finished loading.</summary>
    Opening,
    /// <summary>The demuxer accepted the file (file-loaded seen). Not yet proof of video.</summary>
    Loaded,
    /// <summary>A video frame was produced (first video-reconfig with dimensions).</summary>
    FirstFrame,
    /// <summary>Actively presenting frames.</summary>
    Playing,
    /// <summary>Paused by request.</summary>
    Paused,
    /// <summary>Stopped by request.</summary>
    Stopped,
    /// <summary>Playback reached end-of-file.</summary>
    Ended,
    /// <summary>Playback failed; <see cref="EngineStatus.Message"/> explains why.</summary>
    Failed,
}

/// <summary>Snapshot of the engine's observable state, marshalled to the UI.</summary>
public sealed record EngineStatus(
    // Serialised as the enum NAME ("Playing"), not the ordinal: the page branches on the
    // string, and a numeric state silently never matches any label.
    [property: System.Text.Json.Serialization.JsonConverter(
        typeof(System.Text.Json.Serialization.JsonStringEnumConverter))]
    EngineState State,
    string? MediaPath,
    string? Message,
    double? VideoWidth,
    double? VideoHeight,
    double? DurationSeconds,
    double? PositionSeconds,
    string? VideoCodec,
    string? AudioCodec,
    bool AudioOutputActive,
    int DecodeErrorCount,
    bool SawFirstFrame,
    bool SawFileLoaded,
    string? FailureKind = null,
    string? FailureDetail = null,
    double? Volume = null,
    bool Mute = false,
    double? Speed = null,
    bool LoopFile = false,
    int Rotation = 0,
    double? DisplayWidth = null,
    double? DisplayHeight = null,
    int AudioTrackId = -1,
    int SubtitleTrackId = -1,
    string? TrackList = null,
    string? ScreenshotPath = null,
    string? ScreenshotError = null);

/// <summary>
/// Owns exactly one mpv client handle for its whole lifetime.
///
/// Ownership rules enforced here:
///   * the handle is created in <see cref="Initialize"/> and destroyed only in
///     <see cref="Dispose"/>;
///   * every public method checks the disposed flag before touching native code;
///   * Dispose is idempotent and safe to call from any thread;
///   * exactly one thread may call <c>mpv_wait_event</c> (the pump owned by this class).
/// </summary>
public sealed class MpvEngine : IDisposable
{
    private readonly object _gate = new();
    private readonly List<string> _diagnostics = new();
    private IntPtr _handle;
    private bool _disposed;
    private EngineState _state = EngineState.Idle;
    private string? _mediaPath;
    private string? _message;
    private string? _failureKind;
    private string? _failureDetail;

    /// <summary>Set by the host so the pump can marshal back to the UI thread.</summary>
    public event Action<EngineStatus>? StatusChanged;

    /// <summary>Raised for every diagnostic line (also retained for the report).</summary>
    public event Action<string>? Diagnostic;

    public string? VideoHwnd { get; private set; }

    public IReadOnlyList<string> Diagnostics
    {
        get { lock (_gate) { return _diagnostics.ToArray(); } }
    }

    /// <summary>API version reported by the loaded library (upper16.major, lower16.minor).</summary>
    public uint ApiVersion { get; private set; }

    /// <summary>Path of the library actually loaded, for the evidence report.</summary>
    public string? LibraryPath => MpvNative.LoadedPath;

    internal void Log(string message)
    {
        var line = $"[{DateTime.UtcNow:HH:mm:ss.fff}] {message}";
        lock (_gate)
        {
            _diagnostics.Add(line);
            if (_diagnostics.Count > 500) _diagnostics.RemoveAt(0);
        }
        try { Diagnostic?.Invoke(line); } catch { }
    }

    /// <summary>
    /// Creates and initialises the mpv client.
    ///
    /// <paramref name="videoHwnd"/> is passed through the <c>wid</c> option **before**
    /// <c>mpv_initialize</c> -- libmpv only reads <c>wid</c> during initialisation, so
    /// setting it afterwards has no effect.
    /// </summary>
    public void Initialize(string libraryPath, string? expectedSha256, string videoHwnd)
    {
        lock (_gate)
        {
            ObjectDisposedException.ThrowIf(_disposed, this);
            ArgumentException.ThrowIfNullOrWhiteSpace(videoHwnd);

            MpvNative.Diagnostics = Log;
            MpvNative.Configure(libraryPath, expectedSha256);

            ApiVersion = MpvNative.mpv_client_api_version();
            Log($"mpv_client_api_version = {ApiVersion} (0x{ApiVersion:X8}) " +
                $"{ApiVersion >> 16}.{ApiVersion & 0xFFFF}");

            var handle = MpvNative.mpv_create();
            if (handle == IntPtr.Zero)
            {
                throw new InvalidOperationException("mpv_create returned NULL.");
            }
            _handle = handle;

            try
            {
                // --- options that must precede mpv_initialize ---
                SetOptionUnlocked("wid", videoHwnd);
                VideoHwnd = videoHwnd;
                SetOptionUnlocked("vo", "gpu-next");
                SetOptionUnlocked("ao", "wasapi");
                SetOptionUnlocked("idle", "yes");
                SetOptionUnlocked("keep-open", "no");
                SetOptionUnlocked("terminal", "no");

                // Lift subtitles clear of the floating control bar.
                //
                // Subtitles are drawn by libmpv inside the video surface (vo=gpu-next burns
                // them into the frame), so the page's .cue-overlay z-index cannot keep them
                // above #bar -- the bar simply covers the bottom of the text. Pushing them
                // up in the engine is the only fix that survives rotation and resize:
                // sub-margin-y is a pixel offset from the bottom of the video, unlike
                // sub-pos which is a percentage of the picture.
                SetOptionUnlocked("sub-margin-y", SubtitleBottomMarginPixels.ToString(System.Globalization.CultureInfo.InvariantCulture));

                var rc = MpvNative.mpv_initialize(_handle);
                if (rc < 0)
                {
                    throw new InvalidOperationException(
                        $"mpv_initialize failed: rc={rc} ({MpvNative.ErrorString(rc)})");
                }
                Log("mpv_initialize succeeded");

                // Decode errors are logged at error level so the UI can distinguish a
                // damaged file from a healthy one without turning every error into a
                // playback failure.
                RequestErrorLogUnlocked();

                // Observe the properties the UI needs. libmpv then pushes a
                // MPV_EVENT_PROPERTY_CHANGE only when a value actually moves, which keeps
                // the wire quiet compared with sampling time-pos on a timer.
                ObservePropertiesUnlocked();

                _state = EngineState.Idle;
                _message = null;
            }
            catch
            {
                // Partial initialisation must not leak a half-built client.
                ReleaseNativeUnlocked();
                throw;
            }
        }

        Publish();
    }

    /// <summary>
    /// Enables error-level log messages so decode problems can be counted separately from
    /// playback failures. Kept in one unsafe helper so the surrounding lifecycle code stays
    /// pointer-free and easy to review.
    /// </summary>
    /// <summary>
    /// Subscribes to the properties that drive the transport UI.
    ///
    /// Only three are observed: position and duration feed the seek bar, and pause keeps
    /// the play/pause glyph honest even when the state changes from outside our own
    /// commands (end of file, a stop, an error).
    /// </summary>
    private unsafe void ObservePropertiesUnlocked()
    {
        void Observe(string name, int format, ulong id)
        {
            var buf = MpvNative.Utf8Z(name);
            fixed (byte* p = buf)
            {
                var rc = MpvNative.mpv_observe_property(_handle, id, p, format);
                Log(rc < 0
                    ? $"observe {name} failed: {MpvNative.ErrorString(rc)}"
                    : $"observing {name}");
            }
        }

        Observe("time-pos", MpvNative.FORMAT_DOUBLE, ObservationId.TimePos);
        Observe("duration", MpvNative.FORMAT_DOUBLE, ObservationId.Duration);
        Observe("pause", MpvNative.FORMAT_FLAG, ObservationId.Pause);
        Observe("eof-reached", MpvNative.FORMAT_FLAG, ObservationId.EofReached);

        // Audio and speed: observed rather than read on demand so the UI sliders follow the
        // engine even when a value changes outside our own commands (mpv clamping a volume,
        // a keybinding, a file that resets speed).
        Observe("volume", MpvNative.FORMAT_DOUBLE, ObservationId.Volume);
        Observe("mute", MpvNative.FORMAT_FLAG, ObservationId.Mute);
        Observe("speed", MpvNative.FORMAT_DOUBLE, ObservationId.Speed);
        // loop-file is a Choice ("no" / "yes" / "inf" / N). Observing it as INT64 avoids
        // the mpv_byte_array marshalling that STRING observation requires, and its integer
        // view is unambiguous: 0 = off, -1 = infinitely, N > 0 = play N times.
        Observe("loop-file", MpvNative.FORMAT_INT64, ObservationId.LoopFile);
    }

    /// <summary>Reply ids used to recognise observed properties in property-change events.</summary>
    private static class ObservationId
    {
        internal const ulong TimePos = 1;
        internal const ulong Duration = 2;
        internal const ulong Pause = 3;
        internal const ulong EofReached = 4;
        internal const ulong Volume = 5;
        internal const ulong Mute = 6;
        internal const ulong Speed = 7;
        internal const ulong LoopFile = 8;
    }

    private unsafe void RequestErrorLogUnlocked()
    {
        var level = MpvNative.Utf8Z("error");
        fixed (byte* pLevel = level)
        {
            MpvNative.mpv_request_log_messages(_handle, pLevel);
        }
    }

    private unsafe void SetOptionUnlocked(string name, string value)
    {
        var n = MpvNative.Utf8Z(name);
        var v = MpvNative.Utf8Z(value);
        int rc;
        fixed (byte* pn = n) fixed (byte* pv = v) rc = MpvNative.mpv_set_option_string(_handle, pn, pv);
        if (rc < 0)
        {
            throw new InvalidOperationException(
                $"mpv_set_option_string('{name}', '{value}') failed: rc={rc} ({MpvNative.ErrorString(rc)})");
        }
        Log($"option {name} = {value}");
    }

    private unsafe int CommandUnlocked(params string[] args)
    {
        var bufs = args.Select(MpvNative.Utf8Z).ToArray();
        var handles = new System.Runtime.InteropServices.GCHandle[bufs.Length];
        try
        {
            unsafe
            {
                var ptrs = stackalloc byte*[bufs.Length + 1];
                for (var i = 0; i < bufs.Length; i++)
                {
                    handles[i] = System.Runtime.InteropServices.GCHandle.Alloc(
                        bufs[i], System.Runtime.InteropServices.GCHandleType.Pinned);
                    ptrs[i] = (byte*)handles[i].AddrOfPinnedObject();
                }
                ptrs[bufs.Length] = null;
                var rc = MpvNative.mpv_command(_handle, ptrs);
                Log($"mpv_command({string.Join(' ', args)}) -> rc={rc} ({MpvNative.ErrorString(rc)})");
                return rc;
            }
        }
        finally
        {
            foreach (var h in handles) if (h.IsAllocated) h.Free();
        }
    }

    private unsafe string? GetPropertyUnlocked(string name)
    {
        var n = MpvNative.Utf8Z(name);
        unsafe
        {
            fixed (byte* pn = n)
            {
                var p = MpvNative.mpv_get_property_string(_handle, pn);
                if (p == IntPtr.Zero) return null;
                try { return System.Runtime.InteropServices.Marshal.PtrToStringUTF8(p); }
                finally { MpvNative.mpv_free(p); }
            }
        }
    }

    private double? GetDoubleUnlocked(string name)
    {
        var text = GetPropertyUnlocked(name);
        return double.TryParse(text, System.Globalization.NumberStyles.Float,
            System.Globalization.CultureInfo.InvariantCulture, out var v) ? v : null;
    }

    // ---------------------------------------------------------------- public commands

    /// <summary>
    /// True once <see cref="Initialize"/> created the native handle and before disposal. Used by
    /// the host to decide whether a queued shell-open can be issued yet.
    /// </summary>
    public bool IsConnected
    {
        get
        {
            lock (_gate)
            {
                return !_disposed && _handle != IntPtr.Zero;
            }
        }
    }

    /// <summary>
    /// Opens a file. A zero return from <c>loadfile</c> means only "the command was
    /// accepted"; success is decided later by the pump from file-loaded/end-file events.
    /// </summary>
    public bool Open(string path)
    {
        lock (_gate)
        {
            if (_disposed || _handle == IntPtr.Zero) return false;
            _mediaPath = path;
            _state = EngineState.Opening;
            _message = null;
            _failureKind = null;
            _failureDetail = null;
            _decodeErrors = 0;
            _sawFileLoaded = false;
            _sawFirstFrame = false;
            _position = null;
            _duration = null;
            _eofReached = false;
            _trackListJson = null;
            _audioTrackId = -1;
            _subtitleTrackId = -1;
            _displayWidth = null;
            _displayHeight = null;
            _screenshotPath = null;
            _screenshotError = null;
            // Rotation is a player-wide display preference, not a per-file property, so it
            // deliberately survives opening a new file: the UI keeps showing the same angle.

            // libmpv keeps `pause` across loadfile, so without this a file opened while the
            // previous one was paused starts paused and the play/pause glyph inverts on the
            // first click. Every open starts playing, which is what the UI promises.
            CommandUnlocked("set", "pause", "no");

            // Re-apply the chosen rotation: a new file resets video-rotate to its own value.
            if (_rotation != 0)
            {
                CommandUnlocked("set", "video-rotate", _rotation.ToString(System.Globalization.CultureInfo.InvariantCulture));
            }

            var rc = CommandUnlocked("loadfile", path);
            if (rc < 0)
            {
                _state = EngineState.Failed;
                _message = $"loadfile rejected: {MpvNative.ErrorString(rc)}";
                Log(_message);
            }
        }
        Publish();
        return true;
    }

    public void Pause()
    {
        lock (_gate)
        {
            if (_disposed || _handle == IntPtr.Zero) return;
            var rc = CommandUnlocked("set", "pause", "yes");
            if (rc >= 0) { _state = EngineState.Paused; _message = null; }
        }
        Publish();
    }

    public void Resume()
    {
        lock (_gate)
        {
            if (_disposed || _handle == IntPtr.Zero) return;
            var rc = CommandUnlocked("set", "pause", "no");
            if (rc >= 0) { _state = EngineState.Playing; _message = null; }
        }
        Publish();
    }

    public void Stop()
    {
        lock (_gate)
        {
            if (_disposed || _handle == IntPtr.Zero) return;
            CommandUnlocked("stop");
            _state = EngineState.Stopped;
            _message = null;
            _position = null;
            // Clearing the media flags is what tells the UI the session is over. They are
            // set on file-loaded/first-frame (L865/L878) and cleared in Open(), so without
            // this they stay true after a stop and statusHasMedia() keeps reporting media --
            // leaving the page's empty state hidden over libmpv's cleared #f0f0f0 surface.
            _sawFileLoaded = false;
            _sawFirstFrame = false;
        }
        Publish();
    }

    /// <summary>Result of a seek request, so the UI can distinguish "accepted" from "ignored".</summary>
    public enum SeekOutcome
    {
        /// <summary>The seek command was handed to libmpv.</summary>
        Accepted,
        /// <summary>No media is loaded yet, so there is nothing to seek.</summary>
        NoMedia,
        /// <summary>The target is outside the known duration.</summary>
        OutOfRange,
        /// <summary>libmpv rejected the command.</summary>
        Failed,
    }

    /// <summary>
    /// Seeks to an absolute position in seconds.
    ///
    /// The command is absolute on purpose: a relative form would accumulate rounding error
    /// across a drag. Callers are expected to throttle while the thumb is moving and issue
    /// one final seek on release, which is what keeps the wire quiet during a drag.
    /// </summary>
    public SeekOutcome SeekTo(double seconds)
    {
        SeekOutcome outcome;
        lock (_gate)
        {
            if (_disposed || _handle == IntPtr.Zero) return SeekOutcome.Failed;
            if (!_sawFileLoaded) return SeekOutcome.NoMedia;
            if (double.IsNaN(seconds) || double.IsInfinity(seconds) || seconds < 0)
            {
                return SeekOutcome.OutOfRange;
            }

            var limit = _duration;
            if (limit is > 0 && seconds > limit.Value)
            {
                // Clamp rather than reject: dragging to the very end is a normal gesture.
                seconds = limit.Value;
            }

            var text = seconds.ToString("F3", System.Globalization.CultureInfo.InvariantCulture);
            var rc = CommandUnlocked("seek", text, "absolute", "exact");
            if (rc < 0)
            {
                Log($"seek to {text}s rejected: {MpvNative.ErrorString(rc)}");
                outcome = SeekOutcome.Failed;
            }
            else
            {
                outcome = SeekOutcome.Accepted;
            }
        }
        Publish();
        return outcome;
    }

    /// <summary>Seek by a relative delta, used by the −5 s / +5 s buttons.</summary>
    public SeekOutcome SeekBy(double deltaSeconds)
    {
        double target;
        lock (_gate)
        {
            if (_disposed || _handle == IntPtr.Zero) return SeekOutcome.Failed;
            if (!_sawFileLoaded) return SeekOutcome.NoMedia;

            var current = _position ?? 0;
            var proposed = current + deltaSeconds;
            if (double.IsNaN(proposed) || double.IsInfinity(proposed))
            {
                return SeekOutcome.OutOfRange;
            }

            // Clamp a backward step past the start: seeking to a negative position would be
            // rejected by libmpv, but "back 5 s" at 2 s should simply land at 0.
            target = Math.Max(0, proposed);
        }
        return SeekTo(target);
    }

    // ---------------------------------------------------------------- audio / speed / loop

    /// <summary>Result of an audio or playback-setting command.</summary>
    public enum SetOutcome
    {
        /// <summary>The value was handed to libmpv.</summary>
        Accepted,
        /// <summary>The value is outside the accepted range.</summary>
        Invalid,
        /// <summary>libmpv rejected the command.</summary>
        Failed,
    }

    /// <summary>Accepted playback speeds, matching the P0 rate menu exactly.</summary>
    public static readonly IReadOnlyList<double> AllowedSpeeds = new[] { 0.5, 0.75, 1.0, 1.25, 1.5, 2.0 };

    /// <summary>
    /// Sets the player volume in mpv's 0..100 scale.
    ///
    /// mpv's own `volume` property accepts values above 100 (software amplification), but
    /// the UI slider stops at 100, so anything outside that range is rejected here rather
    /// than silently amplifying.
    /// </summary>
    public SetOutcome SetVolume(double volume)
    {
        if (double.IsNaN(volume) || double.IsInfinity(volume) || volume < 0 || volume > 100)
        {
            return SetOutcome.Invalid;
        }

        lock (_gate)
        {
            if (_disposed || _handle == IntPtr.Zero) return SetOutcome.Failed;
            var text = volume.ToString("F2", System.Globalization.CultureInfo.InvariantCulture);
            var rc = CommandUnlocked("set", "volume", text);
            if (rc < 0)
            {
                Log($"set volume={text} rejected: {MpvNative.ErrorString(rc)}");
                return SetOutcome.Failed;
            }
            // Optimistic local update so an immediate Snapshot() reflects the request; the
            // observation will overwrite it with mpv's authoritative value.
            _volume = volume;
        }
        Publish();
        return SetOutcome.Accepted;
    }

    /// <summary>Mutes or unmutes. mpv keeps `volume` untouched, so unmuting restores it.</summary>
    public SetOutcome SetMute(bool mute)
    {
        lock (_gate)
        {
            if (_disposed || _handle == IntPtr.Zero) return SetOutcome.Failed;
            var rc = CommandUnlocked("set", "mute", mute ? "yes" : "no");
            if (rc < 0)
            {
                Log($"set mute={mute} rejected: {MpvNative.ErrorString(rc)}");
                return SetOutcome.Failed;
            }
            _mute = mute;
        }
        Publish();
        return SetOutcome.Accepted;
    }

    /// <summary>
    /// Sets the playback speed.
    ///
    /// Only the menu's six values are accepted: the UI offers a fixed list, and accepting
    /// arbitrary speeds would let the label and the actual rate drift apart.
    /// </summary>
    public SetOutcome SetSpeed(double speed)
    {
        if (double.IsNaN(speed) || double.IsInfinity(speed)) return SetOutcome.Invalid;
        if (!AllowedSpeeds.Any(allowed => Math.Abs(allowed - speed) < 0.0001))
        {
            return SetOutcome.Invalid;
        }

        lock (_gate)
        {
            if (_disposed || _handle == IntPtr.Zero) return SetOutcome.Failed;
            var text = speed.ToString("F2", System.Globalization.CultureInfo.InvariantCulture);
            var rc = CommandUnlocked("set", "speed", text);
            if (rc < 0)
            {
                Log($"set speed={text} rejected: {MpvNative.ErrorString(rc)}");
                return SetOutcome.Failed;
            }
            _speed = speed;
        }
        Publish();
        return SetOutcome.Accepted;
    }

    /// <summary>Enables or disables single-file looping via mpv's `loop-file` property.</summary>
    public SetOutcome SetLoopFile(bool loop)
    {
        lock (_gate)
        {
            if (_disposed || _handle == IntPtr.Zero) return SetOutcome.Failed;
            var rc = CommandUnlocked("set", "loop-file", loop ? "inf" : "no");
            if (rc < 0)
            {
                Log($"set loop-file={loop} rejected: {MpvNative.ErrorString(rc)}");
                return SetOutcome.Failed;
            }
            _loopFile = loop;
        }
        Publish();
        return SetOutcome.Accepted;
    }

    // ---------------------------------------------------------------- rotation / tracks / screenshot

    /// <summary>
    /// Sets the display rotation in degrees (0/90/180/270).
    ///
    /// This drives libmpv's <c>video-rotate</c>, which rotates the decoded frame before
    /// scaling. The media file is never touched, and the output parameters report the
    /// rotated dimensions, so aspect handling stays correct without any HWND geometry math.
    /// </summary>
    public SetOutcome SetRotation(int degrees)
    {
        if (degrees is not (0 or 90 or 180 or 270)) return SetOutcome.Invalid;

        lock (_gate)
        {
            if (_disposed || _handle == IntPtr.Zero) return SetOutcome.Failed;
            var rc = CommandUnlocked("set", "video-rotate", degrees.ToString(System.Globalization.CultureInfo.InvariantCulture));
            if (rc < 0)
            {
                Log($"set video-rotate={degrees} rejected: {MpvNative.ErrorString(rc)}");
                return SetOutcome.Failed;
            }
            _rotation = degrees;

            // The presented size is derived locally rather than read from video-out-params:
            // with vo=gpu-next, libmpv applies the rotation in the video output and leaves
            // video-out-params at the pre-rotation geometry (measured; vo=null does swap it).
            // A right-angle turn simply exchanges the axes of the decoded size.
            RefreshDisplaySizeUnlocked();
        }
        Publish();
        return SetOutcome.Accepted;
    }

    /// <summary>Selects an audio track by id, or -1 to disable audio.</summary>
    public SetOutcome SelectAudioTrack(int id)
    {
        lock (_gate)
        {
            if (_disposed || _handle == IntPtr.Zero) return SetOutcome.Failed;
            var rc = CommandUnlocked("set", "aid", id.ToString(System.Globalization.CultureInfo.InvariantCulture));
            if (rc < 0)
            {
                Log($"set aid={id} rejected: {MpvNative.ErrorString(rc)}");
                return SetOutcome.Failed;
            }
            _audioTrackId = id;
        }
        Publish();
        return SetOutcome.Accepted;
    }

    /// <summary>Selects a subtitle track by id, or -1 to turn subtitles off.</summary>
    public SetOutcome SelectSubtitleTrack(int id)
    {
        lock (_gate)
        {
            if (_disposed || _handle == IntPtr.Zero) return SetOutcome.Failed;

            // libmpv clears the subtitle selection with the literal "no"; passing -1 is
            // rejected. Everything else uses the numeric track id.
            var value = id < 0 ? "no" : id.ToString(System.Globalization.CultureInfo.InvariantCulture);
            var rc = CommandUnlocked("set", "sid", value);
            if (rc < 0)
            {
                Log($"set sid={value} rejected: {MpvNative.ErrorString(rc)}");
                return SetOutcome.Failed;
            }
            _subtitleTrackId = id;
        }
        Publish();
        return SetOutcome.Accepted;
    }

    /// <summary>Loads an external subtitle file. Returns the outcome plus any engine message.</summary>
    public (SetOutcome Outcome, string Detail) LoadSubtitle(string path)
    {
        if (string.IsNullOrWhiteSpace(path) || !File.Exists(path))
        {
            return (SetOutcome.Invalid, "The subtitle file could not be found.");
        }

        lock (_gate)
        {
            if (_disposed || _handle == IntPtr.Zero) return (SetOutcome.Failed, "No engine.");
            if (!_sawFileLoaded) return (SetOutcome.Failed, "No media is loaded.");

            var rc = CommandUnlocked("sub-add", path, "select");
            if (rc < 0)
            {
                Log($"sub-add rejected: {MpvNative.ErrorString(rc)}");
                return (SetOutcome.Failed, MpvNative.ErrorString(rc));
            }
            // The engine picks the new track id; refresh it from the property rather than
            // guessing.
            RefreshTrackStateUnlocked();
        }
        Publish();
        return (SetOutcome.Accepted, "ok");
    }

    /// <summary>
    /// Writes a PNG of the current video frame.
    ///
    /// Uses libmpv's own screenshot command, so the pixels come from the decoded frame and
    /// the source file is only read.
    /// </summary>
    public (SetOutcome Outcome, string? Path, string? Error) SaveScreenshot(string targetPath)
    {
        lock (_gate)
        {
            if (_disposed || _handle == IntPtr.Zero) return (SetOutcome.Failed, null, "No engine.");
            if (!_sawFirstFrame) return (SetOutcome.Failed, null, "No frame has been decoded yet.");

            try
            {
                var dir = Path.GetDirectoryName(targetPath);
                if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
            }
            catch (Exception ex)
            {
                return (SetOutcome.Failed, null, ex.GetType().Name);
            }

            var rc = CommandUnlocked("screenshot-to-file", targetPath, "video");
            if (rc < 0)
            {
                var err = MpvNative.ErrorString(rc);
                Log($"screenshot-to-file rejected: {err}");
                _screenshotError = err;
                return (SetOutcome.Failed, null, err);
            }

            // mpv writes asynchronously on its own thread; give it a moment and verify.
            for (var i = 0; i < 30; i++)
            {
                if (File.Exists(targetPath) && new FileInfo(targetPath).Length > 0)
                {
                    _screenshotPath = targetPath;
                    _screenshotError = null;
                    Log($"screenshot written: {targetPath}");
                    return (SetOutcome.Accepted, targetPath, null);
                }
                Thread.Sleep(100);
            }

            _screenshotError = "The engine reported success but no file appeared.";
            return (SetOutcome.Failed, null, _screenshotError);
        }
    }

    /// <summary>
    /// Re-reads the track table and the currently selected ids.
    ///
    /// Called after any operation that can change the table (open, sub-add, track switch)
    /// so the UI never shows a stale list.
    /// </summary>
    private void RefreshTrackStateUnlocked()
    {
        _trackListJson = GetPropertyUnlocked("track-list");
        var sid = GetPropertyUnlocked("sid");
        var aid = GetPropertyUnlocked("aid");
        _subtitleTrackId = int.TryParse(sid, out var s) ? s : -1;
        _audioTrackId = int.TryParse(aid, out var a) ? a : -1;

        // Rotated output size: video-params keeps the decoded size, so the presented
        // dimensions must come from video-out-params.
        RefreshDisplaySizeUnlocked();
    }

    /// <summary>
    /// Recomputes the presented video size from the decoded size and the current rotation.
    ///
    /// Deliberately not read from video-out-params: with vo=gpu-next libmpv applies rotation
    /// in the video output and leaves that property at the decoded geometry (verified by
    /// running the same build with vo=null, where it does swap). Deriving it here keeps the
    /// reported size matching what the user actually sees, at every rotation.
    /// </summary>
    private void RefreshDisplaySizeUnlocked()
    {
        var sourceW = GetDoubleUnlocked("video-params/w");
        var sourceH = GetDoubleUnlocked("video-params/h");
        if (sourceW is not > 0 || sourceH is not > 0)
        {
            _displayWidth = null;
            _displayHeight = null;
            return;
        }

        var sideways = _rotation is 90 or 270;
        _displayWidth = sideways ? sourceH : sourceW;
        _displayHeight = sideways ? sourceW : sourceH;
    }

    // ---------------------------------------------------------------- event pump

    private int _decodeErrors;
    private bool _sawFileLoaded;
    private bool _sawFirstFrame;
    private bool _audioActive;
    private double? _position;
    private double? _duration;
    private bool _eofReached;
    /// <summary>
    /// Bottom margin, in pixels, applied to engine-rendered subtitles.
    ///
    /// Sized to clear the floating control bar (~85 px tall including its shadow) with a
    /// little breathing room, so subtitle text stays fully readable while the bar is shown.
    /// </summary>
    internal const int SubtitleBottomMarginPixels = 120;

    private double _volume = 100;
    private bool _mute;
    private double _speed = 1.0;
    private bool _loopFile;
    private int _rotation;
    private double? _displayWidth;
    private double? _displayHeight;
    private int _audioTrackId = -1;
    private int _subtitleTrackId = -1;
    private string? _trackListJson;
    private string? _screenshotPath;
    private string? _screenshotError;

    /// <summary>
    /// Processes one batch of pending mpv events. MUST be called from a single dedicated
    /// thread: libmpv forbids concurrent <c>mpv_wait_event</c> on one handle.
    ///
    /// Returns false once the client is gone so the caller can end its loop.
    /// </summary>
    internal bool PumpOnce(int timeoutMs, out bool changed)
    {
        changed = false;
        if (_disposed) return false;

        IntPtr handle;
        lock (_gate)
        {
            if (_handle == IntPtr.Zero) return false;
            handle = _handle;
        }

        var p = MpvNative.mpv_wait_event(handle, timeoutMs / 1000.0);
        if (p == IntPtr.Zero) return !_disposed;

        var ev = System.Runtime.InteropServices.Marshal.PtrToStructure<MpvNative.MpvEvent>(p);
        if (ev.EventId == MpvNative.EVENT_NONE) return true;

        lock (_gate)
        {
            if (_disposed) return false;

            switch (ev.EventId)
            {
                case MpvNative.EVENT_START_FILE:
                    _state = EngineState.Opening;
                    changed = true;
                    break;

                case MpvNative.EVENT_FILE_LOADED:
                    _sawFileLoaded = true;
                    if (_state == EngineState.Opening) _state = EngineState.Loaded;
                    Log("file-loaded (demuxer accepted the file)");
                    // The track table only exists once the demuxer has read it.
                    RefreshTrackStateUnlocked();
                    changed = true;
                    break;

                case MpvNative.EVENT_VIDEO_RECONFIG:
                {
                    var w = GetDoubleUnlocked("video-params/w");
                    if (w is > 0 && !_sawFirstFrame)
                    {
                        _sawFirstFrame = true;
                        if (_state is EngineState.Loaded or EngineState.Opening)
                        {
                            _state = EngineState.FirstFrame;
                        }
                        Log($"first video frame: {w}x{GetDoubleUnlocked("video-params/h")}");
                        changed = true;
                    }

                    // A reconfig also fires when the rotation changes, and this is the only
                    // point where video-out-params is guaranteed to describe the new
                    // presentation. Reading it in the command handler raced the reconfig.
                    var prevW = _displayWidth;
                    var prevH = _displayHeight;
                    RefreshDisplaySizeUnlocked();
                    if (_displayWidth != prevW || _displayHeight != prevH)
                    {
                        Log($"display size {_displayWidth}x{_displayHeight} (rotation {_rotation})");
                        changed = true;
                    }
                    break;
                }

                case MpvNative.EVENT_AUDIO_RECONFIG:
                {
                    var paramsText = GetPropertyUnlocked("audio-params");
                    var active = !string.IsNullOrWhiteSpace(paramsText);
                    if (active != _audioActive)
                    {
                        _audioActive = active;
                        Log($"audio output {(active ? "active" : "inactive")}: {paramsText}");
                        changed = true;
                    }
                    break;
                }

                case MpvNative.EVENT_PLAYBACK_RESTART:
                    if (_state is EngineState.Loaded or EngineState.FirstFrame)
                    {
                        var paused = GetPropertyUnlocked("pause") == "yes";
                        _state = paused ? EngineState.Paused : EngineState.Playing;
                    }
                    else if (_state == EngineState.Playing)
                    {
                        var paused = GetPropertyUnlocked("pause") == "yes";
                        if (paused) _state = EngineState.Paused;
                    }
                    changed = true;
                    break;

                case MpvNative.EVENT_END_FILE:
                {
                    var ef = System.Runtime.InteropServices.Marshal.PtrToStructure<MpvNative.MpvEventEndFile>(ev.Data);
                    var reason = MpvNative.EndFileReasonName(ef.Reason);
                    Log($"end-file reason={reason} error={ef.Error} ({MpvNative.ErrorString(ef.Error)})");

                    if (ef.Reason == MpvNative.END_FILE_ERROR)
                    {
                        // Only a genuine end-file error is a playback failure. Decode errors
                        // logged during playback are counted separately.
                        _state = EngineState.Failed;
                        _message = $"playback failed: {MpvNative.ErrorString(ef.Error)}";
                        // -17 is MPV_ERROR_UNSUPPORTED ("unrecognized file format"): the file
                        // exists but is not media. Any other error is a generic load failure.
                        _failureKind = ef.Error == -17 ? "MEDIA_INVALID" : "MEDIA_LOAD_FAILED";
                        _failureDetail = MpvNative.ErrorString(ef.Error);
                        // A failed end is also the end of the session: drop the media flags so
                        // the empty state comes back and the error panel has somewhere to sit.
                        // State stays Failed so the UI still reports why.
                        _sawFileLoaded = false;
                        _sawFirstFrame = false;
                        _position = null;
                    }
                    else if (ef.Reason == MpvNative.END_FILE_EOF)
                    {
                        _state = EngineState.Ended;
                        // Same rationale as Stop(): reaching the end ends the session. libmpv
                        // has already cleared the surface to its default background, so leaving
                        // the media flags set would keep the page's empty state hidden and show
                        // a bare #f0f0f0 rectangle with a 00:00/--:-- clock.
                        _sawFileLoaded = false;
                        _sawFirstFrame = false;
                        _position = null;
                    }
                    else
                    {
                        _state = EngineState.Stopped;
                        _sawFileLoaded = false;
                        _sawFirstFrame = false;
                        _position = null;
                    }
                    changed = true;
                    break;
                }

                case MpvNative.EVENT_LOG_MESSAGE:
                {
                    var lm = System.Runtime.InteropServices.Marshal.PtrToStructure<MpvNative.MpvEventLogMessage>(ev.Data);
                    var level = System.Runtime.InteropServices.Marshal.PtrToStringUTF8(lm.Level) ?? "";
                    var text = System.Runtime.InteropServices.Marshal.PtrToStringUTF8(lm.Text) ?? "";
                    if (level is "error" or "fatal")
                    {
                        _decodeErrors++;
                        Log($"decode-error #{_decodeErrors}: {text.Trim()}");
                        changed = true;
                    }
                    break;
                }

                case MpvNative.EVENT_PROPERTY_CHANGE:
                {
                    changed |= ApplyPropertyChangeUnlocked(ev.Data);
                    break;
                }
            }
        }

        return true;
    }

    /// <summary>
    /// Applies one observed property change.
    ///
    /// Returns true when the value the UI cares about actually moved, so the pump only
    /// publishes when something visibly changed -- a paused player still gets time-pos
    /// notifications from libmpv, and forwarding those would make the UI jitter.
    /// </summary>
    private unsafe bool ApplyPropertyChangeUnlocked(IntPtr data)
    {
        if (data == IntPtr.Zero) return false;

        var prop = System.Runtime.InteropServices.Marshal.PtrToStructure<MpvNative.MpvEventProperty>(data);
        var name = System.Runtime.InteropServices.Marshal.PtrToStringUTF8(prop.Name) ?? "";

        // MPV_FORMAT_NONE means the property became unavailable (file closed, etc.).
        if (prop.Format == MpvNative.FORMAT_NONE)
        {
            switch (name)
            {
                case "time-pos":
                    if (_position is null) return false;
                    _position = null;
                    return true;
                case "duration":
                    if (_duration is null) return false;
                    _duration = null;
                    return true;
                case "pause":
                    return false;
                case "eof-reached":
                    if (!_eofReached) return false;
                    _eofReached = false;
                    return true;

                // Audio/speed/loop keep their last known value when the property goes
                // unavailable: they are player-wide settings, not per-file, so the UI
                // should keep showing what the user chose.
                case "volume":
                case "mute":
                case "speed":
                case "loop-file":
                    return false;

                default:
                    return false;
            }
        }

        switch (name)
        {
            case "time-pos":
            {
                if (prop.Format != MpvNative.FORMAT_DOUBLE) return false;
                var value = *(double*)prop.Data;
                if (_position is not null && Math.Abs(_position.Value - value) < 0.001) return false;
                _position = value;
                // A live position means playback is advancing; if we were parked in Paused
                // or Stopped the pause property below is what actually decides the state.
                return true;
            }

            case "duration":
            {
                if (prop.Format != MpvNative.FORMAT_DOUBLE) return false;
                var value = *(double*)prop.Data;
                if (_duration is not null && Math.Abs(_duration.Value - value) < 0.001) return false;
                _duration = value;
                return true;
            }

            case "pause":
            {
                if (prop.Format != MpvNative.FORMAT_FLAG) return false;
                var paused = *(int*)prop.Data != 0;
                var next = paused ? EngineState.Paused : EngineState.Playing;

                // Only promote between Paused and Playing. Opening/Loaded/Stopped/Ended/
                // Failed are owned by their own events; let those decide.
                if (_state is EngineState.Paused or EngineState.Playing or EngineState.FirstFrame)
                {
                    if (_state == next) return false;
                    _state = next;
                    return true;
                }
                return false;
            }

            case "eof-reached":
            {
                if (prop.Format != MpvNative.FORMAT_FLAG) return false;
                var reached = *(int*)prop.Data != 0;
                if (reached == _eofReached) return false;
                _eofReached = reached;
                return true;
            }

            case "volume":
            {
                if (prop.Format != MpvNative.FORMAT_DOUBLE) return false;
                var value = *(double*)prop.Data;
                if (Math.Abs(_volume - value) < 0.01) return false;
                _volume = value;
                return true;
            }

            case "mute":
            {
                if (prop.Format != MpvNative.FORMAT_FLAG) return false;
                var muted = *(int*)prop.Data != 0;
                if (muted == _mute) return false;
                _mute = muted;
                return true;
            }

            case "speed":
            {
                if (prop.Format != MpvNative.FORMAT_DOUBLE) return false;
                var value = *(double*)prop.Data;
                if (Math.Abs(_speed - value) < 0.0001) return false;
                _speed = value;
                return true;
            }

            case "loop-file":
            {
                // INT64 view of the Choice: 0 = off, -1 = infinite, N > 0 = repeat count.
                // Anything other than 0 counts as "looping" for the toggle's purpose.
                if (prop.Format != MpvNative.FORMAT_INT64) return false;
                var value = *(long*)prop.Data;
                var looping = value != 0;
                if (looping == _loopFile) return false;
                _loopFile = looping;
                return true;
            }

            default:
                return false;
        }
    }

    /// <summary>Builds a status snapshot. Safe to call from the pump thread.</summary>
    internal EngineStatus Snapshot()
    {
        lock (_gate)
        {
            return new EngineStatus(
                State: _state,
                MediaPath: _mediaPath,
                Message: _message,
                VideoWidth: _handle == IntPtr.Zero ? null : GetDoubleUnlocked("video-params/w"),
                VideoHeight: _handle == IntPtr.Zero ? null : GetDoubleUnlocked("video-params/h"),
                // Position and duration come from the observed properties, not a fresh
                // read: they are already current, and reading them again on every snapshot
                // would add a native round trip per UI update for no new information.
                DurationSeconds: _duration,
                PositionSeconds: _position,
                // 'video-codec' is the property that answers here; 'video-codec-name' reads
                // back null in this build (measured), so it silently produced an empty field.
                VideoCodec: _handle == IntPtr.Zero ? null : GetPropertyUnlocked("video-codec"),
                AudioCodec: _handle == IntPtr.Zero ? null : GetPropertyUnlocked("audio-codec-name"),
                AudioOutputActive: _audioActive,
                DecodeErrorCount: _decodeErrors,
                SawFirstFrame: _sawFirstFrame,
                SawFileLoaded: _sawFileLoaded,
                FailureKind: _failureKind,
                FailureDetail: _failureDetail,
                Volume: _volume,
                Mute: _mute,
                Speed: _speed,
                LoopFile: _loopFile,
                Rotation: _rotation,
                DisplayWidth: _displayWidth,
                DisplayHeight: _displayHeight,
                AudioTrackId: _audioTrackId,
                SubtitleTrackId: _subtitleTrackId,
                TrackList: _trackListJson,
                ScreenshotPath: _screenshotPath,
                ScreenshotError: _screenshotError);
        }
    }

    /// <summary>Raises StatusChanged with a snapshot already taken by the pump thread.</summary>
    internal void RaiseStatus(EngineStatus status)
    {
        try { StatusChanged?.Invoke(status); } catch { }
    }

    /// <summary>Records a pump-thread failure as a diagnostic plus a transition to Failed.</summary>
    internal void LogPumpFailure(Exception ex)
    {
        lock (_gate)
        {
            if (_disposed) return;
            _state = EngineState.Failed;
            _message = $"event pump failed: {ex.GetType().Name}";
        }
        Log($"event pump exception: {ex}");
    }

    /// <summary>Publishes a status snapshot to whichever thread listens.</summary>
    internal void Publish()
    {
        EngineStatus status;
        try { status = Snapshot(); } catch { return; }
        try { StatusChanged?.Invoke(status); } catch { }
    }

    // ---------------------------------------------------------------- disposal

    private void ReleaseNativeUnlocked()
    {
        if (_handle == IntPtr.Zero) return;
        var handle = _handle;
        _handle = IntPtr.Zero;
        try
        {
            MpvNative.mpv_terminate_destroy(handle);
            Log("mpv_terminate_destroy completed");
        }
        catch (Exception ex)
        {
            Log($"mpv_terminate_destroy threw {ex.GetType().Name}: {ex.Message}");
        }
    }

    /// <summary>Idempotent: the second and later calls do nothing.</summary>
    public void Dispose()
    {
        lock (_gate)
        {
            if (_disposed) return;
            _disposed = true;
            ReleaseNativeUnlocked();
            _state = EngineState.Idle;
        }
    }
}

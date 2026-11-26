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
    string? FailureDetail = null);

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
        }
        Publish();
    }

    // ---------------------------------------------------------------- event pump

    private int _decodeErrors;
    private bool _sawFileLoaded;
    private bool _sawFirstFrame;
    private bool _audioActive;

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
                    }
                    else if (ef.Reason == MpvNative.END_FILE_EOF)
                    {
                        _state = EngineState.Ended;
                    }
                    else
                    {
                        _state = EngineState.Stopped;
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
            }
        }

        return true;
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
                DurationSeconds: _handle == IntPtr.Zero ? null : GetDoubleUnlocked("duration"),
                PositionSeconds: _handle == IntPtr.Zero ? null : GetDoubleUnlocked("time-pos"),
                VideoCodec: _handle == IntPtr.Zero ? null : GetPropertyUnlocked("video-codec-name"),
                AudioCodec: _handle == IntPtr.Zero ? null : GetPropertyUnlocked("audio-codec-name"),
                AudioOutputActive: _audioActive,
                DecodeErrorCount: _decodeErrors,
                SawFirstFrame: _sawFirstFrame,
                SawFileLoaded: _sawFileLoaded,
                FailureKind: _failureKind,
                FailureDetail: _failureDetail);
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

using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;

namespace AetherPlayer.Host.Engine;

/// <summary>
/// libmpv client API surface, deliberately minimal.
///
/// ABI notes (Windows x64 / LLP64):
///   <c>unsigned long mpv_client_api_version(void)</c> is **32-bit**, so it maps to
///   <c>uint</c>. Declaring it <c>ulong</c> silently reads garbage into the upper half.
///   Every <c>const char*</c> is UTF-8; strings are marshalled explicitly, never by
///   default ANSI marshalling.
///
/// Only the entry points this stage actually needs are declared. Copying the whole API
/// would widen the attack and review surface for no benefit.
/// </summary>
internal static unsafe partial class MpvNative
{
    /// <summary>Logical library name used by the import resolver.</summary>
    internal const string LibraryName = "libmpv-2";

    private static IntPtr _loadedHandle;
    private static string? _loadedPath;
    private static bool _resolverInstalled;
    private static readonly object LoadGate = new();

    /// <summary>Raised for every failing native call so the caller can log it.</summary>
    internal static Action<string>? Diagnostics { get; set; }

    private static void Note(string message)
    {
        try { Diagnostics?.Invoke(message); } catch { /* diagnostics must never throw */ }
    }

    // ---------------------------------------------------------------- API version
    [LibraryImport(LibraryName, EntryPoint = "mpv_client_api_version")]
    [UnmanagedCallConv(CallConvs = [typeof(System.Runtime.CompilerServices.CallConvCdecl)])]
    internal static partial uint mpv_client_api_version();

    // ---------------------------------------------------------------- lifecycle
    [LibraryImport(LibraryName, EntryPoint = "mpv_create")]
    [UnmanagedCallConv(CallConvs = [typeof(System.Runtime.CompilerServices.CallConvCdecl)])]
    internal static partial IntPtr mpv_create();

    [LibraryImport(LibraryName, EntryPoint = "mpv_initialize")]
    [UnmanagedCallConv(CallConvs = [typeof(System.Runtime.CompilerServices.CallConvCdecl)])]
    internal static partial int mpv_initialize(IntPtr ctx);

    [LibraryImport(LibraryName, EntryPoint = "mpv_terminate_destroy")]
    [UnmanagedCallConv(CallConvs = [typeof(System.Runtime.CompilerServices.CallConvCdecl)])]
    internal static partial void mpv_terminate_destroy(IntPtr ctx);

    // ---------------------------------------------------------------- options / properties
    [LibraryImport(LibraryName, EntryPoint = "mpv_set_option_string")]
    [UnmanagedCallConv(CallConvs = [typeof(System.Runtime.CompilerServices.CallConvCdecl)])]
    internal static partial int mpv_set_option_string(IntPtr ctx, byte* name, byte* value);

    [LibraryImport(LibraryName, EntryPoint = "mpv_set_property_string")]
    [UnmanagedCallConv(CallConvs = [typeof(System.Runtime.CompilerServices.CallConvCdecl)])]
    internal static partial int mpv_set_property_string(IntPtr ctx, byte* name, byte* value);

    [LibraryImport(LibraryName, EntryPoint = "mpv_get_property_string")]
    [UnmanagedCallConv(CallConvs = [typeof(System.Runtime.CompilerServices.CallConvCdecl)])]
    internal static partial IntPtr mpv_get_property_string(IntPtr ctx, byte* name);

    [LibraryImport(LibraryName, EntryPoint = "mpv_free")]
    [UnmanagedCallConv(CallConvs = [typeof(System.Runtime.CompilerServices.CallConvCdecl)])]
    internal static partial void mpv_free(IntPtr data);

    // ---------------------------------------------------------------- commands
    [LibraryImport(LibraryName, EntryPoint = "mpv_command")]
    [UnmanagedCallConv(CallConvs = [typeof(System.Runtime.CompilerServices.CallConvCdecl)])]
    internal static partial int mpv_command(IntPtr ctx, byte** args);

    // ---------------------------------------------------------------- events
    [LibraryImport(LibraryName, EntryPoint = "mpv_wait_event")]
    [UnmanagedCallConv(CallConvs = [typeof(System.Runtime.CompilerServices.CallConvCdecl)])]
    internal static partial IntPtr mpv_wait_event(IntPtr ctx, double timeout);

    [LibraryImport(LibraryName, EntryPoint = "mpv_error_string")]
    [UnmanagedCallConv(CallConvs = [typeof(System.Runtime.CompilerServices.CallConvCdecl)])]
    internal static partial IntPtr mpv_error_string(int error);

    [LibraryImport(LibraryName, EntryPoint = "mpv_request_log_messages")]
    [UnmanagedCallConv(CallConvs = [typeof(System.Runtime.CompilerServices.CallConvCdecl)])]
    internal static partial int mpv_request_log_messages(IntPtr ctx, byte* minLevel);

    [LibraryImport(LibraryName, EntryPoint = "mpv_set_wakeup_callback")]
    [UnmanagedCallConv(CallConvs = [typeof(System.Runtime.CompilerServices.CallConvCdecl)])]
    internal static partial int mpv_set_wakeup_callback(IntPtr ctx, IntPtr callback, IntPtr data);

    // ---------------------------------------------------------------- property observation
    //
    // Observation is what keeps the UI honest without polling: libmpv pushes a
    // MPV_EVENT_PROPERTY_CHANGE whenever an observed property actually changes, so the
    // host never has to sample time-pos on a timer.
    [LibraryImport(LibraryName, EntryPoint = "mpv_observe_property")]
    [UnmanagedCallConv(CallConvs = [typeof(System.Runtime.CompilerServices.CallConvCdecl)])]
    internal static partial int mpv_observe_property(IntPtr ctx, ulong replyUserdata, byte* name, int format);

    [LibraryImport(LibraryName, EntryPoint = "mpv_unobserve_property")]
    [UnmanagedCallConv(CallConvs = [typeof(System.Runtime.CompilerServices.CallConvCdecl)])]
    internal static partial int mpv_unobserve_property(IntPtr ctx, ulong replyUserdata);

    // ---------------------------------------------------------------- structs / enums
    internal enum MpvFormat { None = 0, String = 1, Flag = 3, Int64 = 4, Double = 5, Node = 6 }

    internal const int FORMAT_NONE = 0;
    internal const int FORMAT_FLAG = 3;
    internal const int FORMAT_INT64 = 4;
    internal const int FORMAT_DOUBLE = 5;

    /// <summary>client.h: { int event_id; int64_t reply_userdata; void *data; } -- 24 bytes on x64.</summary>
    [StructLayout(LayoutKind.Sequential)]
    internal struct MpvEvent
    {
        public int EventId;
        public long ReplyUserdata;
        public IntPtr Data;
    }

    /// <summary>client.h: struct mpv_event_end_file.</summary>
    [StructLayout(LayoutKind.Sequential)]
    internal struct MpvEventEndFile
    {
        public int Reason;
        public int Error;
        public long PlaylistEntryId;
        public int PlaylistInsertId;
        public int PlaylistInsertNumEntries;
    }

    /// <summary>client.h: struct mpv_event_log_message.</summary>
    [StructLayout(LayoutKind.Sequential)]
    internal struct MpvEventLogMessage
    {
        public IntPtr Prefix;
        public IntPtr Level;
        public IntPtr Text;
        public int LogLevel;
    }

    /// <summary>
    /// client.h: struct mpv_event_property { const char *name; mpv_format format; void *data; }
    ///
    /// On x64 the enum is 4 bytes followed by 4 bytes of padding before the pointer.
    /// </summary>
    [StructLayout(LayoutKind.Sequential)]
    internal struct MpvEventProperty
    {
        public IntPtr Name;
        public int Format;
        public IntPtr Data;
    }

    /// <summary>client.h: enum mpv_end_file_reason.</summary>
    internal const int END_FILE_EOF = 0;
    internal const int END_FILE_STOP = 2;
    internal const int END_FILE_QUIT = 3;
    internal const int END_FILE_ERROR = 4;
    internal const int END_FILE_REDIRECT = 5;

    // --- mpv_event_id values actually consumed
    internal const int EVENT_NONE = 0;
    internal const int EVENT_SHUTDOWN = 1;
    internal const int EVENT_LOG_MESSAGE = 2;
    internal const int EVENT_COMMAND_REPLY = 5;
    internal const int EVENT_START_FILE = 6;
    internal const int EVENT_END_FILE = 7;
    internal const int EVENT_FILE_LOADED = 8;
    internal const int EVENT_VIDEO_RECONFIG = 17;
    internal const int EVENT_AUDIO_RECONFIG = 18;
    internal const int EVENT_PLAYBACK_RESTART = 21;
    internal const int EVENT_PROPERTY_CHANGE = 22;

    internal static string EventName(int id) => id switch
    {
        EVENT_NONE => "none",
        EVENT_SHUTDOWN => "shutdown",
        EVENT_LOG_MESSAGE => "log-message",
        EVENT_COMMAND_REPLY => "command-reply",
        EVENT_START_FILE => "start-file",
        EVENT_END_FILE => "end-file",
        EVENT_FILE_LOADED => "file-loaded",
        EVENT_VIDEO_RECONFIG => "video-reconfig",
        EVENT_AUDIO_RECONFIG => "audio-reconfig",
        EVENT_PLAYBACK_RESTART => "playback-restart",
        EVENT_PROPERTY_CHANGE => "property-change",
        _ => $"event-{id}",
    };

    internal static string EndFileReasonName(int reason) => reason switch
    {
        END_FILE_EOF => "eof",
        END_FILE_STOP => "stop",
        END_FILE_QUIT => "quit",
        END_FILE_ERROR => "error",
        END_FILE_REDIRECT => "redirect",
        _ => $"reason-{reason}",
    };

    // ---------------------------------------------------------------- helpers
    internal static byte[] Utf8Z(string s)
    {
        var body = Encoding.UTF8.GetBytes(s);
        var buf = new byte[body.Length + 1];
        Buffer.BlockCopy(body, 0, buf, 0, body.Length);
        return buf;
    }

    internal static string ErrorString(int code)
    {
        try
        {
            var p = mpv_error_string(code);
            return p == IntPtr.Zero ? "(null)" : Marshal.PtrToStringUTF8(p) ?? "(invalid)";
        }
        catch { return "(unavailable)"; }
    }

    /// <summary>Raised when the external libmpv could not be located or verified.</summary>
    internal sealed class DependencyNotConfiguredException(string message) : Exception(message);

    /// <summary>The path the resolver actually loaded, for the diagnostics report.</summary>
    internal static string? LoadedPath => _loadedPath;

    /// <summary>
    /// Installs a DllImport resolver that loads libmpv from an explicitly supplied path.
    ///
    /// The path comes from the caller (which reads the AETHER_LIBMPV_PATH environment
    /// variable). Nothing in this assembly embeds a machine-specific location, and the
    /// library is never discovered through PATH, the working directory, or the app folder.
    /// </summary>
    internal static void Configure(string explicitPath, string? expectedSha256)
    {
        lock (LoadGate)
        {
            if (!File.Exists(explicitPath))
            {
                throw new DependencyNotConfiguredException(
                    $"libmpv not found at the configured path: {explicitPath}");
            }

            if (!string.IsNullOrWhiteSpace(expectedSha256))
            {
                var actual = ComputeSha256(explicitPath);
                if (!string.Equals(actual, expectedSha256, StringComparison.OrdinalIgnoreCase))
                {
                    throw new DependencyNotConfiguredException(
                        $"libmpv hash mismatch. expected={expectedSha256} actual={actual}");
                }
                Note($"libmpv hash verified: {actual}");
            }
            else
            {
                Note("libmpv hash NOT verified (no expected hash supplied)");
            }

            if (!NativeLibrary.TryLoad(explicitPath, out var handle))
            {
                throw new DependencyNotConfiguredException(
                    $"NativeLibrary.TryLoad failed for {explicitPath}");
            }

            _loadedHandle = handle;
            _loadedPath = explicitPath;

            if (!_resolverInstalled)
            {
                NativeLibrary.SetDllImportResolver(typeof(MpvNative).Assembly, Resolve);
                _resolverInstalled = true;
            }

            Note($"libmpv loaded from {explicitPath}");
        }
    }

    private static IntPtr Resolve(string libraryName, Assembly assembly, DllImportSearchPath? searchPath)
    {
        if (!libraryName.Contains(LibraryName, StringComparison.OrdinalIgnoreCase))
        {
            return IntPtr.Zero; // not ours
        }

        if (_loadedHandle != IntPtr.Zero)
        {
            return _loadedHandle;
        }

        // No resolver path: never fall back to an implicit search location.
        throw new DependencyNotConfiguredException(
            "libmpv was requested before AETHER_LIBMPV_PATH was configured.");
    }

    private static string ComputeSha256(string path)
    {
        using var sha = System.Security.Cryptography.SHA256.Create();
        using var fs = File.OpenRead(path);
        return Convert.ToHexString(sha.ComputeHash(fs));
    }
}

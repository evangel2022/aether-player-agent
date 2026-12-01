using System.IO.Pipes;
using System.Text;
using System.Threading;

namespace AetherPlayer.Host;

/// <summary>
/// Makes the host single-instance and lets a later launch hand its files to the first window.
///
/// Why a named pipe and not WM_COPYDATA: the message has to carry arbitrary Unicode paths
/// (CJK, spaces, quotes) and an unknown count. A pipe with a length-prefixed UTF-8 frame does
/// that without the shell's argument-length ceiling or a window-handle protocol.
///
/// Lifetime: the mutex is the authority on "who is primary". It is owned by the process, so a
/// crashed instance cannot leave a stale primary behind the way a lock file would.
/// </summary>
internal sealed class SingleInstance : IDisposable
{
    private const string MutexName = @"Local\AetherPlayer.Host.SingleInstance";
    private const string PipeName = "AetherPlayer.Host.OpenFiles";

    private Mutex? _mutex;
    private bool _owned;
    private Thread? _listener;
    private volatile bool _running;
    private Action<string[]>? _sink;

    /// <summary>True when this process owns the mutex and should show the window.</summary>
    public bool IsPrimary => _owned;

    public SingleInstance()
    {
        // Local\ scopes the name to this session: two users logged in simultaneously each get
        // their own player, which is what a desktop app should do.
        _mutex = new Mutex(initiallyOwned: false, MutexName, out _);
        try
        {
            _owned = _mutex.WaitOne(0);
        }
        catch (AbandonedMutexException)
        {
            // The previous owner died without releasing. We are the primary now and the mutex
            // is ours, which is exactly the recovery we want.
            _owned = true;
        }
    }

    /// <summary>Starts the pipe server. Only meaningful on the primary instance.</summary>
    public void StartListening(Action<string[]> onFiles)
    {
        if (!_owned || _running)
        {
            return;
        }

        _sink = onFiles;
        _running = true;
        _listener = new Thread(ListenLoop)
        {
            IsBackground = true,
            Name = "AetherPlayer.FileListener",
        };
        _listener.Start();
    }

    /// <summary>
    /// Sends <paramref name="files"/> to whichever process owns the mutex. Called on the
    /// secondary instance, which then exits.
    /// </summary>
    public void ForwardToPrimary(string[] files)
    {
        if (files is null || files.Length == 0)
        {
            return;
        }

        var payload = encode(files);

        // Never block a second launch forever: the primary may be shutting down.
        for (var attempt = 0; attempt < 3; attempt++)
        {
            try
            {
                using var client = new NamedPipeClientStream(".", PipeName, PipeDirection.Out);
                client.Connect(500);
                client.Write(payload, 0, payload.Length);
                client.Flush();
                return;
            }
            catch (Exception ex) when (ex is IOException or TimeoutException or UnauthorizedAccessException)
            {
                Thread.Sleep(120);
            }
        }

        // Could not reach the primary (it is exiting). Falling through silently is better than
        // spawning a second window: the user's intent was to open a file in the running player.
    }

    private void ListenLoop()
    {
        while (_running)
        {
            try
            {
                using var server = new NamedPipeServerStream(
                    PipeName, PipeDirection.In, 1,
                    PipeTransmissionMode.Byte, PipeOptions.None);

                server.WaitForConnection();

                var buffer = new MemoryStream();
                server.CopyTo(buffer);
                var files = decode(buffer.ToArray());

                if (files.Length > 0)
                {
                    _sink?.Invoke(files);
                }
            }
            catch (Exception) when (!_running)
            {
                // Shutting down: expected.
            }
            catch (Exception)
            {
                // A malformed or interrupted client must not kill the listener.
                Thread.Sleep(80);
            }
        }
    }

    /// <summary>UTF-8, length-prefixed frames: [int32 byteLen][utf8 bytes] repeated.</summary>
    private static byte[] encode(string[] files)
    {
        using var ms = new MemoryStream();
        using var w = new BinaryWriter(ms, Encoding.UTF8, leaveOpen: true);
        w.Write(files.Length);
        foreach (var f in files)
        {
            var bytes = Encoding.UTF8.GetBytes(f);
            w.Write(bytes.Length);
            w.Write(bytes);
        }
        w.Flush();
        return ms.ToArray();
    }

    private static string[] decode(byte[] data)
    {
        try
        {
            using var ms = new MemoryStream(data);
            using var r = new BinaryReader(ms, Encoding.UTF8);
            var count = r.ReadInt32();
            if (count < 0 || count > 1000)
            {
                return Array.Empty<string>();
            }

            var files = new string[count];
            for (var i = 0; i < count; i++)
            {
                var len = r.ReadInt32();
                if (len < 0 || len > 32_768)
                {
                    return Array.Empty<string>();
                }
                files[i] = Encoding.UTF8.GetString(r.ReadBytes(len));
            }

            return files;
        }
        catch (Exception)
        {
            return Array.Empty<string>();
        }
    }

    public void Dispose()
    {
        _running = false;

        // Wake the blocked WaitForConnection so the thread can observe _running and exit.
        try
        {
            using var kick = new NamedPipeClientStream(".", PipeName, PipeDirection.Out);
            kick.Connect(100);
        }
        catch (Exception)
        {
            // No listener / already gone.
        }

        _listener?.Join(500);

        if (_owned)
        {
            try
            {
                _mutex?.ReleaseMutex();
            }
            catch (Exception)
            {
                // Not owned on this thread, or already released.
            }
            _owned = false;
        }

        _mutex?.Dispose();
        _mutex = null;
    }
}

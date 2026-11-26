namespace AetherPlayer.Host.Engine;

/// <summary>
/// Dedicated thread that owns the single legal <c>mpv_wait_event</c> loop for one engine.
///
/// Rules enforced here:
///   * exactly one thread calls into the pump -- libmpv forbids concurrent waits on one
///     handle, so the loop is started once and never duplicated;
///   * the UI thread never blocks on this thread: status is published through a
///     SynchronizationContext and failures are surfaced as state, not exceptions;
///   * shutdown is requested first, then the thread is joined with a timeout, so the mpv
///     handle is never destroyed while the pump is still inside it.
/// </summary>
internal sealed class EventPump : IDisposable
{
    private readonly MpvEngine _engine;
    private readonly SynchronizationContext _uiContext;
    private readonly CancellationTokenSource _cts = new();
    private Thread? _thread;
    private volatile bool _stopped;

    internal EventPump(MpvEngine engine, SynchronizationContext uiContext)
    {
        _engine = engine;
        _uiContext = uiContext;
    }

    internal bool IsRunning => _thread is { IsAlive: true } && !_stopped;

    internal void Start()
    {
        if (_thread is not null) return;

        _thread = new Thread(Loop)
        {
            IsBackground = true,
            Name = "Aether.MpvEventPump",
        };
        _thread.Start();
    }

    private void Loop()
    {
        // Status is published on the UI thread; the pump itself never touches controls.
        void PublishToUi()
        {
            var snapshot = _engine.Snapshot();
            _uiContext.Post(_ => _engine.RaiseStatus(snapshot), null);
        }

        try
        {
            while (!_cts.IsCancellationRequested)
            {
                var alive = _engine.PumpOnce(50, out var changed);
                if (!alive) break;
                if (changed) PublishToUi();
            }
        }
        catch (Exception ex)
        {
            _engine.LogPumpFailure(ex);
            PublishToUi();
        }
    }

    /// <summary>
    /// Stops the loop and waits for the thread to leave native code.
    /// Returns true when the thread exited within the timeout.
    /// </summary>
    internal bool StopAndJoin(int timeoutMs = 3000)
    {
        _cts.Cancel();
        _stopped = true;
        var thread = _thread;
        if (thread is null) return true;
        return thread.Join(timeoutMs);
    }

    public void Dispose()
    {
        StopAndJoin();
        _cts.Dispose();
    }
}

using System.Runtime.InteropServices;

namespace AetherPlayer.Host.Engine;

/// <summary>
/// Owns the native video child window that libmpv renders into via the <c>wid</c> option.
///
/// The window is a plain child of the host form. It is kept BELOW the WebView2 sibling so
/// the P0 control bar (which lives in the page) stays visible; the page itself is made
/// transparent so the video shows through.
/// </summary>
internal sealed class VideoHost : IDisposable
{
    private const uint WS_CHILD = 0x40000000;
    private const uint WS_VISIBLE = 0x10000000;
    private const uint WS_CLIPCHILDREN = 0x02000000;
    private const uint WS_CLIPSIBLINGS = 0x04000000;
    private const uint WS_EX_NOACTIVATE = 0x08000000;
    private const uint SWP_NOZORDER = 0x0004;
    private const uint SWP_NOSIZE = 0x0001;
    private const uint SWP_NOMOVE = 0x0002;
    private const uint SWP_NOACTIVATE = 0x0010;

    private IntPtr _hwnd;
    private IntPtr _parent;
    private bool _disposed;

    public IntPtr Handle => _hwnd;

    /// <summary>True once the window exists and has not been destroyed.</summary>
    public bool IsAlive => _hwnd != IntPtr.Zero && NativeMethods.IsWindow(_hwnd);

    /// <summary>Creates the child window as a sibling of the WebView2 control.</summary>
    public void Create(IntPtr parent, int width, int height)
    {
        ObjectDisposedException.ThrowIf(_disposed, this);
        if (_hwnd != IntPtr.Zero) return;

        _parent = parent;
        // Empty caption on purpose: a STATIC control with text paints it, and that text
        // would show through the transparent page over the title bar area.
        _hwnd = NativeMethods.CreateWindowEx(
            WS_EX_NOACTIVATE, "STATIC", string.Empty,
            WS_CHILD | WS_VISIBLE | WS_CLIPCHILDREN | WS_CLIPSIBLINGS,
            0, 0, Math.Max(1, width), Math.Max(1, height),
            parent, IntPtr.Zero, NativeMethods.GetModuleHandle(null), IntPtr.Zero);

        if (_hwnd == IntPtr.Zero)
        {
            throw new InvalidOperationException(
                $"CreateWindowEx failed, Win32 error {Marshal.GetLastWin32Error()}.");
        }

        // Push the video surface to the bottom of the sibling stack so the WebView2 layer
        // (which carries the P0 UI) draws on top of it.
        NativeMethods.SetWindowPos(_hwnd, NativeMethods.HWND_BOTTOM, 0, 0, 0, 0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
    }

    /// <summary>Resizes the surface to fill the parent's client area.</summary>
    public void Resize(int width, int height)
    {
        if (!IsAlive) return;
        NativeMethods.SetWindowPos(_hwnd, IntPtr.Zero, 0, 0,
            Math.Max(1, width), Math.Max(1, height),
            SWP_NOZORDER | SWP_NOACTIVATE);
    }

    /// <summary>Re-asserts bottom Z-order without moving or resizing.</summary>
    public void SendToBack()
    {
        if (!IsAlive) return;
        NativeMethods.SetWindowPos(_hwnd, NativeMethods.HWND_BOTTOM, 0, 0, 0, 0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
    }

    public void Dispose()
    {
        if (_disposed) return;
        _disposed = true;
        if (_hwnd != IntPtr.Zero && NativeMethods.IsWindow(_hwnd))
        {
            NativeMethods.DestroyWindow(_hwnd);
        }
        _hwnd = IntPtr.Zero;
        _parent = IntPtr.Zero;
    }

    private static class NativeMethods
    {
        internal static readonly IntPtr HWND_BOTTOM = (IntPtr)1;
        private const uint SWP_NOSIZE = 0x0001;
        private const uint SWP_NOMOVE = 0x0002;

        [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
        internal static extern IntPtr CreateWindowEx(uint exStyle, string className, string windowName,
            uint style, int x, int y, int width, int height, IntPtr parent, IntPtr menu,
            IntPtr instance, IntPtr param);

        [DllImport("user32.dll", SetLastError = true)]
        internal static extern bool DestroyWindow(IntPtr hwnd);

        [DllImport("user32.dll")]
        internal static extern bool IsWindow(IntPtr hwnd);

        [DllImport("user32.dll", SetLastError = true)]
        internal static extern bool SetWindowPos(IntPtr hwnd, IntPtr insertAfter,
            int x, int y, int cx, int cy, uint flags);

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
        internal static extern IntPtr GetModuleHandle(string? moduleName);
    }
}

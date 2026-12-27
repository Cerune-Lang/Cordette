using System;
using System.Runtime.InteropServices;
using System.Windows.Forms;

internal static class WindowDisplay {
    private const int SW_RESTORE = 9;

    [DllImport("user32.dll")]
    private static extern bool ShowWindow(IntPtr window, int command);

    internal static void Restore(Form window) {
        window.ShowInTaskbar = true;
        window.Opacity = 1;
        // Setting WindowState on a hidden form can replace its restore bounds with
        // the minimized icon's rectangle. Let Windows recall the previous placement,
        // including maximization, then synchronize WinForms visibility.
        if (window.WindowState == FormWindowState.Minimized) ShowWindow(window.Handle, SW_RESTORE);
        if (!window.Visible) window.Show();
        window.Activate();
    }
}

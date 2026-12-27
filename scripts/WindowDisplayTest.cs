using System;
using System.ComponentModel;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

internal static class WindowDisplayTest {
    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern IntPtr CreateDesktop(string name, IntPtr device, IntPtr mode,
        uint flags, uint access, IntPtr security);
    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool SetThreadDesktop(IntPtr desktop);
    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool CloseDesktop(IntPtr desktop);
    [DllImport("user32.dll")]
    private static extern IntPtr SendMessage(IntPtr window, int message, IntPtr command, IntPtr data);

    internal static void Check(Action<Form> restore) {
        // Keep every test window on a private desktop, including WinForms message windows.
        const uint access = 0x01 | 0x02 | 0x40 | 0x80; // read, create windows, enumerate, write
        IntPtr desktop = CreateDesktop("CordetteTest" + Guid.NewGuid().ToString("N"),
            IntPtr.Zero, IntPtr.Zero, 0, access, IntPtr.Zero);
        if (desktop == IntPtr.Zero) throw new Win32Exception();
        try {
            Exception failure = null;
            var thread = new Thread(() => {
                try {
                    if (!SetThreadDesktop(desktop)) throw new Win32Exception();
                    CheckVisibility(restore);
                } catch (Exception error) { failure = error; }
            });
            thread.IsBackground = true;
            thread.Start();
            if (!thread.Join(15000)) throw new TimeoutException("Window display test timed out");
            if (failure != null) throw new Exception("Window display test failed", failure);
        } finally {
            CloseDesktop(desktop);
        }
    }

    private static void CheckVisibility(Action<Form> restore) {
        Application.EnableVisualStyles();
        using (var window = new Form { StartPosition = FormStartPosition.CenterScreen,
                                       ShowInTaskbar = false, Opacity = 0 }) {
            bool tray = true;
            window.Resize += delegate {
                if (tray && window.WindowState == FormWindowState.Minimized) window.Hide();
            };
            window.Show();
            window.Hide(); // Startup with the tray enabled.
            restore(window);
            if (!window.Visible || !window.ShowInTaskbar || window.Opacity != 1)
                throw new Exception("Hidden startup failed");

            window.Bounds = new Rectangle(43, 37, 640, 420);
            Rectangle normal = window.Bounds;
            foreach (bool useTray in new[] { true, false }) {
                tray = useTray;
                foreach (var state in new[] { FormWindowState.Normal, FormWindowState.Maximized }) {
                    window.WindowState = state;
                    Rectangle before = window.Bounds;
                    for (int i = 0; i < 2; ++i) {
                        if (i == 0) {
                            const int WM_SYSCOMMAND = 0x0112, SC_MINIMIZE = 0xf020;
                            SendMessage(window.Handle, WM_SYSCOMMAND, (IntPtr)SC_MINIMIZE, IntPtr.Zero);
                        } else {
                            window.WindowState = FormWindowState.Minimized;
                        }
                        Application.DoEvents();
                        if (window.Visible == tray || window.WindowState != FormWindowState.Minimized)
                            throw new Exception("Unexpected visibility on minimize");
                        restore(window);
                        Application.DoEvents();
                        if (!window.Visible || window.WindowState != state || window.Bounds != before)
                            throw new Exception("Failed to restore " + state + " with tray=" + tray);
                    }
                    if (useTray) {
                        window.Hide(); // Close to tray without minimizing.
                        restore(window);
                        if (!window.Visible || window.WindowState != state || window.Bounds != before)
                            throw new Exception("Lost placement after hiding " + state);
                    }
                    window.WindowState = FormWindowState.Normal;
                    if (window.Bounds != normal) throw new Exception("Lost normal position or size");
                }
            }
        }
    }
}

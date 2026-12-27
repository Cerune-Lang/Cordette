using System;
using System.IO;

// Exchange real windowsHost requests over stdin/stdout. The Run entry exists in memory only.
internal static class DesktopSettingsTest {
    private static void Require(bool ok, string reason) {
        if (!ok) throw new Exception(reason);
    }

    private static void Reject<T>(Action operation, string reason) where T : Exception {
        try { operation(); } catch (T) { return; }
        throw new Exception(reason);
    }

    private static void Main() {
        WindowDisplayTest.Check(WindowDisplay.Restore);
#if CORDETTE_RC
        Require(DesktopSettings.Title == "Cordette RC" && DesktopSettings.Prefix == "CORDETTE_RC_", "RC build");
#else
        Require(DesktopSettings.Title == "Cordette" && DesktopSettings.Prefix == "CORDETTE_", "Stable build");
#endif
        const string local = @"C:\Synthetic User\Local";
        string exe = Path.Combine(local, "Programs", DesktopSettings.Title, "Cordette.exe");
        string entry = null, line;
        int writes = 0;
        Func<string> read = () => entry;
        Action<string> write = value => { ++writes; entry = value; };
        bool first = true;
        while ((line = Console.ReadLine()) != null) {
            var request = new DesktopSettings(line, first);
            if (first) {
                Require(request.Tray && request.Hidden && !request.CloseToTray && request.Notifications,
                        "Startup flags out of order");
                first = false;
            }
            int before = writes;
            bool enabled = request.ConfigureLogin(local, exe, read, write);
            if (!request.AutoStart.HasValue) Require(before == writes, "Read-only request wrote a command");
            if (enabled) Require(entry == "\"" + exe + "\" --login", "Wrong startup command");
            string reply = request.Query ? (enabled ? "ON" : "OFF") : "OK";
            Console.WriteLine("PREFS " + line.Split(' ')[1] + " " + reply);
        }
        Require(writes == 2 && entry == null, "Expected one registration and one removal");

        var enable = new DesktopSettings("PREFS 1 1 0 0 0 0", false);
        Reject<InvalidOperationException>(() => enable.ConfigureLogin(local, @"C:\Other\Cordette.exe", read, write),
            "Accepted a copied executable");
        Reject<IOException>(() => enable.ConfigureLogin(local, exe, read, value => {}), "Ignored a failed write");
        entry = "\"" + exe + "\" --another-command";
        foreach (string flag in new[] { "?", "1", "0" }) {
            var request = new DesktopSettings("PREFS 1 " + flag + " 0 0 0 0", false);
            Reject<InvalidOperationException>(() => request.ConfigureLogin(local, exe, read, write),
                "Accepted a foreign startup entry");
        }
        Require(writes == 2, "Changed a foreign entry");
        foreach (string flag in new[] { "1", "0" })
            Reject<InvalidDataException>(() => new DesktopSettings("PREFS 1 " + flag + " 0 0 0 0", true),
                "Startup allowed a login change");
        foreach (string flags in new[] { "- 0 1 0 0", "- 0 0 1 0", "? 1 0 0 0", "1 0 0 0 0 extra" })
            Reject<InvalidDataException>(() => new DesktopSettings("PREFS 2 " + flags, false), "Accepted " + flags);
    }
}

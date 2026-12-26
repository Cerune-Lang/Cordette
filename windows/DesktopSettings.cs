using System;
using System.IO;
using System.Text.RegularExpressions;
using Microsoft.Win32;

// Only the installed worker can send these fixed flags through its inherited pipe.
internal sealed class DesktopSettings {
#if CORDETTE_RC && !CORDETTE_STABLE
    internal const string Title = "Cordette RC";
    internal const string Prefix = "CORDETTE_RC_";
#elif CORDETTE_STABLE && !CORDETTE_RC
    internal const string Title = "Cordette";
    internal const string Prefix = "CORDETTE_";
#else
#error Build the window for exactly one packaged edition.
#endif
    internal readonly bool Query, Tray, Hidden, CloseToTray, Notifications;
    internal readonly bool? AutoStart;

    internal DesktopSettings(string line, bool initial) {
        if (!Regex.IsMatch(line, @"\APREFS [1-9][0-9]* [01?-] [01] [01] [01] [01]\z"))
            throw new InvalidDataException();
        var fields = line.Split(' ');
        if (initial && fields[2] != "-") throw new InvalidDataException();
        Query = fields[2] == "?";
        if (!Query && fields[2] != "-") AutoStart = fields[2] == "1";
        Tray = fields[3] == "1";
        Hidden = fields[4] == "1";
        CloseToTray = fields[5] == "1";
        Notifications = fields[6] == "1";
        if ((!Tray && (Hidden || CloseToTray)) || (Query && (Tray || Notifications)))
            throw new InvalidDataException();
    }

    private const string Run = @"Software\Microsoft\Windows\CurrentVersion\Run";

    private static string ReadEntry(RegistryKey key) {
        if (key == null || !Array.Exists(key.GetValueNames(),
                name => string.Equals(name, Title, StringComparison.OrdinalIgnoreCase))) return null;
        // Treat other registry types as occupied, even if they expand to the same text.
        if (key.GetValueKind(Title) != RegistryValueKind.String) return "";
        return key.GetValue(Title, "", RegistryValueOptions.DoNotExpandEnvironmentNames) as string ?? "";
    }

    internal bool LoginRegistration(string executable) {
        string local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        using (var key = AutoStart == true ? Registry.CurrentUser.CreateSubKey(Run)
            : Registry.CurrentUser.OpenSubKey(Run, AutoStart.HasValue)) {
            return ConfigureLogin(local, executable, () => ReadEntry(key), value => {
                if (value == null) key.DeleteValue(Title);
                else key.SetValue(Title, value, RegistryValueKind.String);
            });
        }
    }

    // Match the fixed per-user MSI path, including the edition. Never adopt another command.
    internal bool ConfigureLogin(string local, string executable, Func<string> read, Action<string> write) {
        string installed = Path.Combine(local, "Programs", Title, "Cordette.exe");
        string command = "\"" + installed + "\" --login";
        string current = read();
        bool owned = string.Equals(current, command, StringComparison.OrdinalIgnoreCase);
        if (!owned && current != null) throw new InvalidOperationException();
        if (!AutoStart.HasValue || owned == AutoStart.Value) return owned;
        if (!Path.IsPathRooted(local) || !string.Equals(executable, installed, StringComparison.OrdinalIgnoreCase))
            throw new InvalidOperationException();
        if (AutoStart.Value && command.Length > 260) throw new InvalidOperationException();
        string updated = AutoStart.Value ? command : null;
        write(updated);
        if (read() != updated) throw new IOException();
        return AutoStart.Value;
    }
}

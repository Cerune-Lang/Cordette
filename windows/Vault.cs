// One request per process. Only the parent and the native dialog see a secret.
using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;
using System.Windows.Forms;

internal static class Vault {
#if CORDETTE_RC && !CORDETTE_STABLE
    private const string Edition = "rc";
    private const string Title = "Cordette RC";
#elif CORDETTE_STABLE && !CORDETTE_RC
    private const string Edition = "stable";
    private const string Title = "Cordette";
#else
#error Build the vault for exactly one packaged edition.
#endif
    private const uint Generic = 1, LocalMachine = 2, Pipe = 3;
    private const int NotFound = 1168, MaxBytes = 5 * 512;
    private static readonly Encoding Utf8 = new UTF8Encoding(false, true);
    private static readonly JavaScriptSerializer Json = new JavaScriptSerializer {
        MaxJsonLength = 16384, RecursionLimit = 4
    };
    private const string Unavailable = "{\"ok\":false,\"error\":\"vault-unavailable\"}";

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct Credential {
        public uint Flags, Type;
        public string TargetName, Comment;
        public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;
        public uint CredentialBlobSize;
        public IntPtr CredentialBlob;
        public uint Persist, AttributeCount;
        public IntPtr Attributes;
        public string TargetAlias, UserName;
    }

    [DllImport("advapi32.dll", CharSet = CharSet.Unicode, ExactSpelling = true, SetLastError = true)]
    private static extern bool CredReadW(string target, uint type, uint flags, out IntPtr result);
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode, ExactSpelling = true, SetLastError = true)]
    private static extern bool CredWriteW([In] ref Credential credential, uint flags);
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode, ExactSpelling = true, SetLastError = true)]
    private static extern bool CredDeleteW(string target, uint type, uint flags);
    [DllImport("advapi32.dll")]
    private static extern void CredFree(IntPtr buffer);
    [DllImport("kernel32.dll")]
    private static extern IntPtr GetStdHandle(int handle);
    [DllImport("kernel32.dll")]
    private static extern uint GetFileType(IntPtr handle);
    [DllImport("user32.dll")]
    private static extern bool ShowWindow(IntPtr window, int command);

    private static string Read(string target) {
        IntPtr result;
        if (!CredReadW(target, Generic, 0, out result)) {
            if (Marshal.GetLastWin32Error() == NotFound) return null;
            throw new IOException();
        }
        try {
            var entry = (Credential)Marshal.PtrToStructure(result, typeof(Credential));
            if (entry.CredentialBlobSize > MaxBytes) throw new InvalidDataException();
            if (entry.CredentialBlobSize == 0) return "";
            var bytes = new byte[entry.CredentialBlobSize];
            try {
                Marshal.Copy(entry.CredentialBlob, bytes, 0, bytes.Length);
                return Utf8.GetString(bytes);
            } finally {
                Array.Clear(bytes, 0, bytes.Length);
                Marshal.Copy(bytes, 0, entry.CredentialBlob, bytes.Length);
            }
        } finally { CredFree(result); }
    }

    private static void Write(string target, string value) {
        if (Utf8.GetByteCount(value) > MaxBytes) throw new InvalidDataException();
        byte[] bytes = Utf8.GetBytes(value);
        var pinned = GCHandle.Alloc(bytes, GCHandleType.Pinned);
        try {
            var entry = new Credential {
                Type = Generic, Persist = LocalMachine, TargetName = target, UserName = Title,
                CredentialBlob = pinned.AddrOfPinnedObject(), CredentialBlobSize = (uint)bytes.Length
            };
            if (!CredWriteW(ref entry, 0)) throw new IOException();
        } finally {
            Array.Clear(bytes, 0, bytes.Length);
            pinned.Free();
        }
    }

    private static string Prompt(string slot) {
        string label;
        switch (slot) {
            case "storage": label = "以前の保存用の鍵（16進数64桁）"; break;
            case "passphrase": label = "バックアップのパスワード（12文字以上）"; break;
            case "confirm": label = "パスワードをもう一度入力"; break;
            case "new-token": label = "登録する Bot のトークン"; break;
            default: label = "Bot「" + slot.Substring(6) + "」のトークン"; break;
        }
        Application.SetUnhandledExceptionMode(UnhandledExceptionMode.ThrowException);
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        using (var form = new Form {
            Text = Title, FormBorderStyle = FormBorderStyle.FixedDialog,
            StartPosition = FormStartPosition.CenterScreen, MaximizeBox = false, MinimizeBox = false,
            AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink
        }) {
            var fields = new TableLayoutPanel {
                AutoSize = true, ColumnCount = 1, Padding = new Padding(16), Dock = DockStyle.Fill
            };
            var input = new TextBox { UseSystemPasswordChar = true, Width = 410 };
            var actions = new FlowLayoutPanel { AutoSize = true, Anchor = AnchorStyles.Right };
            var accept = new Button { Text = "次へ", DialogResult = DialogResult.OK, AutoSize = true };
            var cancel = new Button { Text = "キャンセル", DialogResult = DialogResult.Cancel, AutoSize = true };
            actions.Controls.Add(accept);
            actions.Controls.Add(cancel);
            fields.Controls.Add(new Label { Text = label, AutoSize = true, UseMnemonic = false });
            fields.Controls.Add(input);
            fields.Controls.Add(actions);
            form.Controls.Add(fields);
            form.AcceptButton = accept;
            form.CancelButton = cancel;
            form.ActiveControl = input;
            // A launcher can set SW_HIDE for the first ShowWindow call. Schedule an
            // explicit show after startup for this user-requested dialog only.
            form.Load += delegate {
                form.BeginInvoke(new Action(delegate {
                    if (!form.IsDisposed && form.DialogResult == DialogResult.None) {
                        ShowWindow(form.Handle, 1); // SW_SHOWNORMAL
                        input.Focus();
                    }
                }));
            };
            try { return form.ShowDialog() == DialogResult.OK ? input.Text : null; }
            finally { input.Clear(); }
        }
    }

    private static string Execute(string line) {
        var request = Json.DeserializeObject(line) as Dictionary<string, object>;
        if (request == null || (request["edition"] as string) != Edition) return Unavailable;
        string op = request["op"] as string;
        string slot = request["slot"] as string;
        if (slot == null || request.Count != (op == "put" ? 4 : 3)) return Unavailable;
        bool stored = slot == "storage" || Regex.IsMatch(slot, @"\Atoken-[A-Z][A-Z0-9_]{0,30}\z");
        if (op == "prompt") {
            if (!stored && slot != "new-token" && slot != "passphrase" && slot != "confirm")
                return Unavailable;
            string value = Prompt(slot);
            if (value == null) return "{\"ok\":false,\"error\":\"cancelled\"}";
            return Json.Serialize(new { ok = true, value = value });
        }
        if (!stored) return Unavailable;
        string target = "Cerune-Lang/Cordette/" + Edition + "/" + slot;
        switch (op) {
            case "get": return Json.Serialize(new { ok = true, value = Read(target) });
            case "put":
                string value = request["value"] as string;
                if (value == null) return Unavailable;
                Write(target, value);
                break;
            case "delete":
                if (!CredDeleteW(target, Generic, 0) && Marshal.GetLastWin32Error() != NotFound)
                    return Unavailable;
                break;
            default: return Unavailable;
        }
        return "{\"ok\":true}";
    }

    private static string Request() {
        var bytes = new byte[Json.MaxJsonLength];
        try {
            using (var input = Console.OpenStandardInput()) {
                for (int i = 0; i < bytes.Length; ++i) {
                    int b = input.ReadByte();
                    if (b == '\n') return Execute(Utf8.GetString(bytes, 0, i));
                    if (b < 0) break;
                    bytes[i] = (byte)b;
                }
            }
            return Unavailable;
        } finally { Array.Clear(bytes, 0, bytes.Length); }
    }

    [STAThread]
    private static int Main(string[] args) {
        if (args.Length != 0 || GetFileType(GetStdHandle(-10)) != Pipe ||
                GetFileType(GetStdHandle(-11)) != Pipe) return 2;
        string reply;
        try { reply = Request(); }
        catch { reply = Unavailable; }
        try {
            using (var output = new StreamWriter(Console.OpenStandardOutput(), Utf8)) {
                output.WriteLine(reply);
            }
            return 0;
        } catch { return 1; }
    }
}

// Windows host for Cordette's local interface. Only the Node worker handles Discord.
using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly: System.Reflection.AssemblyTitle("Cordette")]
[assembly: System.Reflection.AssemblyProduct("Cordette")]
[assembly: System.Reflection.AssemblyCompany("Cerune-Lang")]

internal sealed class Cordette : Form {
    private readonly WebView2 view = new WebView2();
    private readonly ToolStrip bar = new ToolStrip();
    private readonly ToolStripLabel message = new ToolStripLabel();
    private readonly Dictionary<string,string> settings = new Dictionary<string,string>();
    private readonly string root = AppDomain.CurrentDomain.BaseDirectory;
    private readonly bool test;
    private Process server;
    private string origin;
    private string mode = "idle";
    private bool closing;
    private bool busy;

    [STAThread]
    static int Main(string[] args) {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        bool test = args.Length == 1 && args[0] == "--self-test";
        if (args.Length != 0 && !test) return 2;
        Environment.ExitCode = 1;
        try { Application.Run(new Cordette(test)); }
        catch { return 1; }
        return Environment.ExitCode;
    }

    private Cordette(bool selfTest) {
        test = selfTest;
        // Keep bot tokens out of the embedded browser and demo subprocess.
        foreach (DictionaryEntry item in Environment.GetEnvironmentVariables()) {
            string name = (string)item.Key;
            if (name.StartsWith("CORDETTE_", StringComparison.OrdinalIgnoreCase)) {
                if (!test && name.StartsWith("CORDETTE_RC_", StringComparison.OrdinalIgnoreCase))
                    settings[name] = (string)item.Value;
                Environment.SetEnvironmentVariable(name, null);
            }
        }
        Text = "Cordette RC";
        Icon = System.Drawing.Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        StartPosition = FormStartPosition.CenterScreen;
        ClientSize = new Size(1180,760);
        MinimumSize = new Size(760,540);
        BackColor = Color.FromArgb(248,248,255);
        if (test) { Opacity = 0; ShowInTaskbar = false; }

        bar.GripStyle = ToolStripGripStyle.Hidden;
        bar.RenderMode = ToolStripRenderMode.System;
        bar.BackColor = Color.White;
        bar.Padding = new Padding(12,6,8,6);
        bar.Font = new Font("Yu Gothic UI",10);
        AddAction("デモ", () => Open(false));
        AddAction("接続を確認", () => Utility(true));
        AddAction("Bot を管理", () => Open(true));
        AddAction("バックアップ", () => Utility(false));
        message.Margin = new Padding(12,2,4,2);
        message.ForeColor = Color.FromArgb(74,69,135);
        bar.Items.Add(message);
        view.Dock = DockStyle.Fill;
        Controls.Add(view);
        Controls.Add(bar);
        FormClosing += Quit;
        Shown += async delegate { await Start(); };
    }

    private void AddAction(string label, Func<Task> action) {
        var button = new ToolStripButton(label);
        button.Padding = new Padding(7,3,7,3);
        button.Click += async delegate {
            if (busy || closing) return;
            busy = true;
            bar.Enabled = false;
            try { await action(); }
            catch { message.Text = "操作できませんでした。設定と起動中のアプリを確認してください。"; }
            finally { if (!closing) bar.Enabled = true; busy = false; }
        };
        bar.Items.Add(button);
    }

    private async Task Start() {
        bar.Enabled = false;
        message.Text = "起動しています…";
        try {
            view.CreationProperties = new CoreWebView2CreationProperties {
                UserDataFolder = Path.Combine(Environment.GetFolderPath(
                    Environment.SpecialFolder.LocalApplicationData), "Cordette RC", "WebView2"),
                IsInPrivateModeEnabled = true
            };
            if (test) Environment.ExitCode = 10;
            await view.EnsureCoreWebView2Async();
            if (test) Environment.ExitCode = 11;
            var core = view.CoreWebView2;
            core.Settings.AreDefaultContextMenusEnabled = false;
            core.Settings.AreDevToolsEnabled = false;
            core.Settings.AreHostObjectsAllowed = false;
            core.Settings.IsWebMessageEnabled = false;
            core.Settings.IsPasswordAutosaveEnabled = false;
            core.Settings.IsGeneralAutofillEnabled = false;
            core.NewWindowRequested += (s,e) => e.Handled = true;
            core.PermissionRequested += (s,e) => e.State = CoreWebView2PermissionState.Deny;
            core.NavigationStarting += (s,e) => {
                e.Cancel = origin == null ? e.Uri != "about:blank" :
                    !e.Uri.StartsWith(origin, StringComparison.Ordinal);
            };
            core.DownloadStarting += (s,e) => e.Cancel = true;
            if (closing) return;
            await Open(false);
            if (test) {
                Environment.ExitCode = 19;
                if (await Decide(true) != "reject") throw new InvalidDataException();
                Environment.ExitCode = 20;
                await WaitForButton("停止する");
                await core.ExecuteScriptAsync("document.getElementById('toggle').click()");
                Environment.ExitCode = 21;
                await WaitForButton("起動する");
                await Open(false);
                Environment.ExitCode = 22;
                await WaitForButton("停止する");
                Environment.ExitCode = 0;
                Close();
            } else bar.Enabled = true;
        } catch {
            if (test) { Close(); return; }
            if (!closing) message.Text = "起動できません。WebView2 ランタイムとインストール先を確認してください。";
        }
    }

    private async Task WaitForButton(string label) {
        for (int i=0; i<100; ++i) {
            string script = "(()=>{const b=document.getElementById('toggle');" +
                "return !!b && !b.disabled && b.textContent.includes('" + label + "') && " +
                "document.getElementById('mode').textContent.includes('デモ')})()";
            if (view.CoreWebView2.Source.StartsWith(origin, StringComparison.Ordinal) &&
                    await view.CoreWebView2.ExecuteScriptAsync(script) == "true") return;
            await Task.Delay(200);
        }
        throw new TimeoutException();
    }

    private ProcessStartInfo Child(string executable, string args) {
        var info = new ProcessStartInfo(Path.Combine(root,"runtime",executable),args) {
            WorkingDirectory = root, UseShellExecute = false, CreateNoWindow = true,
            RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true,
            StandardOutputEncoding = Encoding.UTF8
        };
        info.EnvironmentVariables.Clear();
        foreach (var name in new[] {"SystemRoot","WINDIR","TEMP","TMP"}) {
            string value = Environment.GetEnvironmentVariable(name);
            if (value != null) info.EnvironmentVariables[name] = value;
        }
        return info;
    }

    private Process Worker(string args, bool live) {
        var info = Child("node.exe", args);
        foreach (var name in new[] {"USERPROFILE","LOCALAPPDATA"}) {
            string value = Environment.GetEnvironmentVariable(name);
            if (value != null) info.EnvironmentVariables[name] = value;
        }
        if (live) foreach (var item in settings) {
            if (args == "check-bot.mjs" && item.Key != "CORDETTE_RC_TOKEN_MINT" &&
                !item.Key.StartsWith("CORDETTE_RC_CHECK_",StringComparison.Ordinal)) continue;
            info.EnvironmentVariables[item.Key] = item.Value;
        }
        Process p = Process.Start(info);
        p.BeginErrorReadLine();
        return p;
    }

    private async Task Navigate(string address) {
        var core = view.CoreWebView2;
        var loaded = new TaskCompletionSource<bool>();
        EventHandler<CoreWebView2NavigationCompletedEventArgs> finish =
            (s,e) => loaded.TrySetResult(e.IsSuccess);
        core.NavigationCompleted += finish;
        try {
            core.Navigate(address);
            if (await Task.WhenAny(loaded.Task,Task.Delay(20000)) != loaded.Task ||
                !await loaded.Task) throw new InvalidOperationException();
        } finally {
            core.NavigationCompleted -= finish;
        }
    }

    private async Task<string> Decide(bool live) {
        string key;
        bool ready = settings.TryGetValue("CORDETTE_RC_STORAGE_KEY",out key) &&
                     Regex.IsMatch(key,@"\A[0-9a-fA-F]{64}\z");
        string profile = test ? "test" : ready ? "ready" : "setup";
        string current = server == null || server.HasExited ? "idle" : mode;
        string args = "project run desktop --manifest Cerune.toml --allow-read . --route vm -- " +
                      current + (live ? " live " : " demo ") + profile;
        // No home, tokens, storage key or session URL go to the decision program.
        using (var p = Process.Start(Child("cerune.exe", args))) {
            p.StandardInput.Close();
            var output = p.StandardOutput.ReadToEndAsync();
            var errors = p.StandardError.ReadToEndAsync();
            if (!await Task.Run(() => p.WaitForExit(15000))) {
                p.Kill();
                throw new TimeoutException();
            }
            if (p.ExitCode != 0 || (await errors).Length != 0) throw new InvalidDataException();
            string reply = await output;
            return reply.EndsWith("\r\n", StringComparison.Ordinal) ? reply.Substring(0,reply.Length-2)
                : reply.EndsWith("\n", StringComparison.Ordinal) ? reply.Substring(0,reply.Length-1) : "";
        }
    }

    private async Task Open(bool live) {
        string decision = await Decide(live);
        if (closing || decision == "keep") return;
        if (decision == "setup") {
            message.Text = "64桁の16進数で保存用鍵を設定した端末から Cordette.exe を起動してください。";
            return;
        }
        if ((decision == "confirm-demo" && !live) || (decision == "confirm-live" && live && !test)) {
            if (MessageBox.Show(this, live
                ? "実際の Bot の管理に切り替えますか？"
                : "現在の処理を終了して新しいデモを開きますか？",
                Text, MessageBoxButtons.OKCancel) != DialogResult.OK) return;
        } else if (decision != "open-demo" || live) {
            throw new InvalidDataException();
        }
        view.Visible = false;
        message.Text = "切り替えています…";
        // Discard the previous document and its polling timer before reusing a port.
        bool hadPage = origin != null;
        origin = null;
        await StopServer();
        if (hadPage && !closing) await Navigate("about:blank");
        if (closing) return;
        if (test) Environment.ExitCode = 12;
        var child = Worker("server.mjs --desktop", live);
        server = child;
        try {
            byte[] command = Encoding.ASCII.GetBytes(live ? "LIVE\n" : "DEMO\n");
            child.StandardInput.BaseStream.Write(command,0,command.Length);
            child.StandardInput.BaseStream.Flush();
            var result = child.StandardOutput.ReadLineAsync();
            if (await Task.WhenAny(result,Task.Delay(45000)) != result) throw new TimeoutException();
            string address = await result;
            if (closing) return;
            if (address == null || !Regex.IsMatch(address,@"\Ahttp://127\.0\.0\.1:[0-9]{1,5}/#[a-zA-Z0-9_-]{43}\z"))
                throw new InvalidDataException();
            var uri = new Uri(address);
            origin = uri.GetLeftPart(UriPartial.Authority) + "/";
            if (test) Environment.ExitCode = 13;
            await Navigate(address);
            if (closing) return;
            this.mode = live ? "live" : "demo";
            view.Visible = true;
            message.Text = live ? "テスト用 Bot · 送信前に内容を確認" : "デモ · 架空のデータ";
            return;
        } catch {
            message.Text = "起動できません。保存用鍵と起動中のアプリを確認してください。";
        }
        await StopServer();
        if (test) throw new InvalidOperationException();
    }

    private async Task Utility(bool check) {
        message.Text = check ? "接続を確認しています…" : "予約を保存しています…";
        using (Process p = Worker(check ? "check-bot.mjs" : "backup.mjs",check)) {
            p.StandardInput.Close();
            string line = await p.StandardOutput.ReadLineAsync();
            await Task.Run(() => p.WaitForExit());
            if (closing) return;
            if (check && line != null) message.Text = line;
            else message.Text = p.ExitCode == 0 && line != null ? line : "保存先と設定を確認してください。";
        }
    }

    private async Task StopServer() {
        if (server == null) return;
        var previous = server;
        server = null;
        mode = "idle";
        origin = null;
        try { previous.StandardInput.Close(); }
        catch (IOException) { /* The worker already closed the pipe. */ }
        await Task.Run(() => previous.WaitForExit());
        previous.Dispose();
    }

    private async void Quit(object sender, FormClosingEventArgs e) {
        if (closing) { e.Cancel = true; return; }
        e.Cancel = true;
        closing = true;
        bar.Enabled = false;
        view.Visible = false;
        message.Text = "処理の終了を待っています…";
        await StopServer();
        if (!test) Environment.ExitCode = 0;
        FormClosing -= Quit;
        BeginInvoke(new Action(Close));
    }
}

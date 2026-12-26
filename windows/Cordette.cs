// Windows host for Cordette's local interface. Only the Node worker handles Discord.
using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Security.Principal;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using Timer = System.Windows.Forms.Timer;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly: System.Reflection.AssemblyTitle("Cordette")]
[assembly: System.Reflection.AssemblyProduct("Cordette")]
[assembly: System.Reflection.AssemblyCompany("Cerune-Lang")]

internal sealed class Cordette : Form {
    private readonly WebView2 view = new WebView2();
    private readonly ToolStrip bar = new ToolStrip();
    private readonly ToolStripButton home, manage;
    private readonly ToolStripLabel message = new ToolStripLabel();
    private readonly Dictionary<string,string> settings = new Dictionary<string,string>(StringComparer.OrdinalIgnoreCase);
    private readonly string root = AppDomain.CurrentDomain.BaseDirectory;
    private readonly bool test, login;
    private bool waitingToShow = true, exitRequested;
    private DesktopSettings preferences;
    private NotifyIcon tray;
    private Timer balloon;
    private Task stopping = Task.FromResult(0);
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
        bool login = args.Length == 1 && args[0] == "--login";
        if (args.Length != 0 && !test && !login) return 2;
        Environment.ExitCode = 1;
        try {
            if (test) Application.Run(new Cordette(true, false));
            else return RunWindow(login);
        } catch { return 1; }
        return Environment.ExitCode;
    }

    private static int RunWindow(bool login) {
        string name;
        using (var user = WindowsIdentity.GetCurrent())
            name = @"Global\Cerune-Lang." + DesktopSettings.Title + "." + user.User.Value;
        using (var show = new EventWaitHandle(false, EventResetMode.AutoReset, name + ".Show"))
        using (var instance = new Mutex(false, name)) {
            try {
                if (!instance.WaitOne(0)) {
                    if (!login) show.Set();
                    return 0;
                }
            } catch (AbandonedMutexException) { /* The previous owner exited. */ }
            try {
                using (var window = new Cordette(false, login))
                using (var activation = new Timer { Interval = 300 }) {
                    activation.Tick += delegate { if (show.WaitOne(0)) window.Restore(); };
                    activation.Start();
                    Application.Run(window);
                }
            } finally { instance.ReleaseMutex(); }
        }
        return Environment.ExitCode;
    }

    private Cordette(bool selfTest, bool fromLogin) {
        test = selfTest;
        login = fromLogin;
        // Keep credentials out of the embedded browser and the home and demo session.
        foreach (DictionaryEntry item in Environment.GetEnvironmentVariables()) {
            string name = (string)item.Key;
            if (name.StartsWith("CORDETTE_", StringComparison.OrdinalIgnoreCase)) {
                string prefix = name.StartsWith("CORDETTE_RC_", StringComparison.OrdinalIgnoreCase)
                    ? "CORDETTE_RC_" : "CORDETTE_";
                if (!test && prefix == DesktopSettings.Prefix) settings[name] = (string)item.Value;
                Environment.SetEnvironmentVariable(name, null);
            }
        }
        Text = DesktopSettings.Title;
        Icon = System.Drawing.Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        StartPosition = FormStartPosition.CenterScreen;
        ClientSize = new Size(1180,760);
        MinimumSize = new Size(760,540);
        BackColor = Color.FromArgb(248,248,255);
        // Wait for the worker's start-hidden setting before displaying the window.
        Opacity = 0;
        ShowInTaskbar = false;

        bar.GripStyle = ToolStripGripStyle.Hidden;
        bar.RenderMode = ToolStripRenderMode.System;
        bar.BackColor = Color.White;
        bar.Padding = new Padding(12,6,8,6);
        bar.Font = new Font("Yu Gothic UI",10);
        home = AddAction("ホーム", () => Open(false));
        if (settings.ContainsKey(DesktopSettings.Prefix + "CHECK_GUILD")) AddAction("接続を確認", () => Utility(true));
        manage = AddAction("Bot を管理", () => Open(true));
        if (settings.ContainsKey(DesktopSettings.Prefix + "STORAGE_KEY")) {
            AddAction("Live（環境変数）", () => Open(true, true));
            AddAction("バックアップ", () => Utility(false));
        }
        message.Margin = new Padding(12,2,4,2);
        message.ForeColor = Color.FromArgb(74,69,135);
        bar.Items.Add(message);
        view.Dock = DockStyle.Fill;
        Controls.Add(view);
        Controls.Add(bar);
        Resize += delegate {
            if (!closing && !waitingToShow && CanHide && WindowState == FormWindowState.Minimized)
                Hide();
        };
        FormClosing += Quit;
        FormClosed += delegate {
            if (tray != null) {
                tray.Visible = false;
                tray.ContextMenuStrip.Dispose();
                tray.Dispose();
                balloon.Dispose();
            }
        };
        Shown += async delegate { await Start(); };
    }

    private bool CanHide {
        get { return preferences != null && preferences.Tray && tray != null && tray.Visible; }
    }

    private void Restore() {
        if (test || closing) return;
        waitingToShow = false;
        ShowInTaskbar = true;
        Opacity = 1;
        if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
        if (!Visible) Show();
        Activate();
    }

    private void PrepareIcon() {
        if (tray != null) return;
        var menu = new ContextMenuStrip();
        menu.Items.Add("開く", null, delegate { Restore(); });
        menu.Items.Add("終了", null, delegate { exitRequested = true; Close(); });
        tray = new NotifyIcon { Icon = Icon ?? SystemIcons.Application, Text = Text, ContextMenuStrip = menu };
        tray.MouseClick += (s,e) => { if (e.Button == MouseButtons.Left) Restore(); };
        tray.BalloonTipClicked += delegate { Restore(); };
        // Notifications can be enabled even when the permanent icon is off.
        balloon = new Timer { Interval = 15000 };
        balloon.Tick += delegate {
            balloon.Stop();
            if (!preferences.Tray) tray.Visible = false;
        };
    }

    private void Notice(bool attention) {
        if (attention && (waitingToShow || !Visible)) Restore();
        if (preferences == null || !preferences.Notifications) return;
        tray.Visible = true;
        if (!preferences.Tray) {
            balloon.Stop();
            balloon.Start();
        }
        try {
            tray.ShowBalloonTip(5000, Text,
                attention ? "予約の処理状況を確認してください。" : "予約したメッセージを送信しました。",
                attention ? ToolTipIcon.Warning : ToolTipIcon.Info);
        } catch (System.ComponentModel.Win32Exception) {
            message.Text = "通知を表示できません。Windows の通知設定を確認してください。";
        }
    }

    private static void Send(Process worker, string line) {
        byte[] data = Encoding.ASCII.GetBytes(line + "\n");
        worker.StandardInput.BaseStream.Write(data, 0, data.Length);
        worker.StandardInput.BaseStream.Flush();
    }

    private void ApplyPreferences(Process worker, string line, bool initial) {
        var request = Regex.Match(line, @"\APREFS [1-9][0-9]* ");
        if (test || !request.Success) throw new InvalidDataException();
        string reply;
        try {
            var next = new DesktopSettings(line, initial);
            if (next.Query) {
                reply = next.LoginRegistration(Application.ExecutablePath) ? "ON" : "OFF";
            } else {
                if (next.Tray || next.Notifications) PrepareIcon();
                bool visible = tray != null && tray.Visible;
                try {
                    if (tray != null) tray.Visible = next.Tray;
                    if (next.AutoStart.HasValue) next.LoginRegistration(Application.ExecutablePath);
                } catch {
                    if (tray != null) tray.Visible = visible;
                    throw;
                }
                if (balloon != null) balloon.Stop();
                preferences = next;
                if (!CanHide && !Visible) Restore();
                reply = "OK";
            }
        } catch {
            reply = "ERROR";
            if (waitingToShow || !Visible) Restore();
        }
        Send(worker, request.Value + reply);
    }

    private async void WatchWorker(Process worker) {
        try {
            while (!closing && worker == server) {
                string line = await worker.StandardOutput.ReadLineAsync();
                if (closing || worker != server) return;
                if (line == null) break;
                if (line == "NOTICE sent" || line == "NOTICE attention") {
                    Notice(line == "NOTICE attention");
                } else if (line.StartsWith("PREFS ", StringComparison.Ordinal)) {
                    ApplyPreferences(worker, line, false);
                }
            }
        } catch (IOException) { /* The pipe closed before the worker replied. */ }
        catch (InvalidDataException) { /* Malformed request from the worker. */ }
        catch (InvalidOperationException) { /* The worker was disposed during shutdown. */ }
        if (closing || worker != server) return;
        view.Visible = false;
        home.Visible = true;
        message.Text = "予約の処理が停止しました。ホームまたは「Bot を管理」から開き直してください。";
        Restore();
        await StopServer();
    }

    private ToolStripButton AddAction(string label, Func<Task> action) {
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
        return button;
    }

    private async Task Start() {
        bar.Enabled = false;
        message.Text = "起動しています…";
        try {
            view.CreationProperties = new CoreWebView2CreationProperties {
                UserDataFolder = Path.Combine(Environment.GetFolderPath(
                    Environment.SpecialFolder.LocalApplicationData), DesktopSettings.Title, "WebView2"),
                IsInPrivateModeEnabled = true
            };
            if (test) Environment.ExitCode = 10;
            var ready = view.EnsureCoreWebView2Async();
            if (await Task.WhenAny(ready, Task.Delay(45000)) != ready) throw new TimeoutException();
            await ready;
            if (closing) return;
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
                if (!test && mode == "home" && origin != null && e.IsUserInitiated && e.Uri == origin + "open-manager") {
                    e.Cancel = true;
                    BeginInvoke((Action)(() => manage.PerformClick()));
                    return;
                }
                e.Cancel = origin == null ? e.Uri != "about:blank" :
                    !e.Uri.StartsWith(origin, StringComparison.Ordinal);
            };
            core.DownloadStarting += (s,e) => e.Cancel = true;
            if (closing) return;
            await Open(false, false, true);
            if (test) {
                await TestHomeAndDemo(core);
                Environment.ExitCode = 0;
                Close();
            } else bar.Enabled = true;
        } catch {
            if (test) { Close(); return; }
            if (!closing) message.Text = "起動できません。WebView2 ランタイムとインストール先を確認してください。";
        } finally {
            if (waitingToShow) Restore();
        }
    }

    private async Task TestHomeAndDemo(CoreWebView2 core) {
        Environment.ExitCode = 19;
        if (mode != "home" || await Decide(true) != "reject") throw new InvalidDataException();
        const string welcome = "enabled('firstBot') && enabled('tryDemo') && " +
            "el('accounts').childElementCount === 0 && !visible('new') && !visible('exitDemo')";
        const string demo = "enabled('toggle') && enabled('exitDemo') && " +
            "el('mode').textContent.includes('デモ') && ";
        Environment.ExitCode = 20;
        await WaitForPage(welcome);
        Environment.ExitCode = 28;
        await WaitForPage("enabled('homeSettings')");
        await core.ExecuteScriptAsync("document.getElementById('homeSettings').click()");
        await WaitForPage("el('settings').open && visible('settingsFields') && !visible('deviceSettings') && " +
            "enabled('settingsCancel') && el('settingsSave').disabled && el('settings').dataset.theme === 'lilac'");
        await core.ExecuteScriptAsync("document.querySelector('#settings input[name=theme][value=dark]').click()");
        await WaitForPage("enabled('settingsSave') && el('settings').dataset.theme === 'dark' && " +
            "document.documentElement.dataset.theme === 'lilac'");
        await core.ExecuteScriptAsync("document.getElementById('settingsCancel').click()");
        await WaitForPage("!el('settings').open && document.documentElement.dataset.theme === 'lilac' && " +
            "enabled('firstBot')");
        await core.ExecuteScriptAsync("document.getElementById('firstBot').click()");
        Environment.ExitCode = 21;
        await WaitForPage("el('setup').open && visible('setup')");
        await core.ExecuteScriptAsync("document.getElementById('setup').close()");
        await WaitForPage("!el('setup').open && enabled('tryDemo')");
        await core.ExecuteScriptAsync("document.getElementById('tryDemo').click()");
        Environment.ExitCode = 22;
        await WaitForPage(demo + "el('toggle').textContent.includes('停止する')");
        await core.ExecuteScriptAsync("document.getElementById('toggle').click()");
        Environment.ExitCode = 23;
        await WaitForPage(demo + "el('toggle').textContent.includes('起動する')");
        await core.ExecuteScriptAsync("document.getElementById('toggle').click()");
        Environment.ExitCode = 24;
        await WaitForPage(demo + "el('toggle').textContent.includes('停止する')");
        // A newly registered demo bot has no reminders or history.
        Environment.ExitCode = 25;
        await core.ExecuteScriptAsync("document.getElementById('register').click()");
        await WaitForPage("el('add').open");
        await core.ExecuteScriptAsync("document.getElementById('key').value='TEST';" +
            "document.getElementById('guildId').value='3';document.getElementById('addForm').requestSubmit()");
        await WaitForPage("!el('add').open && enabled('new') && !visible('schedule')");
        Environment.ExitCode = 26;
        await core.ExecuteScriptAsync("document.getElementById('new').click()");
        await WaitForPage("el('editor').open");
        await core.ExecuteScriptAsync("document.getElementById('channel').selectedIndex=1;" +
            "document.getElementById('title').value='Reminder';document.getElementById('content').value='Hello';" +
            "document.getElementById('form').requestSubmit()");
        await WaitForPage("!el('editor').open && visible('schedule') && visible('grid') && " +
            "el('cards').childElementCount === 1 && !visible('log') && enabled('exitDemo')");
        Environment.ExitCode = 27;
        await core.ExecuteScriptAsync("document.getElementById('exitDemo').click()");
        await WaitForPage(welcome);
    }

    private async Task WaitForPage(string condition) {
        string script = "(()=>{const el=id=>document.getElementById(id);" +
            "const visible=id=>!!el(id)?.getClientRects().length;" +
            "const enabled=id=>visible(id) && !el(id).disabled;" +
            "return " + condition + "})()";
        for (int i=0; i<100; ++i) {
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
        if (test && live) throw new InvalidOperationException();
        var info = Child("node.exe", args);
        foreach (var name in new[] {"USERPROFILE","LOCALAPPDATA"}) {
            string value = Environment.GetEnvironmentVariable(name);
            if (value != null) info.EnvironmentVariables[name] = value;
        }
        if (live) foreach (var item in settings) {
            if (args == "check-bot.mjs" &&
                !item.Key.Equals(DesktopSettings.Prefix + "TOKEN_MINT",StringComparison.OrdinalIgnoreCase) &&
                !item.Key.StartsWith(DesktopSettings.Prefix + "CHECK_",StringComparison.OrdinalIgnoreCase)) continue;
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

    private async Task<string> Decide(bool live, bool fromEnvironment = false) {
        string key;
        bool ready = !fromEnvironment || settings.TryGetValue(DesktopSettings.Prefix + "STORAGE_KEY",out key) &&
                     Regex.IsMatch(key,@"\A[0-9a-fA-F]{64}\z");
        string profile = test ? "test" : ready ? "ready" : "setup";
        string current = server == null || server.HasExited ? "idle" : mode;
        string args = "project run desktop --manifest Cerune.toml --allow-read . --route vm -- " +
                      current + (live ? " live " : " home ") + profile;
        // Only public mode and profile names reach the decision program.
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

    private async Task Open(bool live, bool fromEnvironment = false, bool initial = false) {
        string decision = await Decide(live, fromEnvironment);
        if (closing || decision == "keep") return;
        if (decision == "setup") {
            message.Text = "64桁の16進数で保存用鍵を設定した端末から Cordette.exe を起動してください。";
            return;
        }
        if (!test && decision == (live ? "confirm-live" : "confirm-home")) {
            if (MessageBox.Show(this, live
                ? "実際の Bot の管理に切り替えますか？"
                : "Bot の予約処理を停止してホームに戻りますか？",
                Text, MessageBoxButtons.OKCancel) != DialogResult.OK) return;
        } else if (decision != "open-home" || live ||
                   (mode == "live" && server != null && !server.HasExited)) {
            throw new InvalidDataException();
        }
        view.Visible = false;
        home.Visible = true;
        message.Text = "切り替えています…";
        // Discard the previous document and its polling timer before reusing a port.
        bool hadPage = origin != null;
        origin = null;
        await StopServer();
        if (hadPage && !closing) await Navigate("about:blank");
        if (closing) return;
        if (test) Environment.ExitCode = 12;
        bool useVault = live && !fromEnvironment;
        var child = Worker("server.mjs --desktop", live && !useVault);
        server = child;
        try {
            Send(child, test ? "TEST" : initial ? (login ? "LOGIN" : "START") :
                useVault ? "MANAGE" : live ? "LIVE" : "HOME");
            var result = child.StandardOutput.ReadLineAsync();
            if (await Task.WhenAny(result,Task.Delay(45000)) != result) throw new TimeoutException();
            string address = await result;
            if (closing) return;
            if (address == null || !Regex.IsMatch(address,@"\Ahttp://127\.0\.0\.1:[0-9]{1,5}/#[a-zA-Z0-9_-]{43}\z"))
                throw new InvalidDataException();
            var uri = new Uri(address);
            origin = uri.GetLeftPart(UriPartial.Authority) + "/";
            if (!test) {
                // START and LOGIN can restore a manager on the exclusive live port.
                if (initial && uri.Port == 47821) useVault = live = true;
                var startup = child.StandardOutput.ReadLineAsync();
                if (await Task.WhenAny(startup,Task.Delay(10000)) != startup) throw new TimeoutException();
                if (closing) return;
                ApplyPreferences(child, await startup, true);
                WatchWorker(child);
            }
            if (test) Environment.ExitCode = 13;
            await Navigate(address);
            if (closing || server != child) return;
            // The page switches between registration and demo within one HOME worker.
            mode = live ? "live" : "home";
            home.Visible = live;
            view.Visible = true;
            message.Text = !live ? "" : useVault ? "端末の資格情報を使用中" : "環境変数を使用中";
            if (initial && waitingToShow && CanHide && preferences.Hidden) {
                waitingToShow = false;
                Hide();
            }
            return;
        } catch {
            if (closing) return;
            message.Text = "起動できません。保存用鍵と起動中のアプリを確認してください。";
            Restore();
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

    private Task StopServer() {
        if (server == null) return stopping;
        var previous = server;
        server = null;
        mode = "idle";
        origin = null;
        try { previous.StandardInput.Close(); }
        catch (IOException) { /* The worker already closed the pipe. */ }
        stopping = Task.Run(() => { using (previous) previous.WaitForExit(); });
        return stopping;
    }

    private async void Quit(object sender, FormClosingEventArgs e) {
        e.Cancel = true;
        if (closing) return;
        if (!exitRequested && e.CloseReason == CloseReason.UserClosing && CanHide && preferences.CloseToTray) {
            Hide();
            return;
        }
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

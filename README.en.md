# Cordette

[日本語](README.md) · [Discord for Cerune](packages/discord/README.en.md) · [Operation and recovery](docs/operations.en.md) · [Schedule calculation](src/schedule.ceru)

Schedule Discord reminders for multiple bots and servers. Choose a channel, a time and optional weekdays. Cerune computes the next occurrence and Cordette handles delivery while it runs.

| Home on first launch | After choosing the demo |
| --- | --- |
| ![Home with registration help and a demo button](docs/images/home.png) | ![Demo reminders and calendar with fictional servers](docs/images/reminders.png) |

[App settings](docs/operations.en.md#configure-cordette) let you pick a theme and schedule daily backups. Launch at login and resuming previously active bots are opt-in. The Windows app can stay in the tray. [View the settings screen](docs/images/settings.png)

## Try the release candidate

Check the filenames and SHA-256 checksums on the [v0.1.0-rc.7](https://github.com/Cerune-Lang/Cordette/releases/tag/v0.1.0-rc.7) release page. Packages include Cerune and Node.js. The controls are in Japanese.

| Platform | Open Home |
| --- | --- |
| Windows 11 x64 | Run `Cordette-v0.1.0-rc.7-windows-x64.msi`, then choose **Cordette RC** in Start. |
| Ubuntu 24.04 x64 | Run `sudo apt install ./Cordette-v0.1.0-rc.7-linux-x64.deb` from the download folder. Launch `cordette-rc` as your regular user. |
| Portable | Extract the entire ZIP or tar.gz, then run `.\Cordette.cmd` on Windows or `./Cordette.sh` on Linux. |

The Windows app uses the [WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/). The MSI and Cordette.exe are unsigned. On Ubuntu and in portable editions, open the URL from the terminal in a browser. It includes the management key. Keep your terminal and address bar private.

- **Use your own bot** — Choose **最初の Bot を登録** (register your first bot) → **Bot を管理** (manage bots). The Windows app also offers **Bot を管理** in the toolbar.
- **Try the demo** — Choose **デモを試す** for two fictional bots and four reminders. Look in **送信履歴** after about two minutes for the first simulated delivery. Choose **デモを終了** to clear the demo and return to Home.

Close the Windows app or press Ctrl+C in the terminal to exit.

| Task | Controls |
| --- | --- |
| Post every week | Select a bot, open [予約を作る](docs/images/editor.png), enter the channel, message and start time, then choose 曜日を選択 for weekdays. |
| Notify a group | Optionally select one mentionable role under 通知するロール. Notifications default to off. |
| Review dates | Click a calendar date to filter the list. The calendar shows the next occurrence of each reminder in Japan time. Input supports JST and UTC. |
| Review delivery | Edit or delete a reminder under 予約一覧. Open 送信履歴 to check success, failure, rate-limit delays and uncertain outcomes. |

## Use a test server

1. Get permission to use a test server and create a bot in the [Discord Developer Portal](https://discord.com/developers/applications). On the management screen, choose **最初の Bot を登録** → **トークンを入力** and paste the token into the masked native prompt.
2. Check the bot name and ID returned by Discord. If it needs an invitation, open the link under **Bot をサーバーに招待** in a browser. After inviting the bot, choose **一覧を更新** to refresh the list.
3. Select a server. Choose **投稿権限を確認** to check the channels and roles, then **停止中で登録** to register the bot in a stopped state. Create a reminder, check the destination and next date, then choose **起動する** to start.

Cordette stores tokens and the database key in Windows Credential Manager or an Ubuntu Secret Service keyring. Ubuntu needs `libsecret-tools`, `zenity` and an unlocked keyring. Use [connection settings](docs/operations.en.md#manage-connections) to change a token. Before moving to another computer, stop all bots and [back up the reminders and storage key](docs/operations.en.md#create-a-backup).

When the Windows app receives `CORDETTE_RC_STORAGE_KEY`, it also offers **Live（環境変数）** for the original workflow. See [environment settings](docs/operations.en.md#use-existing-environment-settings) or [open existing data](docs/operations.en.md#open-existing-data).

## Check Discord posting permissions in Cerune

Use the [Discord package](packages/discord/README.en.md) in other Cerune projects. The [example](examples/consumer.ceru) checks channel permissions, mentions and message length without a bot account. Run it from the repository root with just Cerune 0.12.0.

```sh
cerune project run sample --manifest Cerune.toml --allow-read .
```

The first two lines show `true` for a channel that allows posting and `false` after a member overwrite denies it. The last three lines check for mentions, permission to notify a role and room for the message.

| Task | Code |
| --- | --- |
| Switching between Home and bot management on Windows | [Cerune decision](src/desktop.ceru) and [Windows dialog and startup](windows/Cordette.cs) |
| Check posting permissions, roles and mentions | [permissions](packages/discord/src/permissions.ceru) and [messages](packages/discord/src/messages.ceru) |
| Submit a batch of checks | [Cerune app](src/discord.ceru) and [caller](lib/discord.mjs) |
| Contact Discord and enforce rate limits | [Node.js adapter](adapters/discord/client.mjs) |

## Development

Before switching screens, the Windows app passes the current screen, requested action and a readiness label to [desktop](src/desktop.ceru). This example requests bot management from Home. The result, `confirm-live`, tells the app to ask for confirmation. You can try it with these three labels alone.

```sh
cerune project run desktop --manifest Cerune.toml --allow-read . --route vm -- home live ready
```

On Windows, [start the demo from a development build of Cerune](experiments/desktop-session/README.en.md) to compare restart and shutdown across four routes.

Run `npm start` with Node.js 24 or later and open the URL printed in the terminal to see Home. The demo and development tests also use [Cerune 0.12.0](https://github.com/Cerune-Lang/Cerune/releases/tag/v0.12.0). Put `cerune` on PATH or set `CERUNE_BIN` to its absolute path.

```sh
git clone https://github.com/Cerune-Lang/Cordette.git
cd Cordette
npm start
```

Run `npm run demo` to open the demo directly. Use the packaged app for your own bot. Run the development checks from the repository root.

```sh
cerune project lock --manifest Cerune.toml --allow-read . --check
cerune project check --manifest Cerune.toml --allow-read . --sources
cerune project test --manifest Cerune.toml --tests Cerune.test.toml --allow-read .
node --test
```

[Calendar tests](Cerune.test.toml) run on HIR, MIR, SSA and the VM. The [weekly checks](tests/schedule.ceru) cover all 128 selections including one-time reminders across leap day, New Year and the last week of 2099. [Local HTTP](test/http.test.mjs), [permissions and rate limits](test/discord.test.mjs) and [recovery](test/runtime.test.mjs) use test responses and temporary data.

Run `node scripts/check-resume-ui.mjs` for the [restart controls test](scripts/check-resume-ui.mjs). It uses a temporary Chrome profile to cancel a queued restart and an active check, then verifies that editing is available again. Pass the path to Chrome as an argument if the executable is named differently from `google-chrome`.

This first version focuses on reminders. See the [development plan](docs/operations.en.md#future-work) for commands, modules and workflows.

[Distribution checks](scripts/bundle.py) assemble committed files and [pinned runtimes](scripts/runtimes.json), then compare scheduling, posting checks and an independent consumer on four routes after extraction. The tests also check detection of a modified library, opening and closing the demo from Home, and recovery. With Git and Python 3.12 or later on Windows or Linux x64, commit your changes and run `python scripts/bundle.py --installer`. Windows uses the .NET Framework C# compiler and Ubuntu uses dpkg-deb. Packages go to `target/dist/<commit>`.

### Try new standard constants

Use a [Cerune build with standard constants](https://github.com/Cerune-Lang/Cerune/issues/657), Git and Python 3.12 or later. With sibling Cordette and Cerune checkouts and the released Cerune 0.12.0 on PATH, run the following command.

```sh
python scripts/standard_constants.py ../Cerune/target/debug/cerune
```

Append `.exe` on Windows. Use `--release <executable>` to specify the released compiler. The [script](scripts/standard_constants.py) tests a temporary copy of the current commit on four routes using both compilers.

It then repeats the tests with the development compiler, using `std:time::units` for minute conversion and `std:num::limits` and `std:ascii` for message checks. Each route must use the changed sources and match the original expectations for output and termination. Cordette keeps the 24-hour day assumption for UTC and JST.

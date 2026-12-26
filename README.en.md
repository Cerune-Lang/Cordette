# Cordette

[日本語](README.md) · [Discord for Cerune](packages/discord/README.en.md) · [Operation and recovery](docs/operations.en.md) · [Schedule calculation](src/schedule.ceru)

Schedule Discord reminders for multiple bots and servers. Choose a channel, a time and optional weekdays. Cerune computes the next occurrence and Cordette handles delivery while it runs.

| Home on first launch | After choosing the demo |
| --- | --- |
| ![Home with registration help and a demo button](docs/images/home.png) | ![Demo reminders and calendar with fictional servers](docs/images/reminders.png) |

## Try the release candidate

| Platform | Download | Start |
| --- | --- | --- |
| Windows 11 x64 | [Windows installer](https://github.com/Cerune-Lang/Cordette/releases/download/v0.1.0-rc.4/Cordette-v0.1.0-rc.4-windows-x64.msi) | Double-click the MSI, then open **Cordette RC** in Start. |
| Ubuntu 24.04 x64 | [Ubuntu package](https://github.com/Cerune-Lang/Cordette/releases/download/v0.1.0-rc.4/Cordette-v0.1.0-rc.4-linux-x64.deb) | Run `sudo apt install ./Cordette-v0.1.0-rc.4-linux-x64.deb` from the download folder. Run `cordette-rc` and open the private URL it prints. |

Cordette opens on the Japanese welcome screen, **Cordette へようこそ**. Choose how to get started.

- **Use your own bot.** Select **最初の Bot を登録** to see the Discord setup steps and the settings the packaged app needs. If you already have a bot, [open the management screen](#use-a-test-server) to see your saved reminders.
- **Try the demo.** Select **デモを試す** to load two fictional bots and four reminders. In about two minutes, check **送信履歴** for the first simulated post. **デモを終了** clears the demo and returns to Home.

Close the Windows app or press Ctrl+C in the Ubuntu terminal to exit.

[v0.1.0-rc.4](https://github.com/Cerune-Lang/Cordette/releases/tag/v0.1.0-rc.4) includes Cerune and Node.js. The Windows app uses the [WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/). The MSI and Cordette.exe are unsigned. The release page includes SHA-256 checksums and portable ZIP and tar.gz archives.

| Task | Controls |
| --- | --- |
| Post every week | Select a bot, open [予約を作る](docs/images/editor.png), enter the channel, message and start time, then choose 曜日を選択 for weekdays. |
| Notify a group | Optionally select one mentionable role under 通知するロール. Notifications default to off. |
| Review dates | Click a calendar date to filter the list. The calendar shows the next occurrence of each reminder in Japan time. Input supports JST and UTC. |
| Review delivery | Edit or delete a reminder under 予約一覧. Open 送信履歴 to check success, failure, rate-limit delays and uncertain outcomes. |

## Use a test server

Follow the [operations guide](docs/operations.en.md) to supply the packaged app with a bot token, a server ID for the access check and a storage key. Keep the terminal and browser address bar private. The URL contains the session key.

1. On Windows, choose **接続を確認** to check permissions, then **Bot を管理** and confirm the switch. On Ubuntu, run `cordette-rc check`, then `cordette-rc live` and open the URL it prints.
2. At the **最初の Bot を迎えましょう** prompt, choose **最初の Bot を登録**, enter the alias and server ID and select **確認して登録**. Returning users can open this screen with the original storage key to see saved bots and reminders.
3. Review the channel and next delivery time, then select **起動する** to start processing reminders.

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

Before switching screens, the Windows app passes the current screen, requested action and storage key readiness to [desktop](src/desktop.ceru). This example requests bot management from Home. The result, `confirm-live`, tells the app to ask for confirmation. You can try it with these three labels alone.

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

This first version focuses on reminders. See the [development plan](docs/operations.en.md#future-work) for commands, modules and workflows.

[Distribution checks](scripts/bundle.py) assemble committed files and [pinned runtimes](scripts/runtimes.json), then compare scheduling, posting checks and an independent consumer on four routes after extraction. The tests also check detection of a modified library, opening and closing the demo from Home, and recovery. With Git and Python 3.12 or later on Windows or Linux x64, commit your changes and run `python scripts/bundle.py --installer`. Windows uses the .NET Framework C# compiler and Ubuntu uses dpkg-deb. Packages go to `target/dist/<commit>`.

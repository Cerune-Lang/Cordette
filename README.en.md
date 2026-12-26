# Cordette

[日本語](README.md) · [Discord for Cerune](packages/discord/README.en.md) · [Operation and recovery](docs/operations.en.md) · [Schedule calculation](src/schedule.ceru)

Manage Discord reminders from a browser on your computer. Register several bots and servers, choose a channel, and schedule a single post or a recurring one. Cerune computes the next occurrence. The local process handles delivery while it is running, even after you close the browser.

![Reminder list and calendar with fictional servers in the Japanese interface](docs/images/reminders.png)

## Try the release candidate

Download the archive from [v0.1.0-rc.1](https://github.com/Cerune-Lang/Cordette/releases/tag/v0.1.0-rc.1) and extract all files to a fresh folder. Cerune and Node.js are included.

| Platform | Archive | Start the demo |
| --- | --- | --- |
| Windows x64 | `Cordette-v0.1.0-rc.1-windows-x64.zip` | Double-click `Cordette.cmd` |
| Linux x64 (tested on Ubuntu 24.04) | `Cordette-v0.1.0-rc.1-linux-x64.tar.gz` | Run `./Cordette.sh` from the extracted folder |

Open the private URL shown in your terminal. The first simulated reminder fires in about two minutes. The demo runs offline and discards its data when you press Ctrl+C. The interface is in Japanese.

| Task | Controls |
| --- | --- |
| Post every week | Select a bot, open [予約を作る](docs/images/editor.png), enter the channel, message and start time, then choose 曜日を選択 for weekdays. |
| Notify a group | Optionally select one mentionable role under 通知するロール. Notifications default to off. |
| Review dates | Click a calendar date to filter the list. The calendar shows the next occurrence of each reminder in Japan time. Input supports JST and UTC. |
| Review delivery | Edit or delete a reminder under 予約一覧. Open 送信履歴 to check success, failure, rate-limit delays and uncertain outcomes. |

## Use a test server

Follow the [operations guide](docs/operations.en.md). Use Check to verify access, then Live to register a bot. Delivery requires pressing 起動する. The RC uses its own settings and data folder. Keep the terminal and address bar private as the URL contains the session key.

## Check Discord posting permissions in Cerune

Use the [Discord package](packages/discord/README.en.md) in other Cerune projects. The [example](examples/consumer.ceru) checks channel permissions, mentions and message length without a bot account. Run it from the repository root with just Cerune 0.12.0.

```sh
cerune project run sample --manifest Cerune.toml --allow-read .
```

The first two lines show `true` for a channel that allows posting and `false` after a member overwrite denies it. The last three lines check for mentions, permission to notify a role and room for the message.

| Task | Code |
| --- | --- |
| Check posting permissions, roles and mentions | [permissions](packages/discord/src/permissions.ceru) and [messages](packages/discord/src/messages.ceru) |
| Submit a batch of checks | [Cerune app](src/discord.ceru) and [caller](lib/discord.mjs) |
| Contact Discord and enforce rate limits | [Node.js adapter](adapters/discord/client.mjs) |

## Development

The source checkout runs a demo with fictional bots. Install Node.js 24 or later and [Cerune 0.12.0](https://github.com/Cerune-Lang/Cerune/releases/tag/v0.12.0). Put `cerune` on PATH or set `CERUNE_BIN` to its absolute path.

```sh
git clone https://github.com/Cerune-Lang/Cordette.git
cd Cordette
npm start
```

```sh
cerune project lock --manifest Cerune.toml --allow-read . --check
cerune project check --manifest Cerune.toml --allow-read . --sources
cerune project test --manifest Cerune.toml --tests Cerune.test.toml --allow-read .
node --test
```

[Calendar tests](Cerune.test.toml) run on HIR, MIR, SSA and the VM. The [weekly checks](tests/schedule.ceru) cover all 128 selections including one-time reminders across leap day, New Year and the last week of 2099. [Local HTTP](test/http.test.mjs), [permissions and rate limits](test/discord.test.mjs) and [recovery](test/runtime.test.mjs) use test responses and temporary data.

This first version focuses on reminders. See the [development plan](docs/operations.en.md#future-work) for commands, modules and workflows.

[Distribution checks](scripts/bundle.py) assemble committed files and [pinned runtimes](scripts/runtimes.json), then compare scheduling, posting checks and an independent consumer on four routes after extraction. The tests also check detection of a modified library, demo startup and recovery. With Git and Python 3.12 or later on Windows or Linux x64, commit your changes and run `python scripts/bundle.py`. Archives go to `target/dist/<commit>`.

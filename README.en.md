# Cordette

[日本語](README.md) · [Download](https://github.com/Cerune-Lang/Cordette/releases/tag/v0.1.0-rc.8) · [Operation and recovery](docs/operations.en.md) · [Development](docs/development.en.md)

**Schedule messages for Discord channels.** For example, post “Book club tomorrow!” every Friday evening. Check upcoming reminders for several bots on a calendar and review delivery history. The interface is in Japanese. This guide includes the labels you will see.

## Download and open Cordette

Open **Assets** on the [v0.1.0-rc.8 release page](https://github.com/Cerune-Lang/Cordette/releases/tag/v0.1.0-rc.8) and choose the file for your computer. You can run Cordette without installing Git, Cerune or Node.js separately.

| Computer | Filename | How to start |
| --- | --- | --- |
| Windows 11 x64 | `Cordette-v0.1.0-rc.8-windows-x64.msi` | Install it and open **Cordette RC** from Start. |
| Ubuntu 24.04 x64 | `Cordette-v0.1.0-rc.8-linux-x64.deb` | In the download folder run `sudo apt install ./Cordette-v0.1.0-rc.8-linux-x64.deb`, then run `cordette-rc` as a regular user. |

This is a release candidate. The Windows app is unsigned and uses WebView2. First read [how to check the download or run the portable edition](docs/operations.en.md#choose-a-launcher). On Ubuntu open the management URL printed in the terminal in your browser. Keep it private because it gives access to your reminders.

## Try the demo without a bot

| Home | Demo reminders and calendar before the first delivery |
| --- | --- |
| ![Home with buttons to try the demo or register a bot](docs/images/home.png) | ![The fictional bot Mint and its reminders](docs/images/reminders.png) |

1. Choose **デモを試す** (try demo). Cordette creates two fictional bots and four reminders. Demo messages stay inside the app.
2. Select **ミント** (Mint). You will see Mint’s three reminders. After about two minutes, the first delivery creates the **送信履歴** (history) tab. Open it to find **おやつの時間** (snack time) marked [**デモ完了**](docs/images/history.png) (demo complete).
3. Choose **デモを終了** (end demo) to discard the demo and return home.

## Use your own server

Follow [create a bot and send your first reminder](docs/operations.en.md#register-your-first-bot) in a test channel you have permission to use. At delivery time **keep the computer awake, Cordette running and the bot marked 稼働中** (running).

[Daily and weekly reminders](docs/operations.en.md#manage-reminders) · [Troubleshooting](docs/operations.en.md#troubleshooting) · [Startup and automatic resume](docs/operations.en.md#configure-cordette) · [Backups](docs/operations.en.md#create-a-backup)

Building a bot in Cerune? See the [Discord library](packages/discord/README.en.md) and [how to run the examples](docs/development.en.md).

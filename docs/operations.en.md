# Running reminders

[日本語](operations.ja.md) · [Quick start](../README.en.md)

## Choose a launcher

On the [v0.1.0-rc.5](https://github.com/Cerune-Lang/Cordette/releases/tag/v0.1.0-rc.5) release page, check the filenames and SHA-256 checksums. The packages include Cerune and Node.js. The controls are in Japanese.

| Platform | Open Home | Exit |
| --- | --- | --- |
| Windows 11 x64 | Run `Cordette-v0.1.0-rc.5-windows-x64.msi`, then choose **Cordette RC** in Start. The app installs for your Windows account and uses WebView2. | Close the app window. |
| Ubuntu 24.04 x64 | In the download directory, run `sudo apt install ./Cordette-v0.1.0-rc.5-linux-x64.deb`. Open **Cordette RC** from Applications or run `cordette-rc` as your regular user. | Press Ctrl+C in the terminal. |
| Portable | Extract the entire ZIP or tar.gz into a fresh folder. Run `.\Cordette.cmd` on Windows or `./Cordette.sh` on Linux. | Press Ctrl+C in the terminal. |

On Ubuntu and in portable editions, open the private URL from the terminal in your browser. Closing the tab leaves the scheduler running. The management screen runs on `127.0.0.1:47821`. Anyone with access to the machine and the URL can change reminders. Use a trusted personal account, keep port forwarding off and omit the terminal and address bar from screenshots.

## Register your first bot

1. Get permission to use a test server and channel. [Create a Discord app](https://docs.discord.com/developers/quick-start/getting-started) and obtain its token from the **Bot** page in the Developer Portal.
2. On Home choose **最初の Bot を登録** (register your first bot), then **Bot を管理** (manage bots). Windows also offers **Bot を管理** in the toolbar. Confirm the switch and select **予約を開く** (open reminders) if prompted. Cordette generates and stores the key for a new database. If you already have data and need a key, see [Open existing data](#open-existing-data).
3. On the management screen choose **最初の Bot を登録** → **トークンを入力** (enter token). Paste the token only in the masked native window that opens in response. Cordette contacts Discord over HTTPS to show the bot name, ID and servers. Verify the identity before continuing.
4. If the server is missing, expand **Bot をサーバーに招待**. Open the invite link in a browser. It requests the `bot` scope. Check that it starts with `https://discord.com/oauth2/authorize`, then review the bot, server and requested permissions. After inviting the bot, return to Cordette and select **一覧を更新** to refresh.
5. Select a server under **参加中のサーバー**, then choose **投稿権限を確認**. Posting in text or announcement channels requires View Channel and Send Messages. Cordette shows the channels and roles returned by Discord. If a channel is missing, ask the administrator to check View Channel.
6. Choose **停止中で登録** to register the bot in a stopped state. If the two-minute setup window expires, start again with the token check. Create a one-time reminder in a test channel. Confirm the message, recipients and next date before choosing **起動する** to start delivery. Choose **投稿先を更新** after changing permissions or channels.

Use an opt-in role for notifications. Review the [Discord Developer Policy](https://support-dev.discord.com/hc/en-us/articles/8563934450327-Discord-Developer-Policy) and [Developer Terms](https://support-dev.discord.com/hc/en-us/articles/8562894815383-Discord-Developer-Terms-of-Service). Link your privacy policy from the Developer Portal and your server. Cover the information you collect, purpose, recipients, retention, contact and deletion process.

## Manage connections

Choose a server and bot, then open **接続設定** (connection settings). Servers linked to the same connection share a token. Before changing or deleting it, stop every registration using it and wait for pending deliveries to finish.

| Control | What it does |
| --- | --- |
| 接続を確認 | Check the bot ID and memberships with the saved token. To add a server for the same bot, select the server and choose **投稿権限を確認** → **停止中で登録**. |
| トークンを変更 | Enter a new token for the same bot. Cordette checks the registered bot ID before replacing the saved token. Use **＋ Bot を登録** for a different bot. |
| トークンを削除 | Remove this token from local credential storage. Reminders and history remain. Use **トークンを変更** to save a token for that bot again. |
| 登録解除 | On the dashboard, remove the selected registration, its reminders and history. Removing the last registration for a connection also deletes its saved token. |

**If a token leaks**, use [Reset Token](https://docs.discord.com/developers/quick-start/getting-started) on the **Bot** page of the Discord Developer Portal to invalidate it. Update every app that uses it. Cordette’s **トークンを削除** affects only the local copy.

## Storage and the demo

| Launch | Data and settings |
| --- | --- |
| RC **Bot を管理** | `.cordette-rc` under your home directory. The key and tokens go into Windows Credential Manager or an Ubuntu Secret Service keyring. |
| RC `Live` | The same `.cordette-rc` directory with settings prefixed by `CORDETTE_RC_`. |
| Future stable release | `.cordette`, settings prefixed by `CORDETTE_` and credentials scoped to the stable edition. |
| Development checkout with `npm start` | Home and the demo. Use the packaged application to manage your own bot. |

The Ubuntu package installs in `/opt/cordette-rc` with a launcher at `/usr/bin/cordette-rc`. The app uses `zenity` for input and `libsecret-tools` with a Secret Service keyring for storage. Log in to the desktop and unlock your keyring. For a portable install, `sudo apt install libsecret-tools zenity gnome-keyring` supplies these tools.

On Home choose **デモを試す** to open two fictional bots and four reminders. After about two minutes look for **デモ完了** under **送信履歴**. Choose **デモを終了** to clear the demo and return to Home. The direct commands `.\Demo.cmd`, `cordette-rc demo`, `./Demo.sh` and `npm run demo` use `--demo` to run only the demo. Exit and use the normal launcher to manage a real bot.

## Use existing environment settings

If you already use environment variables, have a secret manager supply them only to the process you launch. Keep the values out of files and shell history. With the storage key variable set, the Windows app offers **Live（環境変数）**. **Bot を管理** always uses the OS vault. Return to Home to switch.

| Example name | Value |
| --- | --- |
| `CORDETTE_RC_STORAGE_KEY` | Original database key. For a new database, generate 32 random bytes, supply 64 hexadecimal digits and keep the key away from the database. |
| `CORDETTE_RC_TOKEN_MINT` | Bot token for alias `MINT`. Use up to 31 uppercase ASCII letters, digits or underscores, starting with a letter. |
| `CORDETTE_RC_CHECK_GUILD` | Server ID for the access check. Enable Developer Mode in Discord to copy the ID from the server menu. |
| `CORDETTE_RC_CHECK_CHANNEL` | Optional channel ID. The default check looks for any eligible channel. |

For the installed Windows app, run the following in the PowerShell session with the settings. Restart the app after a change.

```powershell
Set-Location "$env:LOCALAPPDATA\Programs\Cordette RC"
.\Cordette.exe
```

The Windows toolbar shows **接続を確認** when `CHECK_GUILD` is set and **バックアップ** when `STORAGE_KEY` is set. With `STORAGE_KEY` set, **Bot を管理** opens the original `Live` screen.

| Task | Windows terminal | Ubuntu package | Linux portable |
| --- | --- | --- | --- |
| Check access | `.\Check.cmd` | `cordette-rc check` | `./Check.sh` |
| Open management | `.\Live.cmd` | `cordette-rc live` | `./Live.sh` |
| Copy the database | `.\Backup.cmd` | `cordette-rc backup` | `./Backup.sh` |

`Check` uses `CORDETTE_RC_TOKEN_MINT` and `CORDETTE_RC_CHECK_GUILD` for Discord GET requests. `ready` means a channel allows posts. For `unavailable` check channel type, ID and permissions. For `setup` or `authorization` check the settings, token and server membership. For `wait` or `failed` allow time for rate limits or check connectivity. Share only the result word when asking for help.

In `Live` choose **最初の Bot を登録**, enter the alias and server ID, then choose **確認して登録**. Existing registrations open with their saved reminders. To return to Home, choose **ホーム** in the Windows toolbar and confirm the stop, or press Ctrl+C in the terminal and run the normal launcher.


## Delivery and recovery

The [scheduler](../lib/runtime.mjs) checks the oldest eligible reminder per running registration about every five seconds. Choose 停止する to stop new posts from a bot. Check the history for the result of any post already in progress.

When you restart a bot, Cordette asks Discord for its channels and roles. The new list stays in place even if an earlier reply arrives later. If a post from before the stop returns an authentication error, Cordette records that result in the history and the restarted bot keeps running.

Closing the Windows app or pressing Ctrl+C in a terminal lets Cordette record pending post results before it exits. Processing pauses while the computer sleeps or the app is closed. All bots start stopped when you reopen the app.

| History | Interpretation and action |
| --- | --- |
| 送信済み | Discord returned a message ID. Check it in the history. |
| 送信前に停止 | Stopped during preflight. The occurrence remains eligible on restart until it expires. |
| 再試行待ち | Wait for the [rate limit](https://docs.discord.com/developers/topics/rate-limits) and retry with the same nonce. |
| 期限切れ | A delay of five minutes or more skips the missed post and computes the next date. |
| 結果不明 | Power loss, a timeout or another failure left delivery uncertain. Check the channel before scheduling a replacement. |
| 送信失敗 | Check the destination and permissions. Recurring reminders retain their next date. Edit a one-time reminder to reschedule. |

The [Discord client](../adapters/discord/client.mjs) checks the bot, server, [effective permissions](https://docs.discord.com/developers/topics/permissions) and role before posting to a text or announcement channel. Select up to one mentionable role in the editor. Broadcast, user and role mentions in the message body cause a validation error.

SQLite records the next date and the attempt in one transaction before the POST. [Discord's nonce check](https://docs.discord.com/developers/resources/message#create-message) covers a limited window. An uncertain delivery requires manual review.

### Data used before posting

The [runner](../lib/cerune.mjs) passes channel types, permission masks and status flags to the [Cerune app](../src/discord.ceru) in one batch on standard input. When you save a reminder and again before delivery, the length check receives two counts, the UTF-16 length of the body and the number of digits in the selected role ID. The editor limits the body to 1,950 units to leave room for the role. The adapter also checks the final 2,000-unit limit before contacting Discord. For messages containing `@`, digits become `0` and characters outside the mention syntax become `.`. Cordette handles Discord authentication and database encryption.

The adapter checks the number and values of replies, the end marker and successful process exit before posting. If evaluation fails, verify the dependency from the installation or extraction folder with `./runtime/cerune project lock --manifest Cerune.toml --allow-read . --check`. Route comparisons use synthetic data and exercise only the decisions.

## Create a backup

1. Stop all bots and wait for pending deliveries. Choose **バックアップと復元** (backup and restore) → **バックアップを作成** (create a backup).
2. Choose a recovery password of at least 12 characters. Enter it twice in the native prompts and keep it somewhere separate from the backup.
3. Copy the entire folder shown under `.cordette-rc/backups/` to a safe place. Keep its original name. The encrypted key in `key.bin` is tied to the folder name and the RC edition.

| Created by | Folder contents | What you need to restore |
| --- | --- | --- |
| **バックアップを作成** on the management screen | `reminders.sqlite` and the encrypted storage key in `key.bin` | The original storage key on the computer or the recovery password |
| The `Backup` command, **バックアップ** in the Windows toolbar or the automatic copy before restore | `reminders.sqlite` | The original storage key |

Neither type of backup includes bot tokens. Have the tokens for the same bots available on the destination computer.

## Open existing data

When moving to a new computer, copy the original folder directly under `.cordette-rc/backups/` in your home directory before opening **Bot を管理** for the first time. For example, `.cordette-rc/backups/2026-12-27-ABC123/key.bin` and `reminders.sqlite` belong in the same folder.

Open **Bot を管理**. If prompted for a key, choose the matching option below. An existing database requires a key that can open it.

| What you have | What to do |
| --- | --- |
| The original `CORDETTE_RC_STORAGE_KEY` value | Choose **以前の保存用鍵を入力** and enter the original 64 hexadecimal digits. |
| A folder containing `key.bin` and its recovery password | Choose **バックアップの鍵を復元**, select the folder, press **鍵を復元** and enter the password used to create the backup. |

Cordette stores the key on this computer and opens the management screen. For each connection that used an environment token, choose **接続設定** → **トークンを変更** to save the token on this computer. Check your reminders here if you want to keep the current database. To migrate or roll back to a saved copy, continue below.

## Restore reminders and history

1. Stop all bots and wait for pending posts. Open **バックアップと復元**. Select the original folder name under **保存したバックアップ**, choose **復元する** and confirm. Cordette copies the current database before replacing the registrations, reminders and history with the saved version.
2. All bots open stopped. Cordette pauses overdue reminders and pending retries. Check Discord for posts since the backup and set the next dates for reminders you want to resume.
3. For any missing tokens, open **接続設定** → **トークンを変更** and save the token. Verify the bot and server with **接続を確認**, review channels and dates, then choose **起動する**.

## Data on this computer

Cordette encrypts connection aliases, Discord names and IDs, reminder titles, text, recipients and post IDs in `.cordette-rc/reminders.sqlite` using [AES-256-GCM](../lib/private-fields.mjs). Local record numbers, dates, weekdays, status and error categories are readable. Protect your user account, disk and backups.

Registrations and reminders stay until deleted. Cordette retains the latest 200 history entries across all registrations. Use **削除** for a single reminder or **登録解除** to remove a registration, its reminders and history. Act promptly on deletion requests. Check Discord posts, bot memberships and retained backups as well.

## Update and uninstall

**To upgrade from rc.4**, stop all bots and wait for pending posts. In the Windows app return to **ホーム** and choose **バックアップ**. In a terminal press Ctrl+C and run `Backup`. Keep the `reminders.sqlite` file shown after `Backup ready` and the original storage key in separate safe places. Exit the app, then install the update or extract it into a fresh folder. The RC edition uses storage format 1. Check the release notes for migration steps when the format changes.

**To return to [portable rc.4](https://github.com/Cerune-Lang/Cordette/releases/tag/v0.1.0-rc.4)**, exit all versions and move the entire current `.cordette-rc` folder aside. Create an empty `.cordette-rc` and copy in only the pre-update `reminders.sqlite`. Run rc.4 `.\Live.cmd` or `./Live.sh` with the original storage key and tokens in the environment. Check Discord for posts since the backup and adjust the next dates before starting any bots.

**To uninstall**, exit Cordette. Remove **Cordette RC** from Installed apps on Windows, run `sudo apt remove cordette-rc` on Ubuntu or delete the extracted portable folder. Reminders and backups remain under `.cordette-rc`. The system credential store retains saved keys and tokens. Check your recovery needs before removing unused data and credentials.

## Future work

| Feature | First checks |
| --- | --- |
| Custom slash commands | Review registration changes on a test server, caller permissions and duplicate interactions. |
| Modules | Enable and stop features per server and validate settings and requested permissions. |
| Events, conditions and actions | Replay weekday and time decisions to inspect the proposed post before delivery. |
| Custom Cerune functions | Pass explicit inputs to a program that proposes a message. Compare outputs and stopping points in Paletta. Keep credentials and delivery in the worker. |

### What to test when moving credential handling to Cerune

For a future Cerune port of the [vault adapter](../lib/vault.mjs), let a program request a connection check for a bot. The host would use the authorized credential and return a result. Record the operation, source location and outcome such as success, cancellation or expired credentials. Replay synthetic responses across routes and compare the failure location and resulting vault contents with the [registration tests](../test/connections.test.mjs).

The bundled [next](../src/main.ceru) app computes the first occurrence strictly after a reference time, given a start time and weekday mask. Monday uses the low bit. A zero mask means one occurrence.

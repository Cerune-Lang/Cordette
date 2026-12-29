# Running reminders

[日本語](operations.ja.md) · [Quick start](../README.en.md)

[Download](#choose-a-launcher) · [Set up a bot](#register-your-first-bot) · [First message](#send-one-reminder) · [Common tasks](#manage-reminders) · [Troubleshooting](#troubleshooting)

## Choose a launcher

On the [v0.1.0-rc.8](https://github.com/Cerune-Lang/Cordette/releases/tag/v0.1.0-rc.8) release page, check the filenames and SHA-256 checksums. The packages include Cerune and Node.js. The controls are in Japanese.

**Check your download.** The Windows MSI and Cordette.exe are unsigned. Check the version and publisher page at `github.com/Cerune-Lang/Cordette`. Compare the SHA-256 checksum calculated from your download with the line for that filename in [SHA256SUMS](https://github.com/Cerune-Lang/Cordette/releases/download/v0.1.0-rc.8/SHA256SUMS) from the same release. Run the appropriate command in the download folder.

| System | Check the installer |
| --- | --- |
| Windows PowerShell | `Get-FileHash -Algorithm SHA256 .\Cordette-v0.1.0-rc.8-windows-x64.msi` |
| Ubuntu terminal | `sha256sum Cordette-v0.1.0-rc.8-linux-x64.deb` |

Compare all 64 characters, ignoring letter case. A match checks that the file agrees with the download listed on the release page. If you have doubts about the source or see an unfamiliar warning, pause and verify the source with your system protections enabled.

| Platform | Open Home | Exit |
| --- | --- | --- |
| Windows 11 x64 | Run `Cordette-v0.1.0-rc.8-windows-x64.msi`, then choose **Cordette RC** in Start. The app installs for your Windows account and uses WebView2. | Close the window. If you enabled closing to the tray, right-click the icon and choose **終了**. |
| Ubuntu 24.04 x64 | In the download directory, run `sudo apt install ./Cordette-v0.1.0-rc.8-linux-x64.deb`. Open **Cordette RC** from Applications or run `cordette-rc` as your regular user. | Press Ctrl+C in the terminal. |
| Portable | Extract the entire ZIP or tar.gz into a fresh folder. Run `.\Cordette.cmd` on Windows or `./Cordette.sh` on Linux. | Press Ctrl+C in the terminal. |

On Ubuntu and in portable editions, open the private URL from the terminal in your browser. Closing the tab leaves the scheduler running. The management screen runs on `127.0.0.1:47821`. Anyone with access to the machine and the URL can change reminders. Use a trusted personal account, keep port forwarding off and omit the terminal and address bar from screenshots.

## Register your first bot

You can try the [demo without a bot](../README.en.md#try-the-demo-without-a-bot) first. The following steps enable real Discord posts.

### Prepare Discord

1. Get permission to use a test server and channel. The [server owner or someone with Manage Server](https://support.discord.com/hc/en-us/articles/21334461140375-Using-Apps-on-Discord) can invite the bot.
2. Sign in to the [Discord Developer Portal](https://discord.com/developers/applications). Choose **New Application**, give it a name and create it, or open an existing app. Check that **Guild Install** is enabled under **Installation**.
3. Get a token from [Bot → Token](https://docs.discord.com/developers/quick-start/getting-started). This secret lets software act as your bot. **Reset Token** issues a new token and revokes the old one. For a bot already in use, update its [connection settings](#manage-connections) too.

**Keep these private.** Paste the token only in Cordette’s dedicated input dialog. The management URL gives access to the controls on this computer. The storage key unlocks reminders and history. Keep all three out of chats, screenshots and support requests.

Use an opt-in role for notifications. Review the [Discord Developer Policy](https://support-dev.discord.com/hc/en-us/articles/8563934450327-Discord-Developer-Policy) and [Developer Terms](https://support-dev.discord.com/hc/en-us/articles/8562894815383-Discord-Developer-Terms-of-Service). Link your privacy policy from the Developer Portal and your server. Cover the information you collect, purpose, recipients, retention, contact and deletion process.

### Register in Cordette

![The first bot setup dialog with Bot を管理 in the lower right](images/setup.png)

1. On Home choose **最初の Bot を登録** (register your first bot), then **Bot を管理** (manage bots). Windows also offers **Bot を管理** in the toolbar. Confirm the switch and select **予約を開く** (open reminders) if prompted. Cordette generates and stores the key for a new database. If you already have data and need a key, see [Open existing data](#open-existing-data).
2. On the management screen choose **最初の Bot を登録** → **トークンを入力** (enter token). Paste the token only in the masked native window that opens in response. Cordette contacts Discord over HTTPS to show the bot name, ID and servers. Verify the identity before continuing.
3. If your server is missing, copy **招待リンク** under **Bot をサーバーに招待** (invite the bot) into a browser. Verify the domain `discord.com` and the path `/oauth2/authorize`. The link uses the `bot` scope. Confirm the intended bot and server and grant the permissions to view channels and send messages. Back in Cordette, choose **一覧を更新** (refresh).
4. Select a server under **参加中のサーバー**, then choose **投稿権限を確認**. Posting in text or announcement channels requires View Channel and Send Messages. Cordette shows the channels and roles returned by Discord. If a channel is missing, ask the administrator to check View Channel.
5. When the channel shows **投稿可能** (can post), choose **停止中で登録** (register stopped). If two minutes have passed since the connection check, start again at token entry.

## Send one reminder

1. Select the test server and bot. Choose **＋ 最初の予約を作る** (create first reminder). Once you have a reminder, this becomes **＋ 予約を作る**.
2. Choose **チャンネル** (channel). Leave **通知するロール** (role to mention) at **通知なし** (none). Enter “Test” in **予約名（管理用）** (internal name) and “Testing a scheduled message” in **投稿するメッセージ** (message).
3. Set **開始日時** (start) five minutes ahead. Check **タイムゾーン** (time zone), leave **繰り返し** (repeat) at **一度だけ** (once) and select **予約を保存** (save). Confirm the destination and next time on the list.
4. Choose **起動する** (start) and leave the bot **稼働中** (running). The **送信履歴** (history) tab appears once there is an entry. Look for **送信済み** (sent) and the message ID. Check the actual text in Discord. Choose **停止する** (stop) when finished.

![Demo reminder editor with channel, date, time and repeat options](images/editor.png)

## Manage reminders

| Goal | Steps |
| --- | --- |
| Post daily or on selected days | Set **繰り返し** to **毎日** (daily) or **曜日を選択** (choose days). Monday through Friday are selected initially. For Friday only, clear Monday through Thursday and check the next date. |
| Change a message | Edit or delete it in **予約一覧**. Pick a calendar date to see the next occurrence of each reminder in Japan time. The development version also shows weekdays in Japan time. For Sunday 15:00 UTC, the list shows Monday 00:00 and the editor keeps Sunday 15:00 UTC. |
| Notify a role | Choose one mentionable role whose members opted in under **通知するロール**. Use **投稿先を更新** after changes to channels or permissions. |
| Pause | **停止する** stops new sends. Processing also pauses when the computer sleeps or the app exits. Check [what happens on resume](#delivery-and-recovery). |
| Resume at sign-in | Choose startup and bot resume options under [アプリ設定](#choose-what-happens-at-sign-in). [Settings screen](images/settings.png) |
| Move to a new computer | Stop all bots, wait for pending operations and [back up reminders and the storage key](#create-a-backup). Register the tokens on the new computer. |

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| The app will not open | Check your OS and the x64 filename. On Windows check the [WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/) and try opening an existing window from the tray or Start. For portable editions extract the entire archive. |
| The token will not save | Cordette uses Windows Credential Manager or Ubuntu Secret Service. On Ubuntu check for `libsecret-tools`, `zenity` and an unlocked keyring. |
| Missing server or channel | Verify the bot and invitation, then select **一覧を更新**. Check View Channel and Send Messages. After registration select **投稿先を更新** to refresh destinations. |
| No post at the scheduled time | Check the running status, next time, time zone and [delivery history](#delivery-and-recovery). For **結果不明** (unknown outcome), check Discord before scheduling another message to avoid duplicates. |
| Token revoked | Update the token under [接続設定](#manage-connections). |

## Manage connections

Choose a server and bot, then open **接続設定** (connection settings). Servers linked to the same connection share a token. Before changing or deleting it, stop every registration using it and wait for pending deliveries to finish.

| Control | What it does |
| --- | --- |
| 接続を確認 | Check the bot ID and memberships with the saved token. To add a server for the same bot, select the server and choose **投稿権限を確認** → **停止中で登録**. |
| トークンを変更 | Enter a new token for the same bot. Cordette checks the registered bot ID before replacing the saved token. Use **＋ Bot を登録** for a different bot. |
| トークンを削除 | Remove this token from local credential storage. Reminders and history remain. Use **トークンを変更** to save a token for that bot again. |
| 登録解除 | On the dashboard, remove the selected registration, its reminders and history. Removing the last registration for a connection also deletes its saved token. |

**If a token leaks**, use [Reset Token](https://docs.discord.com/developers/quick-start/getting-started) on the **Bot** page of the Discord Developer Portal to invalidate it. Update every app that uses it. Cordette’s **トークンを削除** affects only the local copy.

## Configure Cordette

Open **アプリ設定** (app settings) on Home or the management screen. Under **テーマ**, choose ライラック (lilac), 空色 (sky blue), ローズ (rose) or ダーク (dark). The dialog previews the colors. Choose **保存** to apply them throughout Cordette or **キャンセル** to discard the changes. In the demo, development checkout and environment-based `Live` screen, **適用** changes the theme for the current session.

### Choose what happens at sign-in

By default, you open Cordette yourself and choose **起動する** for each bot you want to run. To automate this, choose the combination that fits your routine.

| What you want | ログイン時に Cordette を起動 (launch at sign-in) | 前回稼働していた Bot を次回の起動時に再開 (resume running bots at startup) |
| --- | --- | --- |
| Open Home at sign-in and start bots by hand | On | Off |
| Resume posting when you launch the app yourself | Off | On |
| Resume posting at sign-in | On | On |

Launch at sign-in is available in the Windows MSI and Ubuntu deb installations. On Ubuntu, the terminal opens with the private URL for the browser. In portable editions, run the launcher yourself.

To enable **bot resumption**, open your reminders in **Bot を管理**. For example, suppose you registered the same bot on a book club server and a study group server. Start it only on the book club server, enable resumption and save. If you exit now, only the book club registration will resume at the next normal launch. Choose **停止する** before exit to leave a registration stopped. Turning off resumption keeps currently running bots active.

At startup, a registration shows **再開待ち** while queued and **再開確認中** while Cordette checks it with Discord. Select either registration and choose **停止する** to cancel its restart. The bot stays stopped even if Discord later confirms its permissions.

At startup, Cordette uses the saved key and tokens and checks the bot ID, server ID and posting permissions with Discord. Review scheduled dates in advance because posting can begin before you open the browser. If a connection fails, that registration stays stopped. Check the network and credential store, verify the bot in **接続設定** and choose **起動する**. Start the bots yourself after entering a key manually or switching from Home to management.

### Use the Windows tray and notifications

| MSI setting | What happens when enabled |
| --- | --- |
| タスクトレイにアイコンを表示 | Minimizing hides the window. Click the tray icon or choose Cordette RC in Start to restore its previous position and size. A window that was maximized opens maximized. |
| 起動時にウィンドウを隠す | Start with the window hidden and the tray icon visible. |
| ウィンドウを閉じてもトレイで予約の処理を続ける | The × button hides the window while reminders continue. Right-click the icon and choose **終了** to exit. |
| デスクトップに通知を表示 | Show a short notice after a post or when a delivery, startup or backup needs review. Open the dashboard for message text and destinations. |

Enable the tray icon first to hide the window at startup or when closing it. You can enable notifications on their own. If startup recovery needs attention, Cordette brings the window back into view.

Choose **初期値に戻す** (reset to defaults) and confirm to restore lilac and turn off the switches. To remove a sign-in entry, use the installation that registered it. Your bots, reminders, history, backups, tokens and storage key stay in place. Running bots continue handling reminders. Reset also lets you recreate a damaged preferences file.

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

The Windows toolbar shows **接続を確認** when `CHECK_GUILD` is set and **バックアップ** when `STORAGE_KEY` is set. Choose **Live（環境変数）** to open reminders with environment credentials.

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

Exiting the Windows app or pressing Ctrl+C in a terminal lets Cordette record pending post results before it exits. Processing pauses while the computer sleeps or the app is closed. When the computer wakes or [bots resume](#choose-what-happens-at-sign-in), Cordette can still send reminders that are less than five minutes late. For example, a 10:00 reminder can still go out at 10:04. If the clock reaches 10:05 during a credential or permissions check, the occurrence expires.

**Last supported time.** You can schedule up to 23:59 on 31 December 2099 in the selected time zone (Japan time or UTC). In rc.8, processing that reminder after midnight can stall while looking up the next occurrence. In the development build the last occurrence is eligible until just before 00:04 on 1 January. At 00:04 it expires. In either case there is no further occurrence.

**Resuming in the development version** — For a repeating reminder, Cordette checks the current five-minute window even when the stored date is older. Suppose a daily noon reminder was waiting for a retry yesterday. At 12:02 today, Cordette records yesterday’s attempt as expired and sends today’s reminder with a new nonce. At 12:05, the next eligible date is tomorrow at noon. After recording an expired occurrence, Cordette gives other registrations a turn, then checks the next candidate in the same pass. Each registration gets at most one send attempt per pass, starting with its earliest eligible reminder.

**Checking retries in the development version** — Suppose Discord rate-limits a post scheduled for 23:59 JST on 3 January. **予約一覧** (reminders) shows the original date and time with **再試行待ち** (retry pending). **次の確認は 01/04 00:00:01 JST 以降** means that the running bot can check again from 00:00:01 JST on 4 January. The occurrence expires five minutes after its original scheduled time. Once the post succeeds, the pending label disappears. **送信履歴** (delivery history) keeps both **利用制限で延期** (postponed by a rate limit) and **送信済み** (sent), each with its own processing time.

After a connection loss, open **送信履歴** (delivery history). A network error before posting appears as **送信失敗**. If the app exits after sending a request but before recording its receipt, look for **結果不明** the next time you open reminders.

| History | Interpretation and action |
| --- | --- |
| 送信済み | Discord returned a message ID. Check it in the history. |
| 送信前に停止 | Stopped during preflight. The occurrence remains eligible on restart until it expires. |
| 利用制限で延期 (再試行待ち in rc.8) | Discord returned a [rate limit](https://docs.discord.com/developers/topics/rate-limits) with a wait time. Cordette uses the same nonce when retrying this occurrence. |
| 期限切れ | A delay of five minutes or more skips the missed post and computes the next date. |
| 結果不明 | Power loss, a timeout or another failure left delivery uncertain. Check the channel before scheduling a replacement. |
| 送信失敗 | Check the destination and permissions. Recurring reminders retain their next date. Edit a one-time reminder to reschedule. |

The [Discord client](../adapters/discord/client.mjs) checks the bot, server, [effective permissions](https://docs.discord.com/developers/topics/permissions) and role before posting to a text or announcement channel. Select up to one mentionable role in the editor. Broadcast, user and role mentions in the message body cause a validation error.

SQLite records the next date and the attempt in one transaction before the POST. [Discord's nonce check](https://docs.discord.com/developers/resources/message#create-message) covers a limited window. An uncertain delivery requires manual review. The history shows the latest 200 entries, including postponements due to rate limits.

### Data used before posting

The [runner](../lib/cerune.mjs) passes channel types, permission masks and status flags to the [Cerune app](../src/discord.ceru) in one batch on standard input. When you save a reminder and again before delivery, the length check receives two counts, the UTF-16 length of the body and the number of digits in the selected role ID. The editor limits the body to 1,950 units to leave room for the role. The adapter also checks the final 2,000-unit limit before contacting Discord. For messages containing `@`, digits become `0` and characters outside the mention syntax become `.`. Cordette handles Discord authentication and database encryption.

The adapter checks the number and values of replies, the end marker and successful process exit before posting. If evaluation fails, verify the dependency from the installation or extraction folder with `./runtime/cerune project lock --manifest Cerune.toml --allow-read . --check`. Route comparisons use synthetic data and exercise only the decisions.

## Create a backup

### Keep a daily copy on this computer

In **アプリ設定**, enable **予約と送信履歴を毎日バックアップ** and save. While your reminders are open in **Bot を管理**, Cordette checks for a backup dated today in UTC. The day changes at 00:00 UTC (09:00 in Japan). If a new day starts or the computer wakes and there is no copy for today, Cordette can copy the database while bots are running. A manual backup from the same UTC day counts.

**Backup checks in rc.8** — Cordette opens today's copies read-only, checks the database and verifies that the current storage key can read the bot registrations, reminders and delivery history. If a power loss left only an empty file, Cordette saves a new copy in a fresh folder the next time you open your reminders. It keeps the older copies.

Check the folders under `.cordette-rc/backups/`. If a backup fails, check free space and write permissions. Cordette tries again after about 15 minutes while reminders are open. Earlier copies stay on disk, so check available space regularly.

### Make a copy for moving to another computer

1. Stop all bots and wait for pending deliveries. Choose **バックアップと復元** (backup and restore) → **バックアップを作成** (create a backup).
2. Choose a recovery password of at least 12 characters. Enter it twice in the native prompts and keep it somewhere separate from the backup.
3. Copy the entire folder shown under `.cordette-rc/backups/` to a safe place. Keep its original name. The encrypted key in `key.bin` is tied to the folder name and the RC edition.

| Created by | Folder contents | What you need to restore |
| --- | --- | --- |
| **バックアップを作成** on the management screen | `reminders.sqlite` and the encrypted storage key in `key.bin` | The original storage key on the computer or the recovery password |
| Daily backup, the `Backup` command, **バックアップ** in the Windows toolbar or the automatic copy before restore | `reminders.sqlite` | The original storage key |

Bot tokens and application preferences stay on the original computer. Have the tokens for the same bots available on the destination computer and select your preferences there.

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
2. All bots open stopped, even with resumption enabled. Cordette pauses overdue reminders and pending retries. Check Discord for posts since the backup and set the next dates for reminders you want to resume.
3. For any missing tokens, open **接続設定** → **トークンを変更** and save the token. Verify the bot and server with **接続を確認**, review channels and dates, then choose **起動する**.

## Data on this computer

The **データの保存先** field in app settings shows the fixed folder `~/.cordette-rc` under the current user's home directory. Cordette stores the theme and options such as bot resumption in `settings.json`.

The operating system stores the sign-in setting. Windows uses the `Cordette RC` value under `Software\Microsoft\Windows\CurrentVersion\Run` for the current user. Ubuntu uses `~/.config/autostart/cordette-rc.desktop` or the `autostart` directory under `XDG_CONFIG_HOME` when set.

Cordette encrypts connection aliases, each registration’s restart setting, Discord names and IDs, reminder titles, text, recipients and post IDs in `.cordette-rc/reminders.sqlite` using [AES-256-GCM](../lib/private-fields.mjs). Local record numbers, dates, weekdays, status and error categories are readable. Protect your user account, disk and backups.

Registrations and reminders stay until deleted. Cordette retains the latest 200 history entries across all registrations. Use **削除** for a single reminder or **登録解除** to remove a registration, its reminders and history. Act promptly on deletion requests. Check Discord posts, bot memberships and retained backups as well.

## Update and uninstall

**To upgrade from rc.7 to rc.8**, stop all bots, wait for pending deliveries and create a password-protected backup using **バックアップと復元**. Keep the entire backup folder. Quit Cordette. If the Windows tray icon is visible, right-click it and choose **終了**. Install rc.8 or extract the portable package into a new folder. The update keeps your preferences, reminders, history, storage key and saved tokens. Check channels and next delivery dates before starting your bots.

On Windows you can also upgrade directly from rc.6 using the [rc.8 installer](https://github.com/Cerune-Lang/Cordette/releases/download/v0.1.0-rc.8/Cordette-v0.1.0-rc.8-windows-x64.msi). To check the fix with the tray enabled, move the window, minimize it and select **開く** on the tray icon. The window returns to its previous position and size. A maximized window returns maximized.

**To return to [portable rc.7](https://github.com/Cerune-Lang/Cordette/releases/tag/v0.1.0-rc.7)**, stop all bots in rc.8 and wait for pending deliveries. If Cordette starts at sign-in, turn that option off in the installed app and save. Quit rc.8 and start portable rc.7 under the same user account. If Home appears, choose **Bot を管理**. Both versions use the same reminders and history. To return to the pre-update data as well, follow [Restore reminders and history](#restore-reminders-and-history) and select the backup you made before the upgrade. Check Discord for recent posts and review the next delivery dates before starting your bots.

**To uninstall**, turn off **ログイン時に Cordette を起動** in the installed app, save and exit Cordette. Remove **Cordette RC** from Installed apps on Windows, run `sudo apt remove cordette-rc` on Ubuntu or delete the extracted portable folder. App settings, reminders and backups remain under `.cordette-rc`. The system credential store retains saved keys and tokens. Check your recovery needs before removing unused data and credentials.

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

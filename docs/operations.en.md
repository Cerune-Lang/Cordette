# Running reminders

[日本語](operations.ja.md) · [Quick start](../README.en.md)

## Identify the running copy

The app and terminal display the version. These steps cover [v0.1.0-rc.1](../README.en.md#try-the-release-candidate). Use a dedicated test bot and pass its secrets only to the terminal running that copy.

| Launch | Storage | Setting prefix |
| --- | --- | --- |
| Development `npm start` or packaged demo | Memory until exit | Fictional bots |
| Release candidate `Live` | Home folder, `.cordette-rc` | `CORDETTE_RC_` |
| Future stable `Live` | Home folder, `.cordette` | `CORDETTE_` |

Existing data from earlier source installs stays in `.cordette`. Create fresh test reminders in the RC. The development checkout now runs the demo. Use the packaged Check and Live launchers in place of the former `npm run check-bot` and `npm run live`.

| Action | Windows (PowerShell) | Linux (terminal) |
| --- | --- | --- |
| Check access | `.\Check.cmd` | `./Check.sh` |
| Register a bot | `.\Live.cmd` | `./Live.sh` |
| Back up reminders and history | `.\Backup.cmd` | `./Backup.sh` |

## Check access before posting

Obtain permission to use the test server. Use a secret manager to provide `CORDETTE_RC_TOKEN_MINT` (bot token), `CORDETTE_RC_CHECK_GUILD` (server ID) and optionally `CORDETTE_RC_CHECK_CHANNEL` (channel ID) to the process. Run `Check`. The check uses Discord GET requests only and exits without creating a database or posting. Without a channel ID it looks for any eligible channel.

Share only the result word if you need help. Keep credentials, IDs, screens and terminal logs private.

| Result | Interpretation |
| --- | --- |
| `ready` | Found a channel with View Channel and Send Messages permissions. |
| `unavailable` | Check the channel type, ID and permissions. |
| `setup` / `authorization` | Check configuration or the bot's credentials and membership. |
| `wait` / `failed` | Allow time for rate limits or check connectivity. |

## Connect a server

1. Agree with the administrators on a channel and an opt-in role. Read the [Discord Developer Policy](https://support-dev.discord.com/hc/en-us/articles/8563934450327-Discord-Developer-Policy) and [Developer Terms](https://support-dev.discord.com/hc/en-us/articles/8562894815383-Discord-Developer-Terms-of-Service). Publish a privacy policy for your app and link to it in the Developer Portal and your server. Cover the data you collect, purpose, recipients, retention, contact and deletion process.
2. [Create your Discord app](https://docs.discord.com/developers/quick-start/getting-started). Install it with the `bot` scope and grant View Channel and Send Messages in the intended channel. The scheduler can run without Administrator or the Message Content intent.
3. Use a secret manager to generate a random 32-byte key and supply it to the process as `CORDETTE_RC_STORAGE_KEY` in 64 hexadecimal digits. Save the key securely away from the database. You need the same key on every launch. Supply the bot token in `CORDETTE_RC_TOKEN_MINT`. The alias `MINT` starts with an uppercase ASCII letter and can contain uppercase letters, digits and underscores, up to 31 characters. Give each bot its own variable. Keep secret values out of files and command history.
4. Run `Live` in an interactive terminal and open the displayed URL. Under Bot を登録 enter only the alias and the authorized server ID. Developer Mode enables Copy Server ID in Discord. You can register one bot in several servers.
5. While stopped, save a one-time reminder in a test channel. Review the message and recipients before starting the bot with 起動する. Use 投稿先を更新 after changing permissions or channels.

The console listens on `127.0.0.1`, port 47821 in live mode. Anyone who can reach the console and has its private link can manage reminders for this session. Use a trusted single-user machine and keep the port local.

## Delivery and recovery

The [scheduler](../lib/runtime.mjs) checks the oldest eligible reminder per running registration about every five seconds. Stopping or pressing Ctrl+C blocks new posts and waits for the result of any post already sent. While the computer sleeps or the process is closed, processing pauses. All registrations start stopped on restart.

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

The [runner](../lib/cerune.mjs) passes channel types, permission masks and status flags to the [Cerune app](../src/discord.ceru) in one batch on standard input. When you save a reminder and again before delivery, the length check receives two counts, the UTF-16 length of the body and the number of digits in the selected role ID. The editor limits the body to 1,950 units to leave room for the role. The adapter also checks the final 2,000-unit limit before contacting Discord. For messages containing `@`, digits become `0` and characters outside the mention syntax become `.`. Credentials and the storage key stay with the parent.

The adapter checks the number and values of replies, the end marker and successful process exit before posting. If evaluation fails, verify the dependency with `./runtime/cerune project lock --manifest Cerune.toml --allow-read . --check`. Route comparisons use synthetic data and exercise only the decisions.

## Data on this computer

Cordette stores the database in `.cordette-rc/reminders.sqlite` under the home directory. The alias, Discord names and IDs, titles, content, recipients and message IDs are [encrypted with AES-256-GCM](../lib/private-fields.mjs). A wrong key stops startup before recovery. Local record numbers, times, weekdays, status and error categories remain visible. Protect the user account, disk and backups. Bot credentials and the storage key come from the process environment. The time calculation receives three numbers.

Registrations and reminders last until deleted. The history retains the last 200 attempts across registrations including rate-limit waits. 削除 removes a reminder. To remove a registration, its reminders and history, stop the bot and choose 登録解除. Promptly delete the relevant data when retiring a bot or handling a deletion request. Manage Discord messages, server membership and backups at their respective locations. If a token leaks, regenerate it in Discord, update the secret and restart.

## Update and restore

1. Stop each bot, wait for deliveries to finish, then press Ctrl+C. Run Backup from the old folder. Save the `reminders.sqlite` file indicated by `Backup ready` somewhere private. Keep the key elsewhere. Some scheduling data is readable in the copy.
2. Keep the old app folder. Extract the new version into a new directory. Test the demo, then start Live with the existing key for an update within the same channel. This release uses database version 1 and stops before processing a newer format. Check release notes for any migration steps.
3. To roll back, exit the app and move the entire current `.cordette-rc` folder aside. Create an empty `.cordette-rc` and copy in just the pre-update `reminders.sqlite` backup. This prevents mixing in old journal files. Start Live from the old folder with the original key.
4. All bots start stopped. Compare Discord posts since the backup with the restored history. Adjust due dates for any messages already delivered before starting the bots.

## Future work

| Feature | First checks |
| --- | --- |
| Custom slash commands | Review registration changes on a test server, caller permissions and duplicate interactions. |
| Modules | Enable and stop features per server and validate settings and requested permissions. |
| Events, conditions and actions | Replay weekday and time decisions to inspect the proposed post before delivery. |
| Custom Cerune functions | Pass explicit inputs to a program that proposes a message. Compare outputs and stopping points in Paletta. Keep credentials and delivery in the worker. |

The bundled [next](../src/main.ceru) app computes the first occurrence strictly after a reference time, given a start time and weekday mask. Monday uses the low bit. A zero mask means one occurrence.

# Discord posting permissions and notification checks

[日本語](README.md) · [Cordette integration](../../src/discord.ceru)

Compute eligible posting destinations and check messages and roles for notifications. The package runs with Cerune 0.12.0 alone. It takes values from your application and returns decisions locally.

```cerune
import "pkg:discord::permissions" as p;
import "pkg:discord::messages" as msg;

fn main() -> void {
    member: = p::Member { base: p::VIEW_CHANNEL | p::SEND_MESSAGES };
    same: = p::Overwrite { deny: 0 };
    mute: = p::Overwrite { deny: p::SEND_MESSAGES };
    print(p::can_post(0, member, same, same, same));
    print(p::can_post(0, member, same, same, mute));
    print(msg::has_mention("Hello!"));
    print(msg::can_notify(false, true));
    print(msg::fits_content("Hello! 🌙", 20));
}
```

The member can post until a personal overwrite removes Send Messages. The text contains no mention. The selected ordinary role accepts notifications. The last check reserves space for one role with a 20-digit ID. The output is `true`, `false`, `false`, `true`, `true`.

From a Cordette checkout, run this example at the repository root. It uses only sample data.

```sh
cerune project run sample --manifest Cerune.toml --allow-read .
```

## Import the package

1. Copy this folder's `Cerune.toml`, `src` and `tests` into your application's `vendor/discord`. Cerune checks that every declared entry exists, including test files. Add the following table to the application's `Cerune.toml`.

```toml
[dependencies.discord]
path = "vendor/discord"
package = "discord"
version = "0.1.0"
```

2. Use the [example](../../examples/consumer.ceru) as the entry point. Projects with locked dependencies should [review and lock the dependency](https://github.com/Cerune-Lang/Cerune/tree/v0.12.0/examples/project_dependencies).
3. For a target called `sample`, run `cerune project run sample --manifest Cerune.toml --allow-read .` from your project.

To move the package as a single file, run the following command here with a fresh output path.

```sh
cerune project pack --manifest Cerune.toml --allow-read . -o discord.cerupkg
```

Put the file beside the consumer's manifest, change `path` to `"discord.cerupkg"` and add `sha256 = "<verified 64-digit hex digest>"` to the same table. The [consumer test](../../test/package.test.mjs) exercises this workflow from an empty directory.

## Prepare the inputs

| Function | Inputs and result |
| --- | --- |
| [`permissions::effective`](src/permissions.ceru) | Apply the everyone, combined role and member overwrites in that order to a regular member's base permissions. Return a `u64`. |
| `permissions::can_post` | Pass the channel type, member and three overwrites. Checks text (0) and announcement (5) channels, including owner and administrator rules. Set `restricted` for pending or timed-out members. |
| [`messages::has_mention`](src/messages.ceru) | Detects broadcast, user and role mentions. Conservatively flags `@everyone` and `@here` with different capitalization or trailing text. |
| `messages::can_notify` | Pass the everyone flag and the mentionable flag. Only an ordinary mentionable role returns true. |
| `messages::fits_content(text, role_digits)` | Checks the message length with room for an optional role mention. Pass 0 for no role and 1–20 for the number of digits in the ID. |
| `messages::fits_units(units, role_digits)` | Accepts the length in UTF-16 units so a caller can keep the original text and ID private. |

[Discord accepts up to 2,000 characters](https://docs.discord.com/developers/resources/message#create-message). The library counts UTF-16 units to match the editor. `桜` counts as one and `🌙` as two. A prefix of `<@&ID> ` uses five units plus the digits. For 20 digits the body can occupy 1 to 1,975 units. Check blank text, mention syntax and role permissions separately.

Compute the base using bitwise OR across the everyone role and assigned roles. For channel overwrites, combine assigned role allows with OR and do the same for denies. Pass those masks in an `Overwrite`. Supply the everyone and personal overwrites individually. This package represents up to 64 bits of [Discord permissions](https://docs.discord.com/developers/topics/permissions).

Before delivery, check current permissions and provide explicit [allowed mentions](https://docs.discord.com/developers/resources/message#allowed-mentions-object). Cordette's [Node.js adapter](../../adapters/discord/client.mjs) handles authentication, REST, rate limits and receipts. The Cerune package can be used without credentials or network access.

## How Cordette checks the connection

1. The [Node.js adapter](../../adapters/discord/client.mjs) calls `account(token)` to check the [bot identity](https://docs.discord.com/developers/resources/user#get-current-user) and list [servers the bot has joined](https://docs.discord.com/developers/resources/user#get-current-user-guilds) in pages of up to 200. Even with an empty list, the result includes the bot name and an [invite link](https://docs.discord.com/developers/topics/oauth2#bot-authorization-flow) requesting View Channel and Send Messages.
2. After the user selects a server, `inspect(token, guildId)` applies `permissions::can_post` to the text and announcement channels returned by Discord. It lists available destinations in `channels` and rejected ones in `deniedChannels`. If a channel is missing from both lists, ask an administrator to check the bot’s [View Channel permission](https://docs.discord.com/developers/topics/permissions#implicit-permissions).
3. Cordette calls `discover(token, guildId)` when you refresh the destination list and again before sending a message. The adapter handles the token and passes numeric permissions and channel types to Cerune.

## Run the package tests

```sh
cerune project check --manifest Cerune.toml --allow-read .
cerune project test --manifest Cerune.toml --tests Cerune.test.toml --allow-read .
```

# Developing Cordette

[日本語](development.ja.md) · [Getting started](../README.en.md) · [Schedule calculations](../src/schedule.ceru)

## Check Discord posting permissions in Cerune

Use the [Discord package](../packages/discord/README.en.md) in other Cerune projects. The [example](../examples/consumer.ceru) checks channel permissions, mentions and message length without a bot account. Run it from the repository root with just Cerune 0.12.0.

```sh
cerune project run sample --manifest Cerune.toml --allow-read .
```

The first two lines show `true` for a channel that allows posting and `false` after a member overwrite denies it. The last three lines check for mentions, permission to notify a role and room for the message.

| Task | Code |
| --- | --- |
| Switching between Home and bot management on Windows | [Cerune decision](../src/desktop.ceru) and [Windows dialog and startup](../windows/Cordette.cs) |
| Check posting permissions, roles and mentions | [permissions](../packages/discord/src/permissions.ceru) and [messages](../packages/discord/src/messages.ceru) |
| Submit a batch of checks | [Cerune app](../src/discord.ceru) and [caller](../lib/discord.mjs) |
| Contact Discord and enforce rate limits | [Node.js adapter](../adapters/discord/client.mjs) |

## Development

Before switching screens, the Windows app passes the current screen, requested action and a readiness label to [desktop](../src/desktop.ceru). This example requests bot management from Home. The result, `confirm-live`, tells the app to ask for confirmation. You can try it with these three labels alone.

```sh
cerune project run desktop --manifest Cerune.toml --allow-read . --route vm -- home live ready
```

On Windows, [start the demo from a development build of Cerune](../experiments/desktop-session/README.en.md) to compare restart and shutdown across four routes.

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

[Calendar tests](../Cerune.test.toml) run on HIR, MIR, SSA and the VM. The [weekly checks](../tests/schedule.ceru) cover all 128 selections including one-time reminders across leap day, New Year and the last week of 2099. [Local HTTP](../test/http.test.mjs), [permissions and rate limits](../test/discord.test.mjs) and [recovery](../test/runtime.test.mjs) use test responses and temporary data.

Run `node scripts/check-resume-ui.mjs` for the [restart controls test](../scripts/check-resume-ui.mjs). It uses a temporary Chrome profile to cancel a queued restart and an active check, then verifies that editing is available again. Pass the path to Chrome as an argument if the executable is named differently from `google-chrome`.

This first version focuses on reminders. See the [development plan](operations.en.md#future-work) for commands, modules and workflows.

[Distribution checks](../scripts/bundle.py) assemble committed files and [pinned runtimes](../scripts/runtimes.json), then compare scheduling, posting checks and an independent consumer on four routes after extraction. The tests also check detection of a modified library, opening and closing the demo from Home, and recovery. With Git and Python 3.12 or later on Windows or Linux x64, commit your changes and run `python scripts/bundle.py --installer`. Windows uses the .NET Framework C# compiler and Ubuntu uses dpkg-deb. Packages go to `target/dist/<commit>`.

### Try new standard constants

Use a [Cerune build with standard constants](https://github.com/Cerune-Lang/Cerune/issues/657), Git and Python 3.12 or later. With sibling Cordette and Cerune checkouts and the released Cerune 0.12.0 on PATH, run the following command.

```sh
python scripts/standard_constants.py ../Cerune/target/debug/cerune
```

Append `.exe` on Windows. Use `--release <executable>` to specify the released compiler. The [script](../scripts/standard_constants.py) tests a temporary copy of the current commit on four routes using both compilers.

It then repeats the tests with the development compiler, using `std:time::units` for minute conversion and `std:num::limits` and `std:ascii` for message checks. Each route must use the changed sources and match the original expectations for output and termination. Cordette keeps the 24-hour day assumption for UTC and JST.

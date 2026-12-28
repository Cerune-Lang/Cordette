# Start and stop the desktop demo from Cerune

[日本語](README.md)

In RC4, [Cordette.exe](../../windows/Cordette.cs) opens Home on Windows. Choose **デモを試す** to load fictional bots and reminders. In this experiment, a [Cerune app](src/demo.ceru) sends `DEMO` to start the demo directly. The [test driver](../../scripts/smoke.mjs) reads the fictional reminders and requests a restart.

## Run on Windows

1. Download the [RC3 Windows ZIP](https://github.com/Cerune-Lang/Cordette/releases/tag/v0.1.0-rc.3). Check it against `SHA256SUMS` on the same page and extract it under `target`.
2. Build [Cerune with child process startup notifications](https://github.com/Cerune-Lang/Cerune/pull/661). The example uses a sibling Cerune checkout built with `cargo build --locked --bin cerune`.
3. From the Cordette root, run the following in PowerShell.

```powershell
$kit = 'target/Cordette-v0.1.0-rc.3-windows-x64'
& "$kit/runtime/node.exe" scripts/smoke.mjs $kit --session ../Cerune/target/debug/cerune.exe
```

The example uses the published RC3 kit, so the driver skips the Home checks and tests the demo. It then starts the demo twice per route. Look for `Verified demo restart and shutdown` for HIR, MIR, SSA and VM, followed by `Cordette demo smoke check passed.`

## Also run the saved IR and VM programs

With a development build of Cerune that supports child process notifications in IR 59 and VM 52, append `--include-images` to add `saved-ir` and `saved-vm` to the four routes. Use the same `$kit` as above.

```powershell
& "$kit/runtime/node.exe" scripts/smoke.mjs $kit --session ../Cerune/target/debug/cerune.exe --include-images
```

The driver uses `project build` to save IR and VM images with the demo source in a temporary directory. At launch, it passes the same project permissions and demo-only process configuration to `run-image`. The `--allow-stdin` option lets the program receive the start and restart commands and detect EOF. The driver removes the temporary directory when the test ends.

## Checks for each route

| Action | Expected result |
| --- | --- |
| The app writes `DEMO` and LF, then waits for the first line | The loopback address arrives within 20 seconds in at most 80 bytes including LF |
| The driver queries the server | 403 without a key. The current key returns 200, two fictional bots and four reminders |
| The driver requests a restart | The app closes stdin and collects exit code 0 and the output. The next server rejects the old key |
| The driver closes its input | The app finishes collecting the second server |

[The project permits](Cerune.permissions.toml) a single target named `demo`. The driver registers the extracted Node.js executable and passes only Windows system directory variables. The address contains an ephemeral key. Use the command above so the driver keeps it on private pipes. Logs show the route, launch number, termination request flag and check results. The test stops before launch if `NODE_DEBUG` or `NODE_DEBUG_NATIVE` is set because Node.js debugging can expose traffic.

Windows may request termination of a job after its direct child exits with code 0. The driver records the `termination_requested` flag for each run. The [receipt check](src/receipt.ceru) requires a successful run, exit code 0 and matching reports of complete cleanup. It verifies that the child accepted five input bytes, returned exactly the notification line and wrote zero bytes to stderr.

Run the [synthetic cases](tests/receipt.ceru) from this folder with Cerune 0.12.0. The four routes check successful cleanup with either flag, mismatched reports, incomplete cleanup and other failures.

```shell
cerune project test --manifest Cerune.toml --tests Cerune.test.toml --allow-read .
```

Each server has a 30-second lifetime limit. Long-running operation, live credentials and the window remain with the release app. The kit uses Cerune 0.12.0 for scheduling. The development compiler runs this experiment.

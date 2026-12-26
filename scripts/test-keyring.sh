#!/usr/bin/env bash
# Start a private bus and keyring before importing the packaged credential adapter.
set -euo pipefail
app=$(realpath -e -- "${1:?supply the extracted or installed Cordette directory}")
umask 077
home=$(mktemp -d /tmp/cordette-keyring.XXXXXXXX)
trap 'rm -rf -- "$home"' EXIT
mkdir "$home/run" "$home/run/keyring"

env -i PATH=/usr/bin:/bin LANG=C.UTF-8 HOME="$home" XDG_RUNTIME_DIR="$home/run" \
  XDG_DATA_HOME="$home/data" XDG_CONFIG_HOME="$home/config" XDG_CACHE_HOME="$home/cache" \
  dbus-run-session -- bash -euo pipefail -s -- "$app" <<'SESSION'
app=$1
# The password goes only to the daemon. No display or login keyring is inherited.
head -c 32 /dev/urandom | base64 | tr -d '\n' | \
  gnome-keyring-daemon --foreground --unlock --components=secrets \
    --control-directory="$XDG_RUNTIME_DIR/keyring" >/dev/null &
daemon=$!
trap 'kill "$daemon" 2>/dev/null || true; wait "$daemon" || true' EXIT
gdbus wait --session --timeout 15 org.freedesktop.secrets
kill -0 "$daemon"

"$app/runtime/node" --input-type=module - "$app" <<'NODE'
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const path = join(process.argv[2], 'lib', 'vault.mjs');
const { systemVault } = await import(pathToFileURL(path).href);
const vault = systemVault();
const slot = 'token-CI_' + randomBytes(14).toString('hex').toUpperCase();
function check(condition, stage) {
  if (!condition) throw new Error('Secret Service check failed at ' + stage);
}
check(await vault.get(slot) === null, 'empty keyring');
try {
  for (const stage of ['create', 'update']) {
    const value = randomBytes(32).toString('hex');
    await vault.put(slot, value);
    check(await vault.get(slot) === value, stage);
  }
} finally {
  await vault.delete(slot);
}
check(await vault.get(slot) === null, 'delete');
await vault.delete(slot);

// A missing bus must be distinguishable from an empty keyring.
process.env.DBUS_SESSION_BUS_ADDRESS = 'unix:path=' + join(process.env.XDG_RUNTIME_DIR, 'absent');
for (const operation of ['get', 'put', 'delete']) {
  let unavailable = false;
  try { await vault[operation](slot, randomBytes(32).toString('hex')); }
  catch (error) { unavailable = error.publicCode === 'vault-unavailable'; }
  check(unavailable, 'disconnected bus ' + operation);
}
console.log('Secret Service create, read, update, delete and unavailable checks passed.');
NODE
SESSION

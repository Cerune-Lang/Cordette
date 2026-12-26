import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pkg from '../package.json' with { type: 'json' };

// Only the packager adds the source revision. Choose paths and variable names
// together so a preview cannot fall back to a daily database or bot.
export function edition(info) {
  if (!Object.hasOwn(info, 'revision')) return { label: 'dev' };
  if (!/^[a-f0-9]{40}$/.test(info.revision) ||
      !/^\d+\.\d+\.\d+(-rc\.\d+)?$/.test(info.version)) throw new Error('Invalid build');
  const rc = info.version.includes('-rc.');
  return {
    label: 'v' + info.version,
    prefix: rc ? 'CORDETTE_RC_' : 'CORDETTE_',
    folder: rc ? '.cordette-rc' : '.cordette'
  };
}

export const build = edition(pkg);
export const compiler = build.prefix
  ? fileURLToPath(new URL('../runtime/' + (process.platform === 'win32' ? 'cerune.exe' : 'cerune'), import.meta.url))
  : process.env.CERUNE_BIN || 'cerune';

export function installed() {
  if (!build.prefix) {
    console.error('Use the packaged Cordette app for Discord. The development checkout supports the offline demo.');
    process.exit(2);
  }
  return {
    dir: join(homedir(),build.folder),
    setting: name => process.env[build.prefix + name]
  };
}

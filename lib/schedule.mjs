import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const root = fileURLToPath(new URL('../', import.meta.url));
const execute = promisify(execFile);

export function problem(publicCode) {
  return Object.assign(new Error(publicCode), { publicCode });
}

// The compiler sees three numbers. Bot credentials never enter the child environment.
export async function nextMinute(after, start, days) {
  const env = {};
  for (const key of ['PATH', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'TMPDIR']) {
    if (process.env[key]) env[key] = process.env[key];
  }
  try {
    const { stdout } = await execute(process.env.CERUNE_BIN || 'cerune', [
      'project', 'run', 'next', '--manifest', 'Cerune.toml', '--allow-read', '.',
      '--route', 'vm', '--', String(after), String(start), String(days)
    ], { cwd: root, env, windowsHide: true, timeout: 15000, maxBuffer: 4096 });
    const value = stdout.trim();
    if (/^-?\d+$/.test(value)) {
      const minute = Number(value);
      if (minute === -1) return null;
      if (minute > after && minute >= start && minute <= 68374079) return minute;
    }
  } catch {
    // Suppress child diagnostics, which can contain paths and local settings.
  }
  throw problem('scheduler-unavailable');
}

// Use a fixed-offset wall clock for the first release. UTC and JST have no DST transitions.
export function localMinute(text) {
  if (typeof text !== 'string' || !/^20\d\d-\d\d-\d\dT\d\d:\d\d$/.test(text)) {
    throw problem('invalid-date');
  }
  const ms = Date.parse(text + ':00Z');
  if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0,16) !== text) {
    throw problem('invalid-date');
  }
  return ms / 60000;
}

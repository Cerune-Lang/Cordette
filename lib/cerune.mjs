import { compiler } from './edition.mjs';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const root = fileURLToPath(new URL('../', import.meta.url));
const execute = promisify(execFile);

// Only public project files and a small set of system variables reach Cerune.
export async function runProject(target, args = [], input = '') {
  const env = {};
  for (const key of ['PATH', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'TMPDIR']) {
    if (process.env[key]) env[key] = process.env[key];
  }
  const child = execute(compiler, [
    'project', 'run', target, '--manifest', 'Cerune.toml', '--allow-read', '.',
    '--route', 'vm', '--', ...args
  ], { cwd: root, env, windowsHide: true, timeout: 15000, maxBuffer: 64 * 1024 });
  // An early exit may close the pipe while the parent is still writing.
  let broken = false;
  child.child.stdin.on('error', () => { broken = true; });
  // The scheduler reads its arguments and can exit before an empty write lands.
  if (input === '') child.child.stdin.end();
  else child.child.stdin.end(input);
  const { stdout, stderr } = await child;
  if (broken || stderr) throw new Error('project-run-failed');
  return stdout;
}

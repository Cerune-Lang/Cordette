// Exercise the experiment with a pipe-only child. Never start a Cordette server.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

assert.equal(process.platform, 'win32');
assert.equal(process.argv.length, 3, 'Pass the path to a development build of Cerune.');
const compiler = resolve(process.argv[2]);
const env = { SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR };
const home = mkdtempSync(join(tmpdir(), 'cordette-session-check-'));
const config = join(home, 'demo.json');
const url = 'http://127.0.0.1:12345/#' + 'a'.repeat(43);

function run(args, input = '') {
  const result = spawnSync(compiler, args, {
    cwd: import.meta.dirname, input, env, windowsHide: true, timeout: 45000, encoding: 'utf8',
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, '');
  return result.stdout;
}

try {
  writeFileSync(config, JSON.stringify({
    schema: 'cerune-process-v1', platform: 'windows',
    limits: { arguments: 2, argument_bytes: 64, stdin_bytes: 5, output_bytes: 4224,
      timeout_ms: 30000, cleanup_timeout_ms: 5000 },
    transfer_bytes: 32768,
    targets: [{ name: 'demo', executable: process.execPath, directory: home,
      environment: Object.entries(env) }],
  }));
  const project = ['--manifest', 'Cerune.toml', '--allow-read', '.'];
  const routes = ['hir', 'mir', 'ssa', 'vm'].map(route => [route, [
    'project', 'run', 'demo', ...project, '--route', route,
  ]]);
  for (const format of ['ir', 'vm']) {
    const image = join(home, 'demo.' + format);
    run(['project', 'build', format, 'demo', ...project, '--include-sources', '-o', image]);
    routes.push(['saved-' + format, [
      'run-image', format, image, '--allow-stdin', '--manifest', 'Cerune.toml', '--target', 'demo',
    ]]);
  }
  for (const [route, args] of routes) {
    for (const [name, line] of [
      ['valid', url + '\r\n'], ['early', url + '\n'], ['utf8', Buffer.from([0xff, 10])], ['address', 'no address\n'],
      ['port', url.replace('12345', '65536') + '\n'], ['fragment', url + '!\n'],
      ['character', url.slice(0, -1) + '!\n'], ['eof', 'missing line terminator'],
    ]) {
      const bytes = Array.from(Buffer.from(line));
      // In the EOF case, exit before writing LF. Otherwise wait for the parent to close stdin.
      writeFileSync(join(home, 'server.mjs'),
        "process.stdin.once('data', () => process.stdout.write(Buffer.from(" +
        JSON.stringify(bytes) + "))); process.stdin.resume();\n" +
        (name === 'eof' ? "process.stdin.once('data', () => process.stdin.destroy());\n" : ''));
      const trace = join(home, route + '-' + name + '.jsonl');
      const runArgs = [...args, '--permissions-sha256',
        '3d409c10a94f2c3e58eaabe84df6e7926077674214f0a8a19ca7b01b35437d34',
        '--process-config', config];
      const input = name === 'early' ? 'demo-test\n' : 'demo-test\nrestart\n';
      const stdout = run([...runArgs, '--trace', trace], input);
      const valid = name === 'valid';
      if (valid) {
        const lines = stdout.split('\n');
        assert.deepEqual([lines[0], lines[2], ...lines.slice(4)], [url, url, 'closed', '']);
        for (const flag of [lines[1], lines[3]]) assert.match(flag, /^(true|false)$/);
      } else assert.equal(stdout, name === 'early' ? url + '\n' : '');
      // The Windows job cleanup flag may vary, even for a clean exit.
      if (!valid) assert.equal(run(runArgs, input), stdout);
      const tasks = readFileSync(trace, 'utf8').trim().split('\n').map(JSON.parse)
        .filter(event => event.event === 'task');
      const ids = new Set(tasks.map(event => event.ticket));
      assert.equal(ids.size, valid ? 2 : 1);
      for (const id of ids) {
        const events = tasks.filter(event => event.ticket === id);
        assert.deepEqual(events.map(event => event.operation), [
          'session.start', 'session.wait_line', 'session.close_stdin',
          ...(valid || name === 'early' ? [] : ['process.cancel']), 'process.wait', 'process.status', 'process.take',
        ], route + ' ' + name);
        assert.equal(events.at(-1).discarded, false);
        assert.ok(['Ready', 'Cancelled'].includes(events.at(-1).state));
      }
    }
    console.log(route + ' verified explicit collection after restart and invalid notifications.');
  }
} finally {
  rmSync(home, { recursive: true, force: true, maxRetries: 3 });
}

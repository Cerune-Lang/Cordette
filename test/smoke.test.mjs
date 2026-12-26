import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const smoke = fileURLToPath(new URL('../scripts/smoke.mjs', import.meta.url));

test('the demo test rejects Node debug output before opening a kit', () => {
  for (const name of ['NODE_DEBUG', 'NODE_DEBUG_NATIVE']) {
    const env = { [name]: 'stream,http' };
    for (const key of ['SystemRoot', 'WINDIR']) if (process.env[key]) env[key] = process.env[key];
    const out = spawnSync(process.execPath, [smoke, 'no-such-kit'], {
      env, encoding: 'utf8', windowsHide: true, timeout: 10000,
    });
    assert.equal(out.status, 1);
    assert.match(out.stderr, /failed at Node debug settings/);
    assert.equal(out.stdout, '');
  }
});

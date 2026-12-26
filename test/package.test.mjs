import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

function runConsumer(t, prepare) {
  const cwd = mkdtempSync(join(tmpdir(),'discord-consumer-'));
  t.after(() => rmSync(cwd,{recursive:true,force:true}));
  const bin = process.env.CERUNE_BIN || 'cerune';
  const env = Object.fromEntries(Object.entries(process.env)
    .filter(([key]) => /^(path|systemroot|windir|temp|tmp|tmpdir)$/i.test(key)));
  const options = {encoding:'utf8',env,windowsHide:true,timeout:30000};
  const dependency = prepare(cwd, bin, options);
  mkdirSync(join(cwd,'src'));
  copyFileSync('examples/consumer.ceru',join(cwd,'src','main.ceru'));
  writeFileSync(join(cwd,'Cerune.toml'),`schema = 1
[project]
name = "consumer"
[sources]
roots = ["src"]
[dependencies.discord]
${dependency}
package = "discord"
version = "0.1.0"
[targets.sample]
kind = "application"
entry = "src/main.ceru"
`);
  for (const route of ['hir','mir','ssa','vm']) {
    const text = execFileSync(bin,['project','run','sample','--manifest','Cerune.toml',
      '--allow-read','.','--route',route],{...options,cwd});
    assert.equal(text,'true\nfalse\nfalse\ntrue\ntrue\n');
  }
}

test('a fresh project uses the library sources without the Cordette app', t => {
  runConsumer(t, cwd => {
    const dir = join(cwd, 'vendor', 'discord');
    mkdirSync(join(dir, 'src'), { recursive: true });
    mkdirSync(join(dir, 'tests'));
    for (const file of [
      'Cerune.toml', 'src/messages.ceru', 'src/permissions.ceru',
      'tests/messages.ceru', 'tests/permissions.ceru'
    ]) {
      copyFileSync(join('packages', 'discord', file), join(dir, file));
    }
    return 'path = "vendor/discord"';
  });
});

test('a fresh project can use just the packed library and Cerune', t => {
  runConsumer(t, (cwd, bin, options) => {
    const pkg = join(cwd, 'discord.cerupkg');
    execFileSync(bin, ['project', 'pack', '--manifest', 'packages/discord/Cerune.toml',
      '--allow-read', 'packages/discord', '-o', pkg], options);
    const bytes = readFileSync(pkg);
    const hash = createHash('sha256').update(bytes).digest('hex');
    assert.doesNotMatch(bytes.toString(), /CORDETTE_|\.mjs|tests\/|src\/schedule/);
    return `path = "discord.cerupkg"\nsha256 = "${hash}"`;
  });
});

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

test('a fresh project can use just the packed library and Cerune', t => {
  const cwd = mkdtempSync(join(tmpdir(),'discord-consumer-'));
  t.after(() => rmSync(cwd,{recursive:true,force:true}));
  const bin = process.env.CERUNE_BIN || 'cerune';
  const env = Object.fromEntries(Object.entries(process.env)
    .filter(([key]) => /^(path|systemroot|windir|temp|tmp|tmpdir)$/i.test(key)));
  const options = {encoding:'utf8',env,windowsHide:true,timeout:30000};
  const pkg = join(cwd,'discord.cerupkg');
  execFileSync(bin,['project','pack','--manifest','packages/discord/Cerune.toml',
    '--allow-read','packages/discord','-o',pkg],options);
  const bytes = readFileSync(pkg);
  const hash = createHash('sha256').update(bytes).digest('hex');
  assert.doesNotMatch(bytes.toString(),/CORDETTE_|\.mjs|tests\/|src\/schedule/);
  mkdirSync(join(cwd,'src'));
  copyFileSync('examples/consumer.ceru',join(cwd,'src','main.ceru'));
  writeFileSync(join(cwd,'Cerune.toml'),`schema = 1
[project]
name = "consumer"
[sources]
roots = ["src"]
[dependencies.discord]
path = "discord.cerupkg"
package = "discord"
version = "0.1.0"
sha256 = "${hash}"
[targets.sample]
kind = "application"
entry = "src/main.ceru"
`);
  for (const route of ['hir','mir','ssa','vm']) {
    const text = execFileSync(bin,['project','run','sample','--manifest','Cerune.toml',
      '--allow-read','.','--route',route],{...options,cwd});
    assert.equal(text,'true\nfalse\nfalse\ntrue\ntrue\n');
  }
});

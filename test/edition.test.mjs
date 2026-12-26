import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build, edition } from '../lib/edition.mjs';

test('source checkout runs only the offline demo', t => {
  assert.deepEqual(build,{label:'dev'});
  const home = mkdtempSync(join(tmpdir(),'cordette-dev-'));
  t.after(() => rmSync(home,{recursive:true,force:true}));
  const env = {HOME:home,USERPROFILE:home,PATH:'',TEMP:home,TMP:home,
    CORDETTE_TOKEN_MINT:'unused',CORDETTE_RC_TOKEN_MINT:'unused'};
  for (const key of ['SystemRoot','WINDIR']) {
    if (process.env[key]) env[key]=process.env[key];
  }
  for (const args of [['server.mjs','--live'],['check-bot.mjs'],['backup.mjs']]) {
    const r=spawnSync(process.execPath,args,{env,encoding:'utf8',windowsHide:true,timeout:15000});
    assert.equal(r.status,2);
    assert.equal(r.stdout,'');
    assert.match(r.stderr,/offline demo/);
    assert.doesNotMatch(r.stderr,/unused/);
  }
  assert.deepEqual(readdirSync(home),[]);
});

test('a broken build identifier cannot silently select daily settings', () => {
  assert.throws(()=>edition({revision:'',version:'0.1.0'}));
  assert.throws(()=>edition({revision:'1'.repeat(40),version:'0.1.0-preview'}));
});

// Only the installed Node worker calls an OS vault. Secret values travel on
// anonymous pipes, never on a command line, in an URL or through the web page.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { build } from './edition.mjs';
import { problem } from './schedule.mjs';

const denied = () => problem('vault-unavailable');
function invoke(executable, args, input = '', prompt = false) {
  const env = {};
  for (const key of ['WINDIR','SystemRoot','USERPROFILE','LOCALAPPDATA','TEMP','TMP','LANG','LC_ALL',
    'HOME','DBUS_SESSION_BUS_ADDRESS','XDG_RUNTIME_DIR','DISPLAY','WAYLAND_DISPLAY','XAUTHORITY']) {
    if (process.env[key]) env[key]=process.env[key];
  }
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, { windowsHide:!prompt, env, stdio:['pipe','pipe','pipe'] });
    const chunks = [];
    let bytes=0, diagnostic=false, failed=false;
    const terminate = () => { failed=true; child.kill(); };
    const timer = setTimeout(terminate, 120000);
    child.on('error', () => { failed=true; });
    child.stdin.on('error', () => { failed=true; });
    child.stderr.on('data', () => { diagnostic=true; });
    child.stdout.on('data', chunk => {
      bytes+=chunk.length;
      if (bytes>16384) terminate();
      else chunks.push(chunk);
    });
    child.on('close', code => {
      clearTimeout(timer);
      if (failed || code===null) reject(denied());
      else resolve({code, diagnostic, output:Buffer.concat(chunks).toString('utf8')});
      for (const chunk of chunks) chunk.fill(0);
    });
    child.stdin.end(input);
  });
}

const titles = {
  storage:'以前の保存用の鍵（16進数64桁）',
  passphrase:'バックアップのパスワード（12文字以上）',
  confirm:'パスワードをもう一度入力',
};
async function linux(edition, op, slot, value) {
  if (op==='prompt') {
    const title=titles[slot] || 'Discord Bot トークン';
    const r=await invoke('/usr/bin/zenity',['--password','--title=Cordette '+edition+' · '+title]);
    if (r.code===1 && !r.diagnostic) throw problem('cancelled');
    if (r.code!==0) throw denied();
    return r.output.replace(/\r?\n$/,'');
  }
  const attrs=['application','Cordette','edition',edition,'slot',slot];
  const args=op==='get' ? ['lookup'] : op==='delete' ? ['clear'] :
    ['store','--label=Cordette '+edition+(slot==='storage'?' · Storage':' · Discord Bot')];
  const r=await invoke('/usr/bin/secret-tool',[...args,...attrs],value);
  if (op==='get' && r.code===1 && !r.diagnostic && !r.output) return null;
  if (r.code!==0) throw denied();
  return op==='get' ? r.output : null;
}

async function windows(edition, op, slot, value) {
  const file=fileURLToPath(new URL('../runtime/Cordette.Vault.exe',import.meta.url));
  const r=await invoke(file,[],JSON.stringify({op,edition,slot,value})+'\n',op==='prompt');
  if (r.code!==0 || r.diagnostic) throw denied();
  const result=JSON.parse(r.output);
  if (result?.ok!==true) throw result?.error==='cancelled' ? problem('cancelled') : denied();
  return result.value ?? null;
}

export function systemVault() {
  if (!build.prefix || !['win32','linux'].includes(process.platform)) throw denied();
  const edition=build.prefix==='CORDETTE_RC_' ? 'rc' : 'stable';
  const call=process.platform==='win32' ? windows : linux;
  const execute=async (op,slot,value)=>{
    if (!/^(storage|token-[A-Z][A-Z_0-9]{0,30})$/.test(slot) &&
        !(op==='prompt' && ['new-token','passphrase','confirm'].includes(slot))) throw denied();
    try {
      const result=await call(edition,op,slot,value);
      if (op==='prompt' && !result) throw problem('cancelled');
      if (result!==null && typeof result!=='string') throw denied();
      return result;
    } catch (e) {
      throw e?.publicCode==='cancelled' ? problem('cancelled') : denied();
    }
  };
  return {
    get:slot=>execute('get',slot),
    prompt:slot=>execute('prompt',slot),
    put:async (slot,value)=>{
      if (!value || typeof value!=='string' || /[\r\n\0]/.test(value)) throw denied();
      await execute('put',slot,value);
      if (await execute('get',slot)!==value) throw denied();
    },
    delete:async slot=>{
      if (await execute('get',slot)===null) return;
      await execute('delete',slot);
      if (await execute('get',slot)!==null) throw denied();
    }
  };
}

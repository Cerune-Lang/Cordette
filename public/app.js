'use strict';
const $ = id => document.getElementById(id);
let session = location.hash.slice(1);
history.replaceState(null,'','/');
try {
  if (session) sessionStorage.setItem('session',session);
  else session=sessionStorage.getItem('session');
} catch {
  // A browser blocking storage can still use the launch URL for this page.
}
let state, current, tab = 'plans', day = '', month, editing, mask, toast;
const pending = new Set();
let generation=0, resync=false, startingBot;
const weekdays = [...'月火水木金土日'];
const errors = {
  'invalid-settings':'アプリ設定の組み合わせを確認してください。トレイでの起動や常駐にはアイコンの表示が必要です。',
  'settings-unavailable':'アプリ設定を読み書きできません。保存先のアクセス権と空き容量を確認してください。',
  'settings-damaged':'アプリ設定を読み取れません。「アプリ設定」で「初期値に戻す」を選ぶと、予約やトークンを残して設定を作り直せます。',
  'settings-changed':'アプリ設定が更新されました。設定画面を開き直してください。同じ案内が続く場合は Cordette を再起動してください。',
  'startup-unavailable':'ログイン時の起動設定を確認できません。インストール先と OS の自動起動設定を確認してください。',
  'resume-failed':'再開時に確認が必要な Bot または投稿があります。「送信履歴」と Discord の投稿を照らし合わせ、停止中の Bot は「接続設定」で投稿権限を確認してください。',
  'manager-unavailable':'管理画面を開けません。ほかの Cordette が開いていれば終了してください。',
  'invalid-storage-key':'元の鍵が必要です。以前の保存用鍵を入力するか、バックアップから鍵を復元してください。',
  'damaged-storage':'予約データを読み取れません。アプリを終了してデータを退避し、バックアップから復旧してください。',
  'vault-unavailable':'資格情報ストアを開けません。OS へのサインインとキーリングのロックを確認してください。',
  'expired-setup':'2分が過ぎました。接続をもう一度確認してください。',
  'already-connected':'登録済みの Bot です。「接続設定」からサーバーの追加やトークンの変更ができます。',
  'weak-passphrase':'空白だけを避け、12文字以上のパスワードを設定してください。',
  'passphrase-mismatch':'パスワードが一致しません。もう一度入力してください。',
  'backup-key-failed':'パスワード、バックアップの鍵、フォルダー名を確認してください。',
  'backup-unavailable':'バックアップを確認できません。保存先と空き容量を確認してください。',
  'restore-failed':'復元に失敗しました。以前の予約を確認してください。',
  'cancelled':'入力をキャンセルしました。',
  'stopped':'停止を受け付けました。',
  'invalid-bot':'この Bot の登録は解除されました。一覧を確認してください。',
  'stop-before-removal':'対象の Bot を停止し、処理が終わってからもう一度お試しください。',
  'invalid-key':'接続名は半角英大文字で始め、英大文字・数字・_ を使用してください。',
  'invalid-guild':'サーバー ID を確認してください。','invalid-title':'予約名を入力してください。',
  'invalid-date':'日時と繰り返しの指定を確認してください。','past':'次の投稿は未来の時刻に設定してください。',
  'invalid-channel':'投稿できるチャンネルを選択してください。','invalid-role':'通知できるロールを選択してください。',
  'invalid-content':'本文を確認してください。通知先は本文に書かずロールを選択します。',
  'already-registered':'登録済みの組み合わせです。','token-unavailable':'端末側の接続名を確認してください。',
  'invalid-token':'端末側の Bot 設定を確認してください。','identity-changed':'登録時と異なる Bot です。',
  'invalid-session':'起動した端末に表示された URL から開き直してください。',
  'unauthorized':'Bot の認証情報を確認してください。','forbidden':'Bot がサーバーに参加しているか、権限も確認してください。',
  'rate-limited':'Discord の利用制限に達しました。少し待ってからもう一度操作してください。','stale':'予約に新しい変更があります。一覧から開き直してください。',
  'policy-unavailable':'投稿先の判定に失敗しました。Cerune の設定とライブラリの版を確認してください。',
  'scheduler-unavailable':'時刻を計算できません。Cerune の設定を確認してください。',
  'busy':'処理中です。少し待ってからやり直してください。','network':'Discord に接続できませんでした。',
  'interrupted':'送信中に終了しました。','timeout':'通信の時間上限に達しました。',
  'channel-unavailable':'チャンネルまたは権限を確認してください。','role-unavailable':'ロールを確認してください。'
};
function errorText(code) {
  if (state?.managed && ['unauthorized','invalid-token','token-unavailable'].includes(code)) {
    return 'トークンを確認してください。失効した場合は Discord Developer Portal で再発行し、「トークンを変更」で保存してください。';
  }
  return errors[code] || '処理に失敗しました。接続と設定を確認してください。';
}
const node = (tag,text,cls) => {
  const n = document.createElement(tag);
  if (text != null) n.textContent = text;
  if (cls) n.className = cls;
  return n;
};
const button = (text,click,cls) => {
  const b = node('button',text,cls);
  b.type = 'button';
  b.onclick = click;
  return b;
};
const localTime = (epoch,offset=540) => new Date(epoch + offset*60000).toJSON();
const iso = (epoch,offset) => localTime(epoch,offset).slice(0,16);
const date = epoch => iso(epoch).slice(0,10);
const stamp = (epoch,seconds=false) => localTime(epoch)?.slice(5,seconds?19:16).replace('-', '/').replace('T',' ');
function retryTime(epoch) {
  const at=stamp(epoch,true);
  return at ? '次の確認は '+at+' JST 以降' : '';
}
function repeat({days,start,offset}) {
  if (days===0) return '一度だけ';
  if (days===127) return '毎日';
  // Cards and calendar dates use JST. The editor keeps the saved local days.
  const tomorrow=start%1440 + 540 - offset >= 1440;
  const mask=tomorrow ? (days<<1 & 127) | (days>>6) : days;
  return '毎週 ' + weekdays.filter((_,i) => mask & 1<<i).join('・');
}
const bot = () => state.bots.find(b => b.id===current);
function labelFor(items, item) {
  const showId=!state.demo || items.some(other=>other.id!==item.id && other.name===item.name);
  return showId ? item.name+' ('+item.id+')' : item.name;
}
function destination(items,id) {
  const item=items.find(a=>a.id===id);
  return item ? labelFor(items,item) : '要確認 ('+id+')';
}
const channel = id => destination(bot().channels,id);
const account = b => state.demo ? b.guild.name+' · '+b.bot.name
  : b.guild.name+' ('+b.guild.id+') · '+b.bot.name+' ('+b.bot.id+')';
const canStop = b => !!b && (b.active || !!b.resuming || b.id===startingBot);
const stoppingBot = id => [...pending].some(p=>p.op==='stop' && p.bot===id);
const list = () => state[tab==='plans' ? 'reminders' : 'history'].filter(r=>r.bot===current);
function note(t) {
  clearTimeout(toast);
  $('notice').textContent = t;
  toast = setTimeout(() => $('notice').textContent='',3500);
}
async function api(body) {
  const res = await fetch(body ? '/api/manage' : '/api/state', {
    method:body ? 'POST':'GET',mode:'same-origin',cache:'no-store',redirect:'error',
    headers:{'X-Cordette-Session':session || '',...(body ? {'Content-Type':'application/json'} : {})},
    body:body ? JSON.stringify(state?.managed ? {...body,epoch:state.epoch} : body) : undefined
  });
  const value = await res.json();
  if (!res.ok) throw new Error(value.error);
  return value;
}
async function change(body,msg,modal) {
  if (pending.size && body.op!=='stop') return note(errors.busy);
  if (body.op==='stop' && stoppingBot(body.bot)) return;
  // A stop may overtake discovery. Only the latest response can update the
  // display. Once both have finished, fetch what the scheduler actually kept.
  if (pending.size) resync=true;
  const ticket=++generation;
  pending.add(body);
  if (body.op==='start') startingBot=body.bot;
  render();
  const warning = modal?.querySelector('.warning');
  if (warning) warning.textContent='';
  try {
    const updated=await api(body);
    if (ticket!==generation) return;
    applyState(updated);
    if (body.op==='stop' && body.bot===startingBot) startingBot=undefined;
    if (body.op==='register') current=state.bots.at(-1)?.id;
    if (['save','register','forget'].includes(body.op)) { tab='plans'; day=''; }
    modal?.close();
    if (msg) note(msg);
  } catch (e) {
    resync=true;
    if (ticket!==generation) return;
    if (modal?.open) warning.textContent=errorText(e.message);
    else note(errorText(e.message));
  } finally {
    pending.delete(body);
    if (body.op==='start') startingBot=undefined;
    render();
    if (body.op==='home' && state.home) $('tryDemo').focus();
    if (body.op==='demo' && state.demo) $('exitDemo').focus();
    if (!pending.size && resync) {
      resync=false;
      refresh();
    }
  }
}

function applyState(updated) {
  if (state && (state.demo!==updated.demo || state.home!==updated.home || state.epoch!==updated.epoch || state.locked!==updated.locked)) {
    current=month=editing=undefined;
    tab='plans';
    day='';
    note('');
    for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
    $('form').reset();
    $('addForm').reset();
    for (const id of ['cards','grid','channel','role','summary','filter']) $(id).replaceChildren();
  }
  state=updated;
}

function showStart(busy) {
  const home=state.home;
  $('edition').textContent=(home ? '' : 'Bot 管理 · ')+state.version;
  $('greeting').textContent=home ? 'Cordette へようこそ' : '最初の Bot を迎えましょう';
  $('intro').hidden=!home;
  $('firstBot').hidden=!!state.locked;
  $('firstBot').setAttribute('aria-controls',home ? 'setup' : state.managed ? 'connect' : 'add');
  $('tryDemo').hidden=$('demoHelp').hidden=!home;
  const restoring=state.locked && state.restoring;
  $('tryDemo').disabled=$('firstBot').disabled=busy;
  $('unlock').disabled=busy || restoring;
  $('unlock').textContent=restoring ? '確認中…' : '予約を開く';
  $('liveIntro').hidden=home;
  $('liveIntro').textContent=restoring ? '保存用の鍵と前回稼働していた Bot を確認しています…' :
    state.locked ? 'この端末に保管した鍵で予約を開きます。' :
    state.managed ? 'Discord の Bot トークンを用意してください。' : '接続名とサーバー ID を用意してください。';
  if (state.locked) $('greeting').textContent='保存した予約を開く';
  $('unlock').hidden=!state.locked;
  $('emptyBackup').hidden=!state.managed || !!state.locked;
  $('recovery').hidden=restoring || !state.locked || !state.reason;
  $('keyWarning').textContent=state.reason ? errorText(state.reason) : '';
  $('returning').hidden=!home;
  $('returning').textContent=state.version==='dev' ? '実際の登録には配布版をご利用ください。' :
    state.directDemo ? 'Bot を登録するには Cordette をホームから起動してください。' :
    state.desktop ? '登録済みの方は、上の「Bot を管理」から予約を開けます。' :
    '登録済みの方も、登録案内の「Bot を管理」から予約を開けます。';
}

function openSetup() {
  const available=state.version!=='dev' && !state.directDemo;
  $('devHelp').hidden=state.version!=='dev';
  $('vaultHelp').hidden=!available;
  $('desktopManage').hidden=!available || !state.desktop;
  $('openManager').hidden=!available || state.desktop;
  $('setup').querySelector('.warning').textContent='';
  $('setup').showModal();
}

function render() {
  if ($('connect').open && connectionBot && !state.bots.some(b=>b.id===connectionBot.id)) $('connect').close();
  if ($('editor').open && !state.bots.some(b=>b.id===editing.bot)) {
    $('editor').close();
    note(errors['invalid-bot']);
  }
  if (!bot()) current = state.bots[0]?.id;
  const b=bot();
  const busy=pending.size>0 || !!state.restoring;
  const empty=!state.demo && !b;
  $('loading').hidden=true;
  $('start').hidden=!empty;
  $('dashboard').hidden=empty;
  document.documentElement.dataset.theme=state.theme || 'lilac';
  const alert=[state.settingsAlert,...(state.otherAlerts || [])].filter(Boolean).map(errorText).join(' ');
  if ($('settingsAlert').textContent!==alert) $('settingsAlert').textContent=alert;
  $('homeSettings').disabled=$('appSettings').disabled=busy && !settings.open;
  $('settingsFields').disabled=busy;
  $('connection').hidden=$('backup').hidden=!state.managed;
  $('connection').disabled=$('backup').disabled=busy;
  $('exitDemo').hidden=!state.demo;
  $('exitDemo').disabled=busy;
  if (empty) showStart(busy);
  const stoppable=canStop(b);
  const stopping=stoppingBot(current);
  $('register').disabled=$('forget').disabled=$('refresh').disabled=busy;
  document.querySelectorAll('dialog button[type="submit"]').forEach(el=>el.disabled=busy);
  $('mode').textContent=state.home ? '' : state.demo ? 'デモ · 外部送信なし' : '実運用 · Discord に投稿';
  $('version').textContent=state.version;
  $('fault').textContent=state.fault ? '予約処理が停止しました。端末の設定を確認してください。' : '';
  $('accounts').replaceChildren(...state.bots.map(a=>{
    const item=button('',()=>{
      current=a.id;
      month=null;
      tab='plans';
      day='';
      render();
      $('accounts').querySelector('[aria-pressed=true]').focus();
    },'account');
    item.setAttribute('aria-pressed',a.id===current);
    const label=node('span',a.bot.name);
    label.append(node('small',a.guild.name));
    item.append(node('span',[...a.bot.name][0],'avatar'),label);
    return item;
  }));
  const reminders=state.reminders.filter(r=>r.bot===current);
  const plans=reminders.length;
  const history=state.history.some(r=>r.bot===current);
  $('schedule').hidden=!plans && !history;
  $('log').hidden=!history;
  if (!history && tab==='log') { tab='plans'; day=''; }
  $('new').hidden=!b?.channels.length;
  $('new').textContent=plans ? '＋ 予約を作る' : '＋ 最初の予約を作る';
  $('guild').textContent=b ? b.guild.name + '  /  ' + b.bot.name : 'セットアップ';
  $('new').disabled=busy || !b?.channels.length;
  $('forget').hidden=!b || stoppable || b.sending;
  $('toggle').hidden=$('refresh').hidden=!b;
  $('toggle').disabled=stopping || (busy && !stoppable);
  $('toggle').textContent=stopping ? '停止処理中…' : stoppable ? 'Ⅱ  停止する':'▷  起動する';
  $('status').textContent=stopping ? '停止処理中' :
    b?.resuming==='queued' ? '再開待ち' : b?.resuming==='checking' ? '再開確認中' :
    b && startingBot===current ? '起動確認中' :
    b?.sending ? '処理中' : b?.active ? '● 稼働中':'停止中';
  $('status').className=b?.active ? 'pill good':'pill';
  $('status').hidden=!b;
  $('bot').textContent=b ? b.bot.name : '最初の Bot を登録しましょう';
  // Once several reminders are eligible, the scheduler takes the oldest due first.
  const readyAt=r=>Math.max(state.now,r.retryAt ?? r.due);
  const [next]=reminders.filter(r=>r.due).sort((a,b)=>readyAt(a)-readyAt(b));
  $('next').textContent= b?.needsToken ? '「接続設定」からトークンを登録し直してください。' : !b ? 'デモ用の Bot を登録するか、デモを終了してホームに戻れます。' :
    !b.channels.length ? '投稿先がありません。Bot の権限を確認して更新してください。' :
    !plans ? '投稿先と日時を選び、届けたいメッセージを書きましょう。' :
    next?.retryAt ? '再試行待ち　'+next.title+'　'+retryTime(next.retryAt) :
    next ? '次の予約　'+stamp(next.due)+'　'+next.title : '次の予約はまだありません。';
  if ($('schedule').hidden) {
    day='';
    month=null;
    $('grid').replaceChildren();
    $('cards').replaceChildren();
    return;
  }
  $('plans').setAttribute('aria-pressed',tab==='plans');
  $('log').setAttribute('aria-pressed',tab==='log');
  $('plans').textContent='予約一覧　'+plans;
  $('filter').replaceChildren();
  if (day) $('filter').append(button(day+' のみ表示　×',()=>{day='';render();}));
  const rows=list().filter(r=>!day || r.due && date(r.due)===day);
  $('cards').replaceChildren(...(rows.length ? rows.map(r=>card(r,busy)) :
    [node('p',day ? 'この日の予定はありません。' : tab==='plans' ? 'ここに予約が表示されます。':'まだ送信履歴はありません。','empty')]));
  drawCalendar();
}

function card(r,busy) {
  const box=node('article');
  const when=node('div',null,'when');
  const whenText=r.due ? stamp(r.due) : '';
  when.append(node('small',whenText.slice(0,5)),node('strong',whenText.slice(6)||'終了'));
  const detail=node('div');
  detail.append(node('h3',r.title));
  const meta=node('div',null,'meta');
  if (tab==='plans') {
    detail.append(node('p',r.content));
    meta.append(node('span',repeat(r),'pill'),node('small','# '+channel(r.channelId)));
    if (r.roleId) meta.append(node('small','@'+destination(bot().roles.filter(a=>a.mentionable),r.roleId)));
    if (r.retryAt) {
      meta.append(node('span','再試行待ち','pill caution'));
      const timing=retryTime(r.retryAt);
      if (timing) meta.append(node('small',timing));
    }
    meta.append(button('編集',()=>openEditor(r)),button('削除',()=>{
      if (confirm('「'+r.title+'」の予約を削除しますか？')) {
        change({op:'delete',bot:current,id:r.id,revision:r.revision},'予約を削除しました');
      }
    }));
    if (busy) meta.querySelectorAll('button').forEach(el=>el.disabled=true);
  } else {
    const labels={sent:'送信済み',demo:'デモ完了',expired:'期限切れ',waiting:'利用制限で延期',cancelled:'送信前に停止',failed:'送信失敗',uncertain:'結果不明',sending:'送信中'};
    const ok=['sent','demo'].includes(r.status);
    meta.append(node('span',labels[r.status],'pill '+(ok?'good':'caution')),
      node('small','# '+channel(r.channelId)+' · 処理 '+stamp(r.at,true)));
    if (r.reason && r.status!=='waiting') detail.append(node('p',errorText(r.reason)));
    if (r.status==='uncertain') detail.append(node('p','再送前に Discord の投稿を確認してください。'));
    if (r.status==='sent') detail.append(node('p','投稿 ID　'+r.message));
  }
  detail.append(meta);
  box.append(when,detail);
  return box;
}

function drawCalendar() {
  if (!month) month=new Date(date(state.now).slice(0,7)+'-01T00:00:00Z');
  $('month').textContent=month.getUTCFullYear()+'年 '+(month.getUTCMonth()+1)+'月';
  const days=new Date(Date.UTC(month.getUTCFullYear(),month.getUTCMonth()+1,0)).getUTCDate();
  const cells=weekdays.map(d=>node('small',d));
  for(let i=0;i<(month.getUTCDay()+6)%7;i++) cells.push(node('span'));
  const entries=list();
  for(let i=1;i<=days;i++){
    const key=month.toISOString().slice(0,8)+String(i).padStart(2,'0');
    const count=entries.filter(r=>r.due && date(r.due)===key).length;
    const cell=button(i,()=>{day=day===key?'':key;render();},count?'marked':'');
    if (key===date(state.now)) cell.setAttribute('aria-current','date');
    cell.setAttribute('aria-pressed',day===key);
    cell.setAttribute('aria-label',key+' · '+count+' 件');
    cells.push(cell);
  }
  $('grid').replaceChildren(...cells);
  document.querySelector('.legend span').textContent=tab==='plans'?'● 各予約の次回分 · JST':'● 投稿予定日 · JST';
}

function setDays() {
  $('week').hidden=$('repeat').value!=='custom';
  $('week').replaceChildren(...weekdays.map((letter,i)=>{
    const b=button(letter,()=>{mask ^= (1<<i);setDays();});
    b.setAttribute('aria-pressed',!!(mask & 1<<i));
    return b;
  }));
}

function openEditor(r) {
  const b=bot();
  editing={bot:b.id, id:r?.id, revision:r?.revision};
  $('form').reset();
  $('editorTitle').textContent=r ? '予約を編集':'予約を作る';
  const roles=b.roles.filter(a=>a.mentionable);
  $('channel').replaceChildren(new Option('投稿先を選択',''),
    ...b.channels.map(c=>new Option('# '+labelFor(b.channels,c),c.id)));
  $('role').replaceChildren(new Option('通知なし',''),...roles.map(a=>new Option('@'+labelFor(roles,a),a.id)));
  if (r) {
    if (b.channels.some(c=>c.id===r.channelId)) $('channel').value=r.channelId;
    else $('channel').options[0].text='再選択が必要 ('+r.channelId+')';
    if (r.roleId && !roles.some(a=>a.id===r.roleId)) {
      const missing=new Option('再選択が必要 ('+r.roleId+')',r.roleId);
      missing.disabled=true;
      $('role').append(missing);
    }
    $('role').value=r.roleId || '';
    $('title').value=r.title;
    $('content').value=r.content;
    $('offset').value=r.offset;
    $('repeat').value=r.days===0?'once':r.days===127?'daily':'custom';
  }
  $('time').value=r ? iso(r.start*60000,0) : day && day>date(state.now) ? day+'T09:00' : iso(state.now+30*60000);
  function summary() {
    const role=$('role').selectedOptions[0];
    const invalid=!role || role.disabled;
    $('role').setCustomValidity(invalid ? '通知するロールか「通知なし」を選び直してください。' : '');
    const target=$('channel').selectedOptions[0]?.text;
    $('summary').textContent=account(b)+'　'+(state.demo ? '外部送信なし'
      : '起動中のみ、指定した投稿先に送信します。　'+target+' · '+(role?.text || '要確認'));
  }
  $('channel').onchange=$('role').onchange=summary;
  summary();
  mask=r?.days || 31;
  setDays();
  $('editor').querySelector('.warning').textContent='';
  $('editor').showModal();
}

$('form').onsubmit=e=>{
  e.preventDefault();
  const days=({once:0,daily:127,custom:mask})[$('repeat').value];
  if (!days && $('repeat').value==='custom') {
    $('editor').querySelector('.warning').textContent='投稿する曜日を選択してください。';
    return;
  }
  change({op:'save',...editing,days,
    time:$('time').value,offset:Number($('offset').value),title:$('title').value,
    content:$('content').value,channelId:$('channel').value,roleId:$('role').value
  },'予約を保存しました',$('editor'));
};
$('repeat').onchange=setDays;
$('new').onclick=()=>openEditor();
$('tryDemo').onclick=()=>change({op:'demo'});
$('exitDemo').onclick=()=>change({op:'home'});
$('firstBot').onclick=()=>state.home ? openSetup() : openRegistration();
$('register').onclick=openRegistration;
function openRegistration() {
  if (state.managed) return openConnection();
  const prefix=state.version.includes('-rc.') ? 'CORDETTE_RC_' : 'CORDETTE_';
  $('registerHelp').textContent=state.demo ?
    '架空の接続名と数字で試せます。デモを終了すると変更は消えます。' :
    '端末で設定した '+prefix+'TOKEN_ に続く接続名だけを入力します。トークンは端末の設定に保管してください。';
  $('addForm').reset();
  $('add').querySelector('.warning').textContent='';
  $('add').showModal();
}
$('addForm').onsubmit=e=>{
  e.preventDefault();
  change({op:'register',key:$('key').value,guildId:$('guildId').value},'停止中の Bot を登録しました',$('add'));
};
document.querySelectorAll('.cancel').forEach(b=>b.onclick=()=>b.closest('dialog').close());
$('toggle').onclick=()=>{
  const active=canStop(bot());
  if (!active && !state.demo && !confirm(account(bot())+' に投稿します。直近5分以内の未送信の予約も対象です。起動しますか？')) return;
  change({op:active?'stop':'start',bot:current},active?'次回以降の送信を停止しました':'予約の処理を開始しました');
};
$('forget').onclick=()=>{
  const last=state.managed && bot().linked===1 ? 'この Bot の保存済みトークンも削除します。' : '';
  if (confirm(account(bot())+' を登録解除し、端末に保存したこの登録の予約と履歴をすべて削除しますか？'+last)) {
    change({op:'forget',bot:current},'登録と端末上のデータを削除しました');
  }
};
$('refresh').onclick=()=>change({op:'refresh',bot:current},'投稿先を更新しました');
for (const name of ['plans','log']) $(name).onclick=()=>{tab=name;day='';render();};
for (const [id,delta] of [['back',-1],['forward',1]]) $(id).onclick=()=>{
  month.setUTCMonth(month.getUTCMonth()+delta); day=''; render();
};
$('today').onclick=()=>{month=null;day='';render();};
async function refresh() {
  if (pending.size) return;
  const ticket=generation;
  const previous=state;
  try {
    const updated=await api();
    if (ticket!==generation || state!==previous) return;
    const changed=!state || JSON.stringify({...state,now:0})!==JSON.stringify({...updated,now:0})
      || (!state.home && !updated.home && date(state.now)!==date(updated.now))
      || updated.reminders?.some(r=>(r.retryAt>state.now)!==(r.retryAt>updated.now));
    applyState(updated);
    if (changed || $('fault').textContent) render();
    if (!previous && state.locked && !state.reason && !state.resumeSession) unlock();
  } catch (e) {
    if (ticket===generation && state===previous) {
      $('loading').hidden=true;
      $('fault').textContent=errorText(e.message);
    }
  }
}

// Credentials are entered only in the OS dialog. The browser receives the
// verified identity and a short-lived reference to the pending registration.
let draft, connectionBot;
async function task(dialog, description, run) {
  if (pending.size) return;
  const feedback=dialog?.querySelector('.feedback');
  const warning=dialog?.querySelector('.warning');
  if (warning) warning.textContent='';
  if (feedback) feedback.textContent=description;
  const controls=dialog ? [...dialog.querySelectorAll('button:not(:disabled),select:not(:disabled)')] : [];
  controls.forEach(el=>el.disabled=true);
  const ticket={op:'settings'};
  pending.add(ticket);
  ++generation;
  render();
  try { await run(); }
  catch (error) {
    const msg=errorText(error.message);
    if (dialog?.open && warning) warning.textContent=msg;
    else note(msg);
    resync=true;
  } finally {
    if (feedback) feedback.textContent='';
    controls.forEach(el=>el.disabled=false);
    pending.delete(ticket);
    ++generation;
    render();
    if (!pending.size && resync) { resync=false; refresh(); }
  }
}
for (const id of ['connect','archive','setup','settings']) {
  $(id).oncancel=e=>{ if (pending.size) e.preventDefault(); };
}
$('openManager').onclick=()=>task($('setup'),'',async()=>{
  const result=await api({op:'open-manager'});
  if (!/^http:\/\/127\.0\.0\.1:47821\/#[-_\w]{43}$/.test(result.location)) throw new Error('manager-unavailable');
  location.replace(result.location);
});
function unlock(op='unlock') {
  return task(null,'',async()=>applyState(await api({op})));
}
$('unlock').onclick=()=>unlock();
$('importKey').onclick=()=>unlock('import-key');

const settings = $('settings');
const switches = ['autoStart','tray','hidden','closeToTray','notifications','restoreBots','dailyBackup'];
const themes = [...settings.querySelectorAll('input[name=theme]')];
let preferences;

function settingsValues() {
  const values={theme:themes.find(input=>input.checked).value};
  for (const key of switches) values[key]=$(key).checked;
  return values;
}

function editSettings() {
  const {values,capabilities}=preferences;
  const trayEnabled=capabilities.tray && $('tray').checked;
  $('hidden').disabled=$('closeToTray').disabled=!trayEnabled;
  if (!$('tray').checked) $('hidden').checked=$('closeToTray').checked=false;
  const edited=settingsValues();
  // The dialog previews the palette. The rest of the app keeps the saved colors.
  settings.dataset.theme=edited.theme;
  $('settingsSave').disabled=!Object.keys(edited).some(k=>edited[k]!==values[k]);
}

function showSettings(data) {
  preferences=data;
  const {values,capabilities,folder,warning}=data;
  $('settingsWarning').textContent=warning ? errorText(warning) : '';
  if (warning==='settings-unavailable') return;
  $('settingsReset').hidden=false;
  if (warning==='settings-damaged') return;
  for (const theme of themes) theme.checked=theme.value===values.theme;
  for (const key of switches) $(key).checked=values[key];
  $('settingsJump').hidden=$('deviceSettings').hidden=!capabilities.persistent;
  $('settingsSave').textContent=capabilities.persistent ? '保存' : '適用';
  $('themeHelp').textContent=capabilities.persistent ? '「保存」でアプリ全体にこの配色を使います。' :
    state.demo ? '選んだテーマは、このデモを終了するまで使えます。' :
    'ここではテーマを一時的に試せます。アプリを終了すると元の色に戻ります。';
  $('autoStart').disabled=!capabilities.login;
  $('loginHelp').textContent=capabilities.login
    ? '次にこの端末にログインすると、自動でアプリを開きます。'
    : 'Windows 版または Ubuntu 版をインストールして利用できます。';
  $('tray').disabled=$('traySettings').hidden=!capabilities.tray;
  $('notifications').disabled=$('notificationSettings').hidden=!capabilities.notifications;
  $('windowsHelp').hidden=capabilities.tray && capabilities.notifications;
  $('restoreBots').disabled=!capabilities.restore && !values.restoreBots;
  $('resumeHelp').hidden=capabilities.restore;
  $('dailyBackup').disabled=!capabilities.backup;
  $('dailyHelp').hidden=capabilities.backup;
  $('settingsFolder').textContent=folder;
  $('settingsBackup').hidden=!state.managed || state.locked;
  $('settingsFields').hidden=$('settingsSave').hidden=false;
}

async function openSettings() {
  if (pending.size) return;
  preferences=undefined;
  settings.dataset.theme=document.documentElement.dataset.theme;
  $('settingsJump').hidden=$('settingsFields').hidden=$('settingsReset').hidden=$('settingsSave').hidden=true;
  settings.showModal();
  settings.querySelector('.settingsPane').scrollTop=0;
  await task(settings,'アプリ設定を読み込んでいます…',async()=>{
    showSettings(await api({op:'settings'}));
  });
  if (settings.open && !$('settingsFields').hidden) editSettings();
}

async function saveSettings(reset) {
  if (!preferences || pending.size) return;
  const {revision,capabilities}=preferences;
  if (reset && !confirm(capabilities.persistent ?
    'アプリ設定を初期値に戻しますか？\n予約、送信履歴、Bot の登録、トークン、保存用の鍵は残ります。稼働中の Bot は予約の処理を続けます。'
    : 'テーマを初期値のライラックに戻しますか？')) return;
  const body=reset ? {op:'reset-settings',revision} : {op:'save-settings',revision,values:settingsValues()};
  await task(settings,'アプリ設定を更新しています…',async()=>{
    let result;
    try { result=await api(body); }
    catch (e) {
      if (['settings-changed','settings-damaged'].includes(e.message)) {
        $('settingsJump').hidden=$('settingsFields').hidden=$('settingsSave').hidden=true;
        $('settingsReset').hidden=e.message!=='settings-damaged';
      }
      throw e;
    }
    state.theme=result.values.theme;
    state.settingsAlert=result.settingsAlert || result.warning;
    state.otherAlerts=result.otherAlerts;
    settings.close();
    note(reset ? '初期値に戻しました' : capabilities.persistent ? 'アプリ設定を保存しました' : 'テーマを一時的に変更しました');
  });
  if (settings.open) $('settingsWarning').focus();
}

$('homeSettings').onclick=$('appSettings').onclick=openSettings;
$('settingsFields').onchange=editSettings;
$('settingsSave').onclick=()=>saveSettings(false);
$('settingsReset').onclick=()=>saveSettings(true);
$('settingsBackup').onclick=openArchive;
$('settingsJump').onclick=()=>{
  $('botSettingsTitle').focus({preventScroll:true});
  $('botSettingsTitle').scrollIntoView({block:'start'});
};

function openConnection(b) {
  connectionBot=b;
  $('connectTitle').textContent=b ? b.bot.name+' の接続設定' : '最初に接続を確認';
  $('accountIntro').textContent=b ?
    'このトークンを使う登録は '+b.linked+' 件です。接続を確認すると、参加中のサーバーや投稿権限を確認できます。' :
    '次の専用画面で Discord の Bot トークンを入力してください。サーバーを選んで登録すると、この端末に保存されます。';
  $('selection').hidden=$('attach').hidden=true;
  $('enterToken').hidden=!!b;
  $('checkBot').hidden=$('replaceToken').hidden=$('removeToken').hidden=!b;
  $('connect').querySelector('.warning').textContent='';
  $('connect').showModal();
}
$('connection').onclick=()=>openConnection(bot());
$('connect').onclose=()=>{
  if (draft) api({op:'discard',draft}).catch(()=>{});
  draft=connectionBot=undefined;
  $('inviteUrl').value='';
  $('guilds').replaceChildren();
  for (const id of ['identity','allowed','denied','mentions','silentRoles']) $(id).textContent='';
};
function resetAccess() { $('access').hidden=$('attach').hidden=true; }
$('guilds').onchange=resetAccess;
function queryAccount(op) {
  return task($('connect'),'Discord に接続しています…',async()=>{
    resetAccess();
    if (op!=='recheck') $('selection').hidden=true;
    const data=await api({op,bot:connectionBot?.id,draft});
    draft=data.draft;
    $('identity').textContent='接続済み · '+data.bot.name+' ('+data.bot.id+')';
    $('inviteUrl').value=data.invite;
    $('invitation').open=!data.guilds.length;
    const chosen=data.guilds.find(g=>g.id===connectionBot?.guild.id);
    $('guilds').replaceChildren(...data.guilds.map(g=>new Option(g.name+' ('+g.id+')',g.id)));
    if (chosen) $('guilds').value=chosen.id;
    if (!data.guilds.length) $('guilds').add(new Option('招待後に一覧を更新してください',''));
    $('inspect').hidden=!data.guilds.length;
    $('selection').hidden=false;
  });
}
$('enterToken').onclick=()=>queryAccount('connect');
$('checkBot').onclick=()=>queryAccount('check');
$('recheck').onclick=()=>queryAccount('recheck');
$('inviteUrl').onclick=e=>e.target.select();
$('inspect').onclick=()=>task($('connect'),'チャンネルとロールを調べています…',async()=>{
  resetAccess();
  const data=await api({op:'inspect',draft,guildId:$('guilds').value});
  const show=items=>items.map(i=>i.name+' ('+i.id+')').join('、') || 'なし';
  $('allowed').textContent='投稿可能　'+show(data.channels);
  $('denied').textContent='投稿不可　'+show(data.deniedChannels);
  $('mentions').textContent='通知可能　'+show(data.roles.filter(r=>r.mentionable));
  $('silentRoles').textContent='通知不可　'+show(data.roles.filter(r=>!r.mentionable));
  $('access').hidden=false;
  $('attach').hidden=state.bots.some(b=>b.bot.id===data.bot.id && b.guild.id===data.guild.id);
  $('access').scrollIntoView({block:'nearest'});
});
for (const [id,op,msg] of [['attach','attach','停止中の Bot を登録しました'],
  ['replaceToken','replace','トークンを変更しました'],['removeToken','revoke','この端末からトークンを削除しました']]) {
  $(id).onclick=()=>{
    if (op==='revoke' && !confirm('この端末からトークンを削除しますか？ 同じ Bot を使う登録にも適用されます。予約は残ります。Discord 側での失効には Developer Portal で再発行してください。')) return;
    task($('connect'),'接続設定を更新しています…',async()=>{
      let result;
      try { result=await api({op,bot:connectionBot?.id,draft,guildId:$('guilds').value}); }
      catch (e) {
        if (op==='attach') {
          $('selection').hidden=true;
          resetAccess();
          $('accountIntro').textContent='接続をもう一度確認して、サーバーを選び直してください。';
          $('connect').scrollTop=0;
        }
        throw e;
      }
      applyState(result);
      if (op==='attach') {
        current=state.bots.at(-1)?.id;
        day=''; tab='plans'; month=null;
      }
      draft=undefined;
      $('connect').close();
      note(msg);
    });
  };
}

function listSnapshots(names) {
  $('snapshots').replaceChildren(...names.map(n=>new Option(n,n)));
  if (!names.length) $('snapshots').add(new Option('バックアップはまだありません',''));
  $('restore').hidden=!names.length;
}
function openArchive() {
  const locked=state.locked;
  $('archiveTitle').textContent=locked ? 'バックアップの鍵を復元' : 'バックアップと復元';
  $('archiveHelp').textContent=locked ?
    '手動で作成したバックアップを選び、作成時のパスワードを入力します。鍵の復元後に「バックアップと復元」から予約を復元できます。' :
    'Bot を停止してから操作してください。予約と履歴の複製に、パスワードで保護した保存用鍵を添えます。トークンはこの端末のみに残ります。';
  $('createBackup').hidden=!!locked;
  $('restore').textContent=locked ? '鍵を復元' : '復元する';
  $('restoreHelp').textContent=locked ? '移行時は元のフォルダー名のまま backups にコピーしてください。' :
    '現在の予約を退避してから復元します。過去分と再試行待ちは保留になります。投稿済みか確認して予約し直してください。';
  listSnapshots([]);
  $('archive').showModal();
  task($('archive'),'一覧を確認しています…',async()=>{
    listSnapshots((await api({op:'backups'})).names);
  });
}
$('backup').onclick=$('emptyBackup').onclick=$('recoverKey').onclick=openArchive;
$('createBackup').onclick=()=>task($('archive'),'12文字以上のパスワードを専用画面で2回入力します。',async()=>{
  const {saved}=await api({op:'backup'});
  listSnapshots((await api({op:'backups'})).names);
  $('snapshots').value=saved;
  $('archiveHelp').textContent='保存しました。'+(state.version.includes('-rc.') ? '.cordette-rc' : '.cordette')+'/backups/'+saved+' をフォルダーごと保管してください。パスワードは復旧時に必要です。';
});
$('restore').onclick=()=>{
  const name=$('snapshots').value;
  const recover=state.locked;
  if (!name || !confirm(name+' から'+(recover ? '鍵' : '予約と履歴')+'を復元しますか？')) return;
  task($('archive'),'復元しています…',async()=>{
    const result=await api({op:recover?'recover-key':'restore',name});
    current=month=undefined; day=''; tab='plans';
    for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
    applyState(result);
    note(recover ? '鍵を復元しました。予約を移すには「バックアップと復元」を開きます。' :
      '復元しました。保留中の予約は '+result.restored.paused+' 件です。');
  });
};
refresh();
setInterval(refresh,5000);

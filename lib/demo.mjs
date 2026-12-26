// Fictional IDs exist only in memory. No network requests are made in demo mode.
export class Demo {
  async discover(key, guildId) {
    const second = key === 'COCOA';
    return {
      bot: { id: key, name: second ? 'ココア' : 'ミント' },
      guild: { id: guildId, name: second ? '夜ふかし部' : 'ことりのアトリエ' },
      channels: ['お知らせ','おしゃべり','もくもく作業','イベント'].map((name,i) => ({name,id: String(i+1)})),
      roles: [{id:'8',name:'おやつ部',mentionable:true},{id:'9',name:'制作チーム',mentionable:true}]
    };
  }
  async send() { return { id: 'simulation' }; }
}

export async function seed(runtime) {
  for (const key of ['MINT','COCOA']) {
    await runtime.manage({op:'register', key, guildId: key === 'MINT' ? '1' : '2'});
  }
  await runtime.manage({op:'start', bot:1});
  const now = runtime.now();
  for (const [bot, title, content, channelId, days, delta] of [
    [1, 'おやつの時間', 'ちょっと休憩。今日は何を飲む？', '2', 127, 2],
    [1, 'もくもく作業会', '作業部屋に集まろう！', '3', 21, 75],
    [1, '週末のお絵描き会', '今週のテーマは「木漏れ日」です。', '4', 96, 150],
    [2, '読書会', '読みかけの本を持ち寄ろう。', '1', 0, 30]
  ]) {
    const time = new Date(now + (540 + delta) * 60000).toISOString().slice(0,16);
    await runtime.manage({op:'save',bot,title,content,channelId,time,days,offset:540,roleId:''});
  }
}

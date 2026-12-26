import { Discord } from './lib/discord.mjs';

const client = new Discord();
const result = await client.probe(process.env.CORDETTE_TOKEN_MINT,
  process.env.CORDETTE_CHECK_GUILD, process.env.CORDETTE_CHECK_CHANNEL);

const messages = {
  ready: '投稿権限のあるチャンネルを確認しました。',
  unavailable: 'チャンネルの種類と閲覧・投稿権限を確認してください。',
  setup: 'テスト用の接続設定を確認してください。',
  authorization: 'Bot の認証、サーバーへの参加と権限を確認してください。',
  wait: 'Discord の制限により待機が必要です。時間を置いて再度お試しください。',
  failed: '接続を確認できませんでした。'
};
console.log(result, messages[result]);
process.exitCode = result === 'ready' ? 0 : 1;

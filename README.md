# Cordette（コルデット）

[English](README.en.md) · [Cerune 用 Discord ライブラリ](packages/discord/README.md) · [運用と復旧](docs/operations.ja.md) · [時刻の計算](src/schedule.ceru)

Discord のリマインダーを手元のブラウザで管理できます。複数の Bot とサーバーを登録し、投稿先・日時・曜日を選んで予約します。次回の日時を Cerune が計算し、画面を閉じた後も起動中の実行プロセスが予約を処理します。

![架空のサーバーに登録した予約と、次の投稿日を示すカレンダー](docs/images/reminders.png)

## まず試す

[Node.js 24 以降](https://nodejs.org/) と [Cerune 0.12.0](https://github.com/Cerune-Lang/Cerune/releases/tag/v0.12.0) を用意します。`cerune` に PATH を通すか、`CERUNE_BIN` に実行ファイルの絶対パスを設定してください。追加の npm パッケージは不要です。

```sh
git clone https://github.com/Cerune-Lang/Cordette.git
cd Cordette
npm start
```

端末に表示された URL を自分のブラウザで開きます。デモでは架空の Bot が約2分後に最初の予約を処理します。外部通信は行わず、終了するとデモのデータは消えます。

| やりたいこと | 操作 |
| --- | --- |
| 毎週決まった時刻に投稿する | Bot を選択し、[予約を作る](docs/images/editor.png) → チャンネル・本文・開始日時 →「曜日を選択」 |
| 通知する人を選ぶ | 「通知するロール」で、メンション可能なロールを一つ選ぶ。既定は通知なし |
| 予定を確認する | カレンダーの日付を押す。各予約の次回分を日本時間で表示。予約の入力は日本時間と UTC に対応 |
| 投稿を見直す | 「予約一覧」で編集・削除。「送信履歴」で成功・失敗・再試行待ち・結果不明を確認 |

## 自分のサーバーで使う

[投稿前の接続確認](docs/operations.ja.md#投稿せずに接続を確認する)には `npm run check-bot` を使います。

サーバーの管理者と投稿先・頻度・通知対象を合意し、[運用手順](docs/operations.ja.md)に沿って Bot を追加します。実際の投稿には `npm run live` で起動した端末と、画面での Bot の起動操作が必要です。ブラウザの URL には今回限りの管理用キーが入ります。共有する画像にはアドレスバーと端末を含めないでください。

## Cerune で Discord の投稿先を判定する

[Discord ライブラリ](packages/discord/README.md)は、ほかの Cerune アプリからも使えます。投稿権限、メンション、通知を含めた本文の長さは、Bot の登録前でも[使用例](examples/consumer.ceru)で試せます。リポジトリのルートで Cerune 0.12.0 だけを使って次を実行します。

```sh
cerune project run sample --manifest Cerune.toml --allow-read .
```

最初の2行は通常のチャンネルで投稿できる場合の `true` と、本人への投稿禁止を適用した場合の `false` です。残りの3行は本文にメンションがあるか、ロールに通知できるか、投稿の長さが収まるかを示します。

| 読みたい処理 | ファイル |
| --- | --- |
| チャンネルの権限・ロールの通知可否・本文検査 | [permissions](packages/discord/src/permissions.ceru)・[messages](packages/discord/src/messages.ceru) |
| Cordette が判定を一括で依頼する流れ | [Cerune アプリ](src/discord.ceru)・[実行処理](lib/discord.mjs) |
| Discord REST API への接続と再試行の待ち時間 | [Node.js の接続処理](adapters/discord/client.mjs) |

## 開発と検証

```sh
cerune project lock --manifest Cerune.toml --allow-read . --check
cerune project check --manifest Cerune.toml --allow-read . --sources
cerune project test --manifest Cerune.toml --tests Cerune.test.toml --allow-read .
node --test
```

[曜日・日付の試験](Cerune.test.toml)を HIR、MIR、SSA、VM で実行します。[曜日の組み合わせ](tests/schedule.ceru)は、単発を含む128通りをうるう日・年越し・2099年の最終週で調べます。[管理画面の接続](test/http.test.mjs)、[送信権限とレート制限](test/discord.test.mjs)、[再起動後の復旧](test/runtime.test.mjs) はテスト用の応答と一時データで確認します。

初版は定期投稿に集中しています。[次の開発計画](docs/operations.ja.md#今後の開発)に、コマンド、機能モジュール、ワークフローをまとめました。

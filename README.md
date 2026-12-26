# Cordette（コルデット）

[English](README.en.md) · [Cerune 用 Discord ライブラリ](packages/discord/README.md) · [運用と復旧](docs/operations.ja.md) · [時刻の計算](src/schedule.ceru)

複数の Discord Bot の投稿先・日時・曜日を選び、リマインダーを予約できます。次回の日時を Cerune が計算し、Cordette の起動中に予約を処理します。

| 最初に開くホーム | 「デモを試す」を選んだあと |
| --- | --- |
| ![Bot の登録手順とデモを選べるホーム](docs/images/home.png) | ![架空のサーバーに登録した予約とカレンダー](docs/images/reminders.png) |

## 配布版で試す

| 環境 | ダウンロード | 使い方 |
| --- | --- | --- |
| Windows 11 x64 | [インストーラー（MSI）](https://github.com/Cerune-Lang/Cordette/releases/download/v0.1.0-rc.4/Cordette-v0.1.0-rc.4-windows-x64.msi) | ダブルクリックでインストールし、スタートメニューの「Cordette RC」を開く |
| Ubuntu 24.04 x64 | [インストーラー（deb）](https://github.com/Cerune-Lang/Cordette/releases/download/v0.1.0-rc.4/Cordette-v0.1.0-rc.4-linux-x64.deb) | 保存先で `sudo apt install ./Cordette-v0.1.0-rc.4-linux-x64.deb` を実行し、`cordette-rc` に表示された URL を開く |

最初に「Cordette へようこそ」と表示されたホームが開きます。ここで目的に合わせて操作を選びます。

- **自分の Bot を使う**　「最初の Bot を登録」で、Discord での準備と配布版に渡す設定名を確認します。登録済みの方は「Bot を管理」または `Live` から保存した予約を開けます。
- **操作を試す**　「デモを試す」で架空の Bot 2件と予約4件を開きます。約2分後に「送信履歴」で最初のデモ投稿を確認できます。「デモを終了」で試した内容を消してホームに戻ります。

終了するには Windows アプリを閉じるか、Ubuntu の端末で Ctrl+C を押します。

[リリース候補 v0.1.0-rc.4](https://github.com/Cerune-Lang/Cordette/releases/tag/v0.1.0-rc.4) に Cerune と Node.js を同梱しています。Windows では [WebView2 ランタイム](https://developer.microsoft.com/microsoft-edge/webview2/)を使用します。MSI と Cordette.exe は未署名です。配布ページで SHA-256 を確認できます。展開して使える ZIP・tar.gz もあります。

| やりたいこと | 操作 |
| --- | --- |
| 毎週決まった時刻に投稿する | Bot を選択し、[予約を作る](docs/images/editor.png) → チャンネル・本文・開始日時 →「曜日を選択」 |
| 通知する人を選ぶ | 「通知するロール」で、メンション可能なロールを一つ選ぶ。既定は通知なし |
| 予定を確認する | カレンダーの日付を押す。各予約の次回分を日本時間で表示。予約の入力は日本時間と UTC に対応 |
| 投稿を見直す | 「予約一覧」で編集・削除。「送信履歴」で成功・失敗・再試行待ち・結果不明を確認 |

## テスト用のサーバーで使う

[運用手順](docs/operations.ja.md)に沿って Bot のトークン、接続確認用のサーバー ID、保存用の鍵を配布版に渡します。端末に表示される URL には管理用キーが含まれます。端末とアドレスバーは手元だけで確認してください。

1. Windows では「接続を確認」で権限を調べ、「Bot を管理」を選んで切り替えを確認します。Ubuntu では `cordette-rc check` の後に `cordette-rc live` を実行し、表示された URL を開きます。
2. 初回は「最初の Bot を迎えましょう」の画面で「最初の Bot を登録」を押し、接続名とサーバー ID を入力して「確認して登録」を選びます。登録済みなら、元の鍵で管理画面を開くと保存した Bot と予約が表示されます。
3. 投稿先と次回日時を確認し、「起動する」を押すと予約の処理が始まります。

## Cerune で Discord の投稿先を判定する

[Discord ライブラリ](packages/discord/README.md)は、ほかの Cerune アプリからも使えます。投稿権限、メンション、通知を含めた本文の長さは、Bot の登録前でも[使用例](examples/consumer.ceru)で試せます。リポジトリのルートで Cerune 0.12.0 だけを使って次を実行します。

```sh
cerune project run sample --manifest Cerune.toml --allow-read .
```

最初の2行は通常のチャンネルで投稿できる場合の `true` と、本人への投稿禁止を適用した場合の `false` です。残りの3行は本文にメンションがあるか、ロールに通知できるか、投稿の長さが収まるかを示します。

| 読みたい処理 | ファイル |
| --- | --- |
| Windows のホームと Bot 管理を切り替える条件 | [Cerune の判定](src/desktop.ceru)・[確認画面と起動](windows/Cordette.cs) |
| チャンネルの権限・ロールの通知可否・本文検査 | [permissions](packages/discord/src/permissions.ceru)・[messages](packages/discord/src/messages.ceru) |
| Cordette が判定を一括で依頼する流れ | [Cerune アプリ](src/discord.ceru)・[実行処理](lib/discord.mjs) |
| Discord REST API への接続と再試行の待ち時間 | [Node.js の接続処理](adapters/discord/client.mjs) |

## 開発と検証

Windows アプリは画面を切り替える前に、[desktop](src/desktop.ceru) に現在の画面、選んだ操作、保存用の鍵の準備状況を渡します。次の例は、ホームから Bot 管理に移る操作です。結果の `confirm-live` は、アプリが切り替えの確認を表示する合図です。3つの引数だけで判定を試せます。

```sh
cerune project run desktop --manifest Cerune.toml --allow-read . --route vm -- home live ready
```

Windows では[開発版 Cerune からデモを起動する試験](experiments/desktop-session/README.md)で、再起動時の接続確認と終了処理を4経路で比べられます。

ソースから `npm start` でホームを開けます。Node.js 24 以降を用意し、端末に表示される URL を開いてください。デモや開発用テストには [Cerune 0.12.0](https://github.com/Cerune-Lang/Cerune/releases/tag/v0.12.0) を使います。`cerune` を PATH に追加するか、`CERUNE_BIN` に実行ファイルの絶対パスを指定してください。

```sh
git clone https://github.com/Cerune-Lang/Cordette.git
cd Cordette
npm start
```

デモを直接開くには `npm run demo` を実行します。自分の Bot の登録には配布版を使います。次のコマンドで開発用テストを実行できます。

```sh
cerune project lock --manifest Cerune.toml --allow-read . --check
cerune project check --manifest Cerune.toml --allow-read . --sources
cerune project test --manifest Cerune.toml --tests Cerune.test.toml --allow-read .
node --test
```

[曜日・日付の試験](Cerune.test.toml)を HIR、MIR、SSA、VM で実行します。[曜日の組み合わせ](tests/schedule.ceru)は、単発を含む128通りをうるう日・年越し・2099年の最終週で調べます。[管理画面の接続](test/http.test.mjs)、[送信権限とレート制限](test/discord.test.mjs)、[再起動後の復旧](test/runtime.test.mjs) はテスト用の応答と一時データで確認します。

初版は定期投稿に集中しています。[次の開発計画](docs/operations.ja.md#今後の開発)に、コマンド、機能モジュール、ワークフローをまとめました。

[配布試験](scripts/bundle.py)では、Git に記録したファイルと[指定した版の実行ファイル](scripts/runtimes.json)で梱包し、展開後に予約計算・投稿前判定・別アプリからのライブラリ利用を4経路で照合します。変更したライブラリの検出、ホームとデモの切り替え、予約の復元も確認します。Windows・Linux の x64 環境で Git と Python 3.12 以降を用意し、変更をコミットしてから `python scripts/bundle.py --installer` を実行します。Windows は .NET Framework の C# コンパイラ、Ubuntu は dpkg-deb を使います。出力先は `target/dist/<コミットID>` です。

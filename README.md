# Cordette（コルデット）

[English](README.en.md) · [Cerune 用 Discord ライブラリ](packages/discord/README.md) · [運用と復旧](docs/operations.ja.md) · [時刻の計算](src/schedule.ceru)

複数の Discord Bot の投稿先・日時・曜日を選び、リマインダーを予約できます。次回の日時を Cerune が計算し、Cordette の起動中に予約を処理します。

| 最初に開くホーム | 「デモを試す」を選んだあと |
| --- | --- |
| ![Bot の登録手順とデモを選べるホーム](docs/images/home.png) | ![架空のサーバーに登録した予約とカレンダー](docs/images/reminders.png) |

[アプリ設定](docs/operations.ja.md#アプリ設定を使う)でテーマや毎日のバックアップを選べます。ログイン時の起動と前回動いていた Bot の再開は、使いたい項目をオンにします。Windows 版はタスクトレイでの常駐にも対応しています。[設定画面を見る](docs/images/settings.png)

## 配布版で試す

配布ページ [v0.1.0-rc.7](https://github.com/Cerune-Lang/Cordette/releases/tag/v0.1.0-rc.7) でファイル名と SHA-256 を確認してください。Cerune と Node.js は同梱しています。

| 環境 | ホームを開く方法 |
| --- | --- |
| Windows 11 x64 | `Cordette-v0.1.0-rc.7-windows-x64.msi` を実行し、スタートメニューで「Cordette RC」を選ぶ |
| Ubuntu 24.04 x64 | 保存先で `sudo apt install ./Cordette-v0.1.0-rc.7-linux-x64.deb` を実行し、一般ユーザーで `cordette-rc` を起動する |
| 展開版 | ZIP または tar.gz 全体を展開し、Windows は `.\Cordette.cmd`、Linux は `./Cordette.sh` を実行する |

Windows アプリは [WebView2 ランタイム](https://developer.microsoft.com/microsoft-edge/webview2/)を使います。MSI と Cordette.exe は未署名です。Ubuntu と展開版では、端末に表示された URL をブラウザで開きます。URL には管理用キーが含まれるため、端末とアドレスバーは手元だけで確認してください。

- **自分の Bot を使う**　ホームの「最初の Bot を登録」→「Bot を管理」で管理画面を開きます。Windows アプリは上の「Bot を管理」からも開けます。
- **操作を試す**　「デモを試す」で架空の Bot 2件と予約4件を開きます。約2分後に「送信履歴」で最初のデモ投稿を確認できます。「デモを終了」で試した内容を消してホームに戻ります。

終了するには Windows アプリを閉じるか、端末で Ctrl+C を押します。

| やりたいこと | 操作 |
| --- | --- |
| 毎週決まった時刻に投稿する | Bot を選択し、[予約を作る](docs/images/editor.png) → チャンネル・本文・開始日時 →「曜日を選択」 |
| 通知する人を選ぶ | 「通知するロール」で、メンション可能なロールを一つ選ぶ。既定は通知なし |
| 予定を確認する | カレンダーの日付を押す。各予約の次回分を日本時間で表示。予約の入力は日本時間と UTC に対応 |
| 投稿を見直す | 「予約一覧」で編集・削除。「送信履歴」で成功・失敗・再試行待ち・結果不明を確認 |

## テスト用のサーバーで使う

1. 許可を得たサーバーと [Discord Developer Portal](https://discord.com/developers/applications) で作成した Bot を用意します。管理画面で「最初の Bot を登録」→「トークンを入力」を選び、文字が伏せて表示される専用画面にトークンを貼り付けます。
2. Discord から取得した Bot の名前と ID を確認します。招待が必要な場合は「Bot をサーバーに招待」のリンクをブラウザで開き、招待後に「一覧を更新」を押します。
3. サーバーを選び、「投稿権限を確認」でチャンネルとロールを確認して「停止中で登録」を押します。予約を作り、投稿先と次回日時を確認してから「起動する」を押します。

トークンと予約の保存用鍵は Windows 資格情報マネージャーまたは Ubuntu の Secret Service に保存します。Ubuntu では `libsecret-tools`、`zenity`、解錠済みのキーリングを使います。[接続設定](docs/operations.ja.md#接続設定を使う)でトークンを変更できます。端末を移す前にはすべての Bot を停止し、[バックアップと復元](docs/operations.ja.md#バックアップを作る)で予約と保存用鍵を保管します。

Windows アプリに `CORDETTE_RC_STORAGE_KEY` を渡すと「Live（環境変数）」も選べます。[環境変数を使う手順](docs/operations.ja.md#環境変数で既存の登録を開く)と[以前の鍵で開く手順](docs/operations.ja.md#以前の鍵で開く)も参照してください。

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

Windows アプリは画面を切り替える前に、[desktop](src/desktop.ceru) に現在の画面、選んだ操作、管理画面を開く準備ができているかを示す値を渡します。次の例は、ホームから Bot 管理に移る操作です。結果の `confirm-live` は、アプリが切り替えの確認を表示する合図です。3つの引数だけで判定を試せます。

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

`npm run demo` はデモ専用です。自分の Bot の登録には配布版を使います。次のコマンドで開発用テストを実行できます。

```sh
cerune project lock --manifest Cerune.toml --allow-read . --check
cerune project check --manifest Cerune.toml --allow-read . --sources
cerune project test --manifest Cerune.toml --tests Cerune.test.toml --allow-read .
node --test
```

[曜日・日付の試験](Cerune.test.toml)を HIR、MIR、SSA、VM で実行します。[曜日の組み合わせ](tests/schedule.ceru)は、単発を含む128通りをうるう日・年越し・2099年の最終週で調べます。[管理画面の接続](test/http.test.mjs)、[送信権限とレート制限](test/discord.test.mjs)、[再起動後の復旧](test/runtime.test.mjs) はテスト用の応答と一時データで確認します。

[再開時の画面試験](scripts/check-resume-ui.mjs)は `node scripts/check-resume-ui.mjs` で実行できます。Chrome の一時プロファイルで、架空の Bot 2 件を順番待ちと確認中に停止し、予約を編集できるようになるまで確かめます。`google-chrome` 以外の実行ファイルを使う場合は、引数にそのパスを指定します。

初版は定期投稿に集中しています。[次の開発計画](docs/operations.ja.md#今後の開発)に、コマンド、機能モジュール、ワークフローをまとめました。

[配布試験](scripts/bundle.py)では、Git に記録したファイルと[指定した版の実行ファイル](scripts/runtimes.json)で梱包し、展開後に予約計算・投稿前判定・別アプリからのライブラリ利用を4経路で照合します。変更したライブラリの検出、ホームとデモの切り替え、予約の復元も確認します。Windows・Linux の x64 環境で Git と Python 3.12 以降を用意し、変更をコミットしてから `python scripts/bundle.py --installer` を実行します。Windows は .NET Framework の C# コンパイラ、Ubuntu は dpkg-deb を使います。出力先は `target/dist/<コミットID>` です。

### 新しい標準定数を試す

[標準定数に対応した Cerune](https://github.com/Cerune-Lang/Cerune/issues/657) の実行ファイルを用意し、Python 3.12 以降と Git を使います。以下は Cordette と Cerune のフォルダーを隣に置き、PATH に配布版の Cerune 0.12.0 がある場合の例です。

```sh
python scripts/standard_constants.py ../Cerune/target/debug/cerune
```

Windows では末尾に `.exe` を付けます。配布版の場所は `--release <実行ファイル>` でも指定できます。[検証スクリプト](scripts/standard_constants.py)は現在のコミットを一時フォルダーに展開し、配布版と開発版で同じ試験を4経路で実行します。

次に、一時コピーの分換算に `std:time::units`、投稿前の検査に `std:num::limits` と `std:ascii` を使い、開発版で再実行します。各経路で変更したソースが使われ、出力と終了結果が元の期待値に一致することを確認します。UTC と日本標準時で1日を24時間とする前提は Cordette に残します。

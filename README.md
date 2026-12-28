# Cordette（コルデット）

[English](README.en.md) · [ダウンロード](https://github.com/Cerune-Lang/Cordette/releases/tag/v0.1.0-rc.8) · [使い方と復旧](docs/operations.ja.md) · [開発と検証](docs/development.ja.md)

**Discord のチャンネルに、決めた時刻にお知らせを投稿するアプリです。** たとえば毎週金曜の夜に「明日は読書会です」と投稿できます。複数の Bot の予約をカレンダーで確認し、投稿後は履歴を見返せます。

## ダウンロードして開く

[v0.1.0-rc.8 の配布ページ](https://github.com/Cerune-Lang/Cordette/releases/tag/v0.1.0-rc.8)で **Assets** を開き、下のファイルを選びます。Git、Cerune、Node.js を個別に用意する必要はありません。

| パソコン | ファイル名 | 起動方法 |
| --- | --- | --- |
| Windows 11 x64 | `Cordette-v0.1.0-rc.8-windows-x64.msi` | インストールしてスタートメニューの「Cordette RC」を開く |
| Ubuntu 24.04 x64 | `Cordette-v0.1.0-rc.8-linux-x64.deb` | 保存先で `sudo apt install ./Cordette-v0.1.0-rc.8-linux-x64.deb` を実行し、一般ユーザーで `cordette-rc` を起動する |

これは正式版に向けたテスト版です。Windows 版は未署名で、WebView2 を使います。[ファイルの確認方法と展開版の起動手順](docs/operations.ja.md#起動方法を選ぶ)を先にお読みください。Ubuntu では端末に表示された管理用 URL をブラウザで開きます。予約を操作できる URL なので、手元だけで扱ってください。

## Bot なしで試す

| 最初の画面 | デモの予約とカレンダー（履歴ができる前） |
| --- | --- |
| ![ホームの「デモを試す」と「最初の Bot を登録」](docs/images/home.png) | ![架空の Bot ミントの予約一覧](docs/images/reminders.png) |

1. ホームで **「デモを試す」** を選びます。架空の Bot 2件と予約4件が入り、投稿はアプリの中で完結します。
2. 「ミント」を選ぶと、この Bot の予約3件が表示されます。約2分後、最初の処理が終わると **「送信履歴」** が現れます。「おやつの時間」が[「デモ完了」](docs/images/history.png)になったか見てみましょう。
3. 「デモを終了」で試した内容を消し、ホームに戻ります。

## 自分のサーバーで使う

[Bot の作成から最初の投稿まで](docs/operations.ja.md#最初の-bot-を登録する)を見ながら、許可を得たテスト用チャンネルで一度だけ試しましょう。投稿時刻にはパソコンが起きている必要があります。**Cordette を起動し、Bot を「稼働中」** にしておきます。

[毎日・曜日ごとの予約](docs/operations.ja.md#予約を管理する) · [投稿されないとき](docs/operations.ja.md#困ったとき) · [起動と自動再開](docs/operations.ja.md#アプリ設定を使う) · [バックアップ](docs/operations.ja.md#バックアップを作る)

Cerune で独自の Bot を開発する方は [Discord ライブラリ](packages/discord/README.md)と[サンプルの動かし方](docs/development.ja.md)をご覧ください。

# Discord の投稿先と通知を判定する

[English](README.en.md) · [Cordette での使い方](../../src/discord.ceru)

Bot の権限とチャンネルの設定から、どこに投稿できるかを調べます。メッセージ中の通知指定や、選択したロールに通知できるかも確かめられます。このパッケージの実行には Cerune 0.12.0 があれば十分です。

```cerune
import "pkg:discord::permissions" as p;
import "pkg:discord::messages" as msg;

fn main() -> void {
    member: = p::Member { base: p::VIEW_CHANNEL | p::SEND_MESSAGES };
    same: = p::Overwrite { deny: 0 };
    mute: = p::Overwrite { deny: p::SEND_MESSAGES };
    print(p::can_post(0, member, same, same, same));
    print(p::can_post(0, member, same, same, mute));
    print(msg::has_mention("Hello!"));
    print(msg::can_notify(false, true));
    print(msg::fits_content("Hello! 🌙", 20));
}
```

この例では通常のチャンネルには投稿でき、メンバー個人が投稿を禁止された場合は投稿できません。本文中にメンションはなく、選択した通常ロールは通知可能です。最後の行は20桁の ID のロールに通知する場合の長さを調べます。出力は順に `true`、`false`、`false`、`true`、`true` です。

Cordette を取得済みなら、リポジトリのルートでこの例をそのまま実行できます。サンプルには架空のデータを使っています。

```sh
cerune project run sample --manifest Cerune.toml --allow-read .
```

## 自分のアプリから呼ぶ

1. このフォルダーの `Cerune.toml`、`src`、`tests` をアプリの `vendor/discord` にコピーします。Cerune は読込み時にテストを含む各登録先のファイルがあることを確認します。アプリ側の `Cerune.toml` に次を追加します。

```toml
[dependencies.discord]
path = "vendor/discord"
package = "discord"
version = "0.1.0"
```

2. 上の [サンプル](../../examples/consumer.ceru) をアプリの入口に置きます。依存を固定するプロジェクトでは、[ロックファイルの作り方](https://github.com/Cerune-Lang/Cerune/tree/v0.12.0/examples/project_dependencies)に沿って依存先を確認してください。
3. アプリ名が `sample` なら、そのプロジェクトで `cerune project run sample --manifest Cerune.toml --allow-read .` を実行します。

1ファイルで持ち運ぶ場合は、このディレクトリで次のコマンドを実行します。出力先は新しいファイルを指定してください。

```sh
cerune project pack --manifest Cerune.toml --allow-read . -o discord.cerupkg
```

利用側の `Cerune.toml` と同じ階層に成果物を置きます。上の `path` を `"discord.cerupkg"` に変更し、同じ表に `sha256 = "<確認した64桁の値>"` を追加します。[外部アプリの試験](../../test/package.test.mjs)で、この手順を空のディレクトリから確かめられます。

## 入力を用意する

| 関数 | 入力と戻り値 |
| --- | --- |
| [`permissions::effective`](src/permissions.ceru) | 一般メンバーの基本権限に、全員、所属ロール、本人の順で上書きを適用して `u64` を返す |
| `permissions::can_post` | チャンネルの種類、メンバー、上書き3件を受け取る。テキスト（0）とアナウンス（5）が対象。参加確認中やタイムアウト中は `restricted` を指定。所有者と管理者の扱いを含めて判定する |
| [`messages::has_mention`](src/messages.ceru) | `@everyone`、`@here`、ユーザーやロールへのメンションを含むと `true`。通知の誤送信を防ぐため、大小文字の違いや後ろに文字が続く場合も検出する |
| `messages::can_notify` | 全員のロールか、通知可能かを渡す。通常の通知可能なロールだけが `true` |
| `messages::fits_content(text, role_digits)` | 本文の長さを調べる。通知なしは 0、通知する場合はロール ID の桁数（1〜20）を渡す |
| `messages::fits_units(units, role_digits)` | UTF-16 で数えた本文の長さとロール ID の桁数だけで同じ判定をする |

[Discord の投稿上限は 2,000 文字](https://docs.discord.com/developers/resources/message#create-message)です。ライブラリは入力欄と同じ UTF-16 単位で数え、`桜` は 1、`🌙` は 2 と数えます。通知する場合、先頭に付ける `<@&ID> ` に ID の桁数と記号・空白の 5 単位を使います。20桁なら本文に使えるのは 1〜1,975 単位です。空白だけの本文、メンションの有無、ロールの権限はそれぞれ確認してください。

基本権限は全員ロールと所属ロールの権限をビット OR で集めます。チャンネルの上書きは `Overwrite` の `allow` と `deny` に入れます。複数の所属ロールがある場合、許可同士・拒否同士をそれぞれ OR してから渡します。全員と本人の上書きは個別に渡します。[Discord の権限計算](https://docs.discord.com/developers/topics/permissions)のうち、この用途で扱うのは64ビットまでです。

実際の投稿には、最新の権限と [allowed_mentions](https://docs.discord.com/developers/resources/message#allowed-mentions-object) の指定が必要です。Cordette では [Node.js の接続処理](../../adapters/discord/client.mjs) が認証、REST 通信、レート制限、送信結果の確認を担当します。ライブラリ単体で発生するのは呼出し元へ値を返す計算だけです。

## Cordette で接続を確認する流れ

1. [Node.js の接続処理](../../adapters/discord/client.mjs)の `account(token)` が [Bot の情報](https://docs.discord.com/developers/resources/user#get-current-user)を確認し、[参加中のサーバー](https://docs.discord.com/developers/resources/user#get-current-user-guilds)を一度に最大200件ずつ取得します。サーバーが0件のときも、Bot の名前と[招待リンク](https://docs.discord.com/developers/topics/oauth2#bot-authorization-flow)を受け取れます。招待時に求める権限は「チャンネルを見る」と「メッセージを送信」の2つです。
2. サーバーを選ぶと、`inspect(token, guildId)` が Discord から取得したテキストチャンネルとアナウンスチャンネルに `permissions::can_post` を適用します。投稿できるチャンネルは `channels`、投稿できないチャンネルは `deniedChannels` に入ります。どちらにも目的のチャンネルが見当たらないときは、管理者に [Bot の閲覧権限](https://docs.discord.com/developers/topics/permissions#implicit-permissions)を確認してもらいます。
3. 「投稿先を更新」を選んだときとメッセージの送信前に、`discover(token, guildId)` が最新の投稿先を確認します。Bot トークンは接続処理が扱い、Cerune には権限の数値やチャンネルの種類を渡します。

## パッケージの試験

```sh
cerune project check --manifest Cerune.toml --allow-read .
cerune project test --manifest Cerune.toml --tests Cerune.test.toml --allow-read .
```

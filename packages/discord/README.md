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
}
```

この例では通常のチャンネルには投稿でき、メンバー個人が投稿を禁止された場合は投稿できません。本文中にメンションはなく、選択した通常ロールは通知可能です。出力は順に `true`、`false`、`false`、`true` です。

## 自分のアプリから呼ぶ

1. このフォルダーをアプリの `vendor/discord` にコピーします。アプリ側の `Cerune.toml` に次を追加します。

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

基本権限は全員ロールと所属ロールの権限をビット OR で集めます。チャンネルの上書きは `Overwrite` の `allow` と `deny` に入れます。複数の所属ロールがある場合、許可同士・拒否同士をそれぞれ OR してから渡します。全員と本人の上書きは個別に渡します。[Discord の権限計算](https://docs.discord.com/developers/topics/permissions)のうち、この用途で扱うのは64ビットまでです。

実際の投稿には、最新の権限と [allowed_mentions](https://docs.discord.com/developers/resources/message#allowed-mentions-object) の指定が必要です。Cordette では [Node.js の接続処理](../../adapters/discord/client.mjs) が認証、REST 通信、レート制限、送信結果の確認を担当します。ライブラリ単体で発生するのは呼出し元へ値を返す計算だけです。

## パッケージの試験

```sh
cerune project check --manifest Cerune.toml --allow-read .
cerune project test --manifest Cerune.toml --tests Cerune.test.toml --allow-read .
```

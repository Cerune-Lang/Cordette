# デモを Cerune から起動して終了する

[English](README.en.md)

RC4 の Windows アプリは [Cordette.exe](../../windows/Cordette.cs) がホームを開き、「デモを試す」を押すと架空の Bot と予約が表示されます。この試験では [Cerune のアプリ](src/demo.ceru) が `DEMO` を送ってデモを直接起動します。[テスト](../../scripts/smoke.mjs) は架空の予約を読み、デモの再起動を依頼します。

## Windows で試す

1. [RC3 の Windows ZIP](https://github.com/Cerune-Lang/Cordette/releases/tag/v0.1.0-rc.3) をダウンロードし、同じページの `SHA256SUMS` と照合して `target` に展開します。
2. [子プロセスの起動通知に対応した Cerune](https://github.com/Cerune-Lang/Cerune/pull/661) をビルドします。次の例では Cordette と同じ親フォルダーに Cerune を置き、Cerune で `cargo build --locked --bin cerune` を実行しています。
3. Cordette のルートから PowerShell で実行します。

```powershell
$kit = 'target/Cordette-v0.1.0-rc.3-windows-x64'
& "$kit/runtime/node.exe" scripts/smoke.mjs $kit --session ../Cerune/target/debug/cerune.exe
```

この例では公開済みの RC3 に合わせてホームの確認を省き、デモの動作を確認します。続いて HIR・MIR・SSA・VM の各経路でデモを2回起動します。成功すると各経路の `Verified demo restart and shutdown` と最後に `Cordette demo smoke check passed.` が表示されます。

| 操作 | 確認する結果 |
| --- | --- |
| アプリが標準入力に `DEMO` と改行を書き、先頭行を待つ | 20秒以内にループバックの接続先が届く。上限は改行を含む80バイト |
| テストがサーバーに接続する | キーなしは 403。今回のキーでは 200 と架空の Bot 2件、予約4件 |
| 再起動を依頼する | アプリが標準入力を閉じ、終了コード0と出力を回収する。次のサーバーは前回のキーを拒否する |
| テストの入力を閉じる | 2回目のサーバーも終了し、回収が完了する |

[許可する名前](Cerune.permissions.toml)は `demo` です。テストは展開先の Node.js をその名前で登録し、Windows のシステムディレクトリに関する環境変数だけを渡します。接続先は一時キーを含むため、入出力をパイプでつなぐ上記のコマンドを使ってください。検査結果には経路、起動の順番、終了要求の有無、成否が表示されます。Node.js が通信内容を出力し得る `NODE_DEBUG` や `NODE_DEBUG_NATIVE` が設定されていると、試験は起動前に停止します。

Windows では、直接起動したプログラムが終了コード 0 を返した後に、同じグループ全体に終了を要求する場合があります。`termination_requested` はこの要求の有無を記録します。[終了時の検査](src/receipt.ceru)は、処理の成功、終了コード 0、両方の回収報告の一致と回収完了を確認します。入力は5バイト、標準出力は通知の1行と同じ内容と長さ、標準エラーは0バイトが合格条件です。

[架空の記録を使う試験](tests/receipt.ceru)には Cerune 0.12.0 を使えます。このフォルダーで次のコマンドを実行すると、終了要求のある正常例とない正常例、回収報告の不一致などの異常例を4経路で確認できます。

```shell
cerune project test --manifest Cerune.toml --tests Cerune.test.toml --allow-read .
```

子の制限時間は起動から30秒です。長時間の稼働、実際の Bot の認証、ウィンドウの表示は配布版の担当です。展開版の Cerune 0.12.0 はデモの予約処理に使い、開発版はこのプロジェクトの実行に使います。

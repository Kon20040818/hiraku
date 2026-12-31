# hiraku

[English](README.en.md)

**AIが作ったものを、頼まなくても開きます。**

Claude Codeに作品を直してもらうたびに「開いて」と頼んでいませんか。
hirakuは、Claudeの応答が終わったときに成果物の中身を確かめ、変わっていれば開きます。

```text
あなた: 当たり判定を直して
Claude: 直しました。
▶ GAME.html を開きました
```

## 導入

Node.js 22.20以上が必要です。

```sh
npm install -g https://github.com/Kon20040818/hiraku/archive/refs/heads/main.tar.gz
claude plugin marketplace add Kon20040818/hiraku
claude plugin install hiraku@hiraku
```

次に、開きたいものを登録します。パターンは引用符で囲んでください。

```sh
hiraku add "~/*/dist/*.html" --exclude index.html
```

フォルダを指定すると、中のHTMLがすべて対象になります。
登録した時点であるファイルは開きません。次に中身が変わったときから開きます。

## いつ開くか

- Claude Codeの応答が終わり、登録したファイルの**中身が変わっていた**とき。更新時刻だけの変化では開きません
- 新しく増えたファイルも、パターンに合えば開きます
- 複数変わったら、最後に変わった1つだけを開き、残りは名前を表示します
- `/loop` などの予定があるセッションでは開かず、変わったファイルの名前だけを表示します
- サブエージェントなどが裏で作業中なら、終わるまで待ちます
- 裏でビルドなどのシェルが動いているなら、ファイルの更新が2秒止まってから開きます

どのフォルダでClaude Codeを使っていても、登録したファイルすべてを確かめます。
そのため、別のClaude Codeが作業中のファイルを、途中で開くことがあります。

停止中に変わったものは、再開しても開きません。見たいときは `hiraku` で開いてください。

## コマンド

| コマンド | すること |
|---|---|
| `hiraku` | 最後に変わった成果物を開く |
| `hiraku add <パターン...> [--exclude <パターン>]` | 登録する |
| `hiraku list` | 登録と、見つかったファイルを表示する |
| `hiraku remove <番号>` | 登録を外す |
| `hiraku pause [30m\|2h\|1d]` | 自動で開くのを止める。時間を省くと再開するまで止まる |
| `hiraku resume` | 再開する |

## 注意

ファイルはOSの既定のアプリで開きます。`.exe` などを登録すると、変わるたびに**実行されます**。
自分で作ったものだけが入る場所を登録してください。

## 困ったとき

- 開かない: `hiraku list` で、ファイルが見つかっているか、停止中でないかを確かめる
- それでも開かない: `~/.hiraku/error.log` を見る

設定は `~/.hiraku/` にだけ保存します。外部への通信はしません。

## 対応環境

実機で確認しているのはWindows 11だけです。macOSとLinuxにも対応するつもりで作っていますが、まだ確認していません。

## 外し方

```sh
claude plugin uninstall hiraku@hiraku
claude plugin marketplace remove hiraku
npm uninstall -g hiraku-cli
```

設定も消すなら、`~/.hiraku/` を削除してください。

## ライセンス

[MIT](LICENSE)

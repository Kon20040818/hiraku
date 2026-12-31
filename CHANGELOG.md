# 変更履歴

## 0.1.1 (2027-01-01)

### 直したこと

- 広すぎるパターンの登録を断り、応答後の確認も3秒で打ち切る ([#1](https://github.com/Kon20040818/hiraku/issues/1))
- `/loop` などの予定があるセッションでは開かず、名前だけを表示する ([#2](https://github.com/Kon20040818/hiraku/issues/2))
- 裏のシェルが動いているときは、更新が落ち着いてから開く ([#3](https://github.com/Kon20040818/hiraku/issues/3))
- フォルダを登録すると中のHTMLを対象にし、空と重複の登録を防ぐ ([#4](https://github.com/Kon20040818/hiraku/issues/4))
- ロック待ちで諦めた理由を残し、BOM付きの設定も読む ([#5](https://github.com/Kon20040818/hiraku/issues/5))

### 分かっている問題

- 消えて戻ったファイルと、HTML以外だけの変更の扱い ([#6](https://github.com/Kon20040818/hiraku/issues/6))

## 0.1.0 (2027-01-01)

- 最初の公開

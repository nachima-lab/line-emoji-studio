# LINE絵文字・スタンプ制作室

Phase 0では絵文字・スタンプのシリーズと作品セットを端末内で管理し、制作室用ZIPで作品を複製復元できます。

## 起動・検証

Node.js 24とPython 3を使用します。実行ファイルは `site/` にまとまっており、アプリの利用にnpmやビルドは不要です。

```sh
python3 -m http.server 3000 --directory site
```

ブラウザで `http://localhost:3000/` を開きます。iPhoneでは認証付きCloudプレビューなど、HTTPSの開発URLを使います。IndexedDBと復旧用データはオリジンごとに保持されます。別のURLへ作品を持ち込むときは、ZIPを書き出して複製復元します。

```sh
npm ci
npm test
npx playwright install --with-deps chromium webkit
npm run test:browser
```

自動テストは専用のDB名、一時ブラウザープロファイル、テスト用ローカルURLを使用します。PlaywrightはGitHub Pagesのプロジェクトパス `/line-emoji-studio/` 相当のURLで動作を確認します。

## 構成

| ファイル | 責務 |
| --- | --- |
| `site/index.html` / `style.css` | 日本語のアプリ外枠とモバイル優先のレイアウト |
| `site/js/model.mjs` | シリーズ13項目、個別設計16欄、画像・販売情報、規格定数、各レコードの生成 |
| `site/js/db.mjs` | IndexedDBのストアとトランザクション |
| `site/js/save.mjs` | 書き込みの集約、直列化、状態表示用通知、再試行、入力の復旧 |
| `site/js/backup.mjs` | ZIPの出力・検証、UUIDの再採番と参照の付け替え |
| `site/js/router.mjs` / `views.mjs` / `app.mjs` | ハッシュルーティング、DOM描画、画面操作と状態の連携 |
| `test/unit.test.mjs` / `test/studio.spec.mjs` | 保存・データ・ZIPの自動テストとブラウザ操作 |
| `.github/workflows/` | CI検証、公開用ファイルの成果物化、承認後の手動Pagesデプロイ |

実行時依存はZIPの生成と読み込みに使う **JSZip 3.10.1** のみです。`site/vendor/` にライセンスとともに同梱し、外部CDNを経由せず読み込みます。検証用の **fake-indexeddb 6.2.4** はNode.js上でIndexedDBトランザクションを試すため、**Playwright 1.56.1** はChromiumとWebKitのブラウザ操作を再現するために使用します。

## データと端末内保存

`line-emoji-studio` データベースは `series`、`works`、`images`、`meta` ストアを持ちます。`works` の中に個別設計を保持し、シリーズ・作品・個別設計・画像はUUIDで関連付けます。個別設計には独立した3桁表示番号があります。原画と提出PNGのキャッシュは `images` にBlobとして、画像調整値は同レコードのメタデータとして保存します。無効な空のシリーズ名は編集下書きに保存し、有効な共通設定名を保持します。

シリーズ入力は350msでまとめ、トランザクションが完了した時点で保存済み時刻を記録します。書き込み待ちのテキスト変更を復旧領域（localStorage）へ同期記録し、次回起動時に照合します。画面を離れるときは即時保存を試みます。失敗理由が記録されていれば再読み込み後も表示し、再試行を案内します。復旧領域への記録に失敗した場合は画面に警告が出ます。Web Locksが利用できるブラウザでは、同じブラウザ内の同時編集を1タブに制限します。

iOSによる停止やサイトデータ削除、容量不足、端末障害に備え、画面上の保存完了を確認し、作品ごとにZIPを別の保管先へ保存してください。最終書き出しから7日経つと作品一覧・詳細に更新を案内します。

## バックアップ形式 v1

`LINE制作室_バックアップ_提出不可_*.zip` に、シリーズ、作品、個別設計、履歴、キャラクター基本設計、参照設定、ステータス、販売情報を含む `design.json` を収録します。画像がある場合は `images/<画像UUID>/original` と、利用可能な場合の `submission.png` を収録します。原画の形式・役割と調整値はJSONに保持します。

プレビューには作品名・個数・画像数を表示します。確認後、シリーズ・作品・個別設計・画像を新規UUIDで複製し、関連ストアに単一のトランザクションで保存します。元のテキスト欄と優先ポイント自由文は構造化欄と併存します。スキーマを更新するフェーズではv1互換の読み込みと移行テストを追加してください。

## Pages公開

CIの公開用成果物は `site/` の静的ファイルです。Pagesの公開は、本人の承認後に対象リポジトリを用意し、検証済みブランチを取り込んだ上で **Settings → Pages → Source → GitHub Actions** を選び、mainの **Publish approved main to GitHub Pages** を手動実行します。公開ワークフローはmainでの手動実行を起点とし、リポジトリの公開範囲やPagesが利用可能なプランは公開前に確認します。

検証結果と受け入れ基準の照合は [ACCEPTANCE.md](ACCEPTANCE.md) に記載しています。

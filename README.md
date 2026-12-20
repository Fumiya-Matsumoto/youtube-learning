# YouTube学習

ランニング中や移動中に聞いた YouTube 動画をカテゴリ別にため、エンジニア系の動画は要約とクイズで復習するための自分専用アプリです。設計は「YouTube学習アプリ MVP設計書」に沿っています。

- **構成:** Cloudflare Workers（Hono の API）＋ D1（SQLite）＋ React の PWA。全部 TypeScript
- **ログイン:** Google OAuth（Personal モード）。自分のアカウント 1 つだけがログインできる
- **AI:** 分類は Claude Haiku 5.5、要約・クイズ・サジェストは Claude Sonnet 5.5、文字起こしは Gemini（YouTube URL 入力）

## 作る順番と進み具合

| # | 内容 | 状態 |
|---|------|------|
| 1 | 土台：Workers・D1・PWA の骨組み・Google ログイン | 実装済み |
| 2 | 高評価と「ラン用」リストの同期、iPhone ショートカットからの記録 | 実装済み |
| 3 | Haiku でカテゴリ分け、カテゴリ別・日付順の一覧 | 実装済み |
| 4 | Takeout の視聴履歴の取り込み（まず手動アップロード、のちにドライブ経由） | 手動アップロードは実装済み。ドライブ経由はこれから |
| 5 | エンジニア系を Gemini で文字起こしし、Claude で要約 | 実装済み |
| 6 | 要約からクイズを作り、毎日の間隔反復 | 実装済み |
| 7 | 概要欄に載っている「次の動画」を拾って一覧に出す | 実装済み |

画面の考え方（ペルソナ、ジャーニーマップ、情報設計、ページ設計）は [docs/design.md](docs/design.md) にまとめています。

## 画面

下のタブはアイコン 4 つです。

- **今日:** 今日の復習リングと連続日数、届いた記事、最近聞いた動画
- **次に聞く:** 走る時間（〜15・30・45・60+ 分）で絞った「ラン用」のまだ聞いていない動画と、概要欄の次の動画
- **ライブラリ:** 小分類のタイル（本数と正答率）→ その分類の動画
- **復習:** 今日の 5 問と、分類ごとの定着度

動画の詳細は、動画を見返さなくても 3 分で中身を思い出せる要約記事です（見出し・リード・3 行で・節ごとの本文と補足と表・用語・明日から・概念の定着度とクイズ・次に聞く）。「済み」「いいね」（アプリの中だけの印）、学習の段階（聞いた→読んだ→解いた→定着）、この動画の取組数と正解率も出ます。復習タブには取組数・30 日の正解率・8 週間の推移、ライブラリにはいいね・まだ・済みの近道があります。どこからでも開けます。同期・URL での記録・Takeout・小分類の追加は右上の歯車です。アイコンは [lucide](https://lucide.dev/)（lucide-react）を使っています。

## フォルダ構成

```
src/worker/      API（Cloudflare Worker, Hono）
  auth/          Google ログインとセッション
  youtube/       YouTube Data API の呼び出しと URL の読み取り
  sync/          定期同期（高評価・「ラン用」リスト）
  ai/            Claude での分類・要約・クイズ作り、Gemini での文字起こし
  review/        毎日の復習（ts-fsrs による間隔反復）
  learning/      今日の画面・次に聞く・概念ごとの定着度の集計
  videos/        動画と「触れた記録」の保存、共有メニューからの記録
  lib/           暗号化などの小物
src/web/         画面（React の PWA、アイコンは lucide-react）
src/shared/      画面と API の両方で使うコード（Takeout の読み取り）
public/          manifest・Service Worker・アイコン
migrations/      D1 のテーブル定義
test/            テスト（Workers のランタイム上で動く）
```

## ご自身でやっていただく準備

アカウント作成、鍵の発行、Cloudflare へのデプロイはご自身の操作になります。全部使うには 1〜7 が必要です。6 と 7 がなくても、同期・記録・一覧・Takeout の取り込みは動きます（分類と要約だけが止まります）。

### 1. Google Cloud（ログインと YouTube の読み取り）

1. [Google Cloud Console](https://console.cloud.google.com/) で新しいプロジェクトを作る（例：`youtube-learning`）
2. 「API とサービス」→「ライブラリ」で次の 2 つを有効にする
   - YouTube Data API v3
   - Google Drive API（ステップ4で Takeout のファイルを読むため）
3. 「Google Auth Platform」（OAuth 同意画面）を設定する
   - アプリ名と自分のメールアドレスを入れる
   - 「対象（Audience）」で公開対象を **Personal（個人用）** にする。テスト状態のままだと 7 日ごとに再ログインが必要になる
   - 「データアクセス（スコープ）」に次を追加する：`openid`、`email`、`.../auth/youtube.readonly`、`.../auth/drive.readonly`
4. 「クライアント」→「クライアントを作成」で種類を **ウェブ アプリケーション** にし、「承認済みのリダイレクト URI」に次を入れる
   - `http://localhost:8787/auth/callback`（手元で動かす用）
   - `https://youtube-learning.<あなたのサブドメイン>.workers.dev/auth/callback`（デプロイ後の URL。手順2の最後で分かる）
5. 表示された **クライアント ID** と **クライアント シークレット** を控える

### 2. Cloudflare（API と DB の置き場所）

```sh
npm ci                                  # 依存パッケージを入れる
npx wrangler login                      # ブラウザで Cloudflare にログイン（アカウントがなければ作成）
npx wrangler d1 create youtube-learning # 表示された database_id を wrangler.jsonc に貼る
npm run db:migrate:remote               # テーブルを作る
```

秘密の値は `wrangler secret put` で登録します（Git には入りません）。

```sh
openssl rand -base64 32 | npx wrangler secret put SESSION_SECRET
openssl rand -base64 32 | npx wrangler secret put TOKEN_ENCRYPTION_KEY
npx wrangler secret put GOOGLE_CLIENT_ID      # 1-5 で控えた値を貼る
npx wrangler secret put GOOGLE_CLIENT_SECRET
npx wrangler secret put ALLOWED_EMAIL         # ログインを許可する自分の Gmail アドレス
```

デプロイ：

```sh
npm run deploy
```

表示された `https://youtube-learning.<サブドメイン>.workers.dev` を、1-4 のリダイレクト URI に入れておきます。

`TOKEN_ENCRYPTION_KEY` を変えると、保存済みの Google のトークンが読めなくなります。その場合はもう一度ログインすれば直ります。

### 3. iPhone のホーム画面に置く

Safari でデプロイした URL を開き、「Google でログイン」→ 共有ボタン →「ホーム画面に追加」。以後はアプリのように全画面で開けます。

### 4. 「ラン用」リストと iPhone のショートカット

**YouTube 側：** YouTube アプリで「ラン用」という名前の再生リストを作ります（非公開で大丈夫）。「後で見る」の代わりにここへ保存すると、4 時間ごとに取り込まれます。名前を変えたいときは `wrangler.jsonc` の `RUN_PLAYLIST_TITLE` を書き換えます。高評価した動画も同じタイミングで取り込まれます。画面の「今すぐ同期」でもすぐ取り込めます。

**合言葉を作る：** ショートカットから記録するときの合言葉を作り、Cloudflare に登録します。表示された値はショートカットの設定で使うので控えておきます。

```sh
openssl rand -hex 32                     # 表示された値を控える
npx wrangler secret put CAPTURE_TOKEN    # 控えた値を貼る
```

**ショートカットを作る（iPhone の「ショートカット」アプリ）：**

1. 右上の「＋」で新しいショートカットを作り、名前を「YT学習に記録」にする
2. 下の「ⓘ」から「共有シートに表示」をオンにし、受け取る種類を「URL」と「テキスト」だけにする
3. アクション「URL の内容を取得」を追加して、次のように設定する
   - URL：`https://youtube-learning.<サブドメイン>.workers.dev/api/capture`
   - 方法：`POST`
   - ヘッダ：キー `Authorization`、値 `Bearer 控えた合言葉`
   - 本文を要求：`JSON`、キー `url`、値に「ショートカットの入力」を選ぶ
4. アクション「辞書の値を取得」を追加し、キーを `message`、辞書を前の「URL の内容」にする
5. アクション「通知を表示」を追加し、本文に「辞書の値」を入れる

YouTube アプリで動画の「共有」→「YT学習に記録」を押すと、「『動画タイトル』を記録しました」と通知が出ます。同じ動画を 10 分以内に 2 回送っても 1 回分として扱います。

### 5. 視聴履歴を取り込む（Google Takeout）

1. [Google Takeout](https://takeout.google.com/) で「選択をすべて解除」し、「YouTube と YouTube Music」だけを選ぶ
2. 「すべての YouTube データを含めます」で **履歴** だけを残し、「複数の形式」で履歴の形式を **JSON** にする
3. 書き出しが終わったら zip をダウンロードし、iPhone の「ファイル」アプリで開いて展開する
4. アプリの「設定」タブ →「watch-history.json を選ぶ」で、`Takeout/YouTube と YouTube Music/履歴/watch-history.json` を選ぶ

ファイルはスマホの中で読み、必要な項目（動画 ID・視聴日時・タイトル・チャンネル名）だけを 500 件ずつ送ります。広告と削除済みの動画は除き、YouTube Music は既定で除きます。取り込む期間は既定で直近 1 年です。同じファイルを何度入れても重複しません。タイトルの取得と分類は次の同期（または「今すぐ同期」）で進みます。

### 6. Anthropic Console（ステップ3から）

1. [Claude Console](https://console.anthropic.com/) でアカウントを作り、前払いのクレジットを入れる（claude.ai の契約とは別）
2. 「Limits」でワークスペースの月の支出上限を **$10** にする
3. API キーを作り、`npx wrangler secret put ANTHROPIC_API_KEY` で登録する

### 7. Gemini（ステップ5から）

[Google AI Studio](https://aistudio.google.com/) で API キーを作り、`npx wrangler secret put GEMINI_API_KEY` で登録する。モデルは `wrangler.jsonc` の `GEMINI_MODEL`（既定 `gemini-3.8-flash`）で変えられます。YouTube の URL 入力はプレビュー機能で、無料枠の入出力は Google の改善に使われる場合があります。

## 手元で動かす

```sh
cp .dev.vars.example .dev.vars   # 値を入れる（Google のクライアントは 1 と同じものでよい）
npm run db:migrate:local
npm run dev                      # http://localhost:8787 を開く
```

`npm run dev` は画面のビルド（変更を監視）と `wrangler dev` を同時に動かします。

## カテゴリ分けのしくみ

- 定期同期のあと、まだカテゴリのない動画を分類します。入力はタイトル・チャンネル名・タグ・概要欄の冒頭（1,200 字）だけで、文字起こしは使いません
- 1 回の呼び出しで 25 本ずつ Claude Haiku 5.5 に渡し、固定のカテゴリ一覧（`migrations/0001_init.sql`）から 1 つ選ばせます。一覧にない名前は返せない形（構造化出力）にしています
- 画面で分類を直すとき「このチャンネルの動画は今後もこの分類にする」をオンにすると、そのチャンネルの動画は以後 AI を使わずに同じ分類になります
- 初回の高評価 1,000 件は 1 回の同期で 200 本ずつ分類し、数回の同期で終わります。費用は 1,000 本で数セント程度の見込みです
- `ANTHROPIC_API_KEY` が未登録の間は分類だけ止まり、同期と記録はそのまま動きます

## 要約とクイズのしくみ

1. **対象を選ぶ:** エンジニア系で、直近 30 日に高評価・「ラン用」・記録のどれかで触れた、1 分〜2 時間の動画。Takeout の履歴だけで入った動画は自動では要約しません（動画の画面の「今すぐ要約する」なら可能）
2. **文字起こし:** Gemini に YouTube の URL を渡し、時刻付きで書き起こしてもらう。公開動画のみ。無料枠は 1 日 8 時間分
3. **要約とクイズ:** 文字起こしを Claude Sonnet 5.5 に 1 回渡し、3 分で読める要約記事（見出し・リード・3 行・時刻付きの節ごとの本文と要点・補足・表・用語・明日から使えること）、学べる概念、概念ごとの問題 1〜3 問、次に学ぶとよいことを、決まった形の JSON で受け取る。問題は文字起こしに書いてあることだけで答えられるものにしている
4. **復習:** 問題は翌日の朝 4 時（日本時間）から出題。1 日 5 問、同じ概念は 1 日 1 問まで。「分からない／自信ない／分かる／簡単」の自己評価で、FSRS（ts-fsrs）が次の出題日を決める。記述式は Claude が「合格／惜しい／不合格」で採点し、それを参考に自己評価する

**費用の上限:** 自動の要約は月 60 本まで（`wrangler.jsonc` の `SUMMARY_MONTHLY_LIMIT`）。記事の分だけ出力が増え、1 本あたり約 $0.1 なので月 $6 前後、分類と採点を足しても $10 に収まる見込みです（見込みの値です。実際の額は Console で確かめてください）。念のため Anthropic Console 側でも上限 $10 を設定してください（準備 6）。Claude Sonnet 5.5 が安全上の理由で要約を断ったときは、サーバー側で別のモデルが引き継ぐ設定（server-side fallback）にしています。

定期実行は 2 本です。毎時 0 分（4 時間ごと）に同期と分類、その 30 分後に要約を 1 回 3 本まで行います。

## 次の動画

高評価・「ラン用」・記録した動画の概要欄にある YouTube 動画のリンクを拾い、まだ見ていないものだけを「最近」タブの「次に見る動画」に出します（1 本の動画から最大 8 本、削除済みの動画は除く）。「候補から外す」で消せます。

## API の一覧

| メソッド | パス | 認証 | 内容 |
|----------|------|------|------|
| GET | `/auth/login` | なし | Google ログインを始める |
| POST | `/auth/logout` | セッション | ログアウト |
| GET | `/api/me` | セッション | ログイン中のアカウント |
| GET | `/api/videos` | セッション | 最後に触れた日時の新しい順の動画（`limit`・`before`・`major`・`minor`・`filter=favorite・todo・done`） |
| POST | `/api/videos/capture` | セッション | URL を貼って記録（`{"url": "..."}`） |
| GET / POST | `/api/sync` | セッション | 最後の同期結果を見る／今すぐ同期して分類する |
| GET / POST | `/api/categories` | セッション | カテゴリと本数の一覧／小分類を追加する（`{"major", "minor"}`） |
| PATCH | `/api/videos/:id/category` | セッション | 分類を手で直す（`{"major", "minor", "applyToChannel"}`） |
| POST | `/api/classify` | セッション | 未分類の動画だけ今すぐ分類する |
| GET | `/api/takeout` | セッション | 前回の Takeout 取り込み結果 |
| GET | `/api/videos/:id` | セッション | 動画の詳細・要約・概念・概要欄の動画 |
| POST | `/api/videos/:id/summarize` | セッション | その動画を今すぐ文字起こしして要約する |
| POST | `/api/summarize` | セッション | 自動要約の対象を今すぐ処理する |
| GET | `/api/review/today` | セッション | 今日の復習（最大 5 問） |
| POST | `/api/review/:cardId/answer` | セッション | 自己評価を記録（`{"rating": 1-4}`） |
| POST | `/api/review/:cardId/grade` | セッション | 記述式の答えを Claude が採点（`{"answer": "..."}`） |
| GET | `/api/mastery` | セッション | カテゴリ別の定着度（直近 30 日の正答率） |
| GET | `/api/home` | セッション | 今日の復習の残り・連続日数・届いた記事 |
| GET | `/api/stats` | セッション | 取組数・正解率・週ごとの推移・段階ごとの本数 |
| POST | `/api/videos/:id/watched` | セッション | 済みにする（`{"on": false}` で未に戻す） |
| POST | `/api/videos/:id/favorite` | セッション | いいねを付ける（`{"on": false}` で外す） |
| POST | `/api/videos/:id/read` | セッション | 記事を読んだと記録する |
| GET | `/api/queue` | セッション | 「ラン用」のまだ聞いていない動画 |
| GET | `/api/videos/:id/cards` | セッション | その動画の問題（この動画でクイズ） |
| GET | `/api/next` | セッション | まだ見ていない「次の動画」 |
| POST | `/api/next/:videoId/dismiss` | セッション | 候補から外す |
| POST | `/api/takeout/import` | セッション | 視聴履歴を最大 500 件ずつ登録（`{"entries": [{videoId, watchedAt, title, channelTitle}]}`） |
| POST | `/api/capture` | `Bearer CAPTURE_TOKEN` | ショートカットから記録（JSON の `url`・フォーム・プレーンテキストのどれでも可） |

## テストと型チェック

```sh
npm test           # Workers のランタイム（Miniflare）上でテストを実行
npm run typecheck
```

## 秘密の値の一覧

| 名前 | 使う場所 | 作り方 |
|------|----------|--------|
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | Google ログイン | 準備 1 |
| `ALLOWED_EMAIL` | ログインを許可するアカウント | 自分の Gmail アドレス |
| `SESSION_SECRET` | セッションの保護 | `openssl rand -base64 32` |
| `TOKEN_ENCRYPTION_KEY` | Google のトークンを D1 に暗号化して保存 | `openssl rand -base64 32` |
| `CAPTURE_TOKEN` | iPhone のショートカットからの記録 | `openssl rand -hex 32`（準備 4） |
| `ANTHROPIC_API_KEY` | 分類・要約・クイズ（ステップ3〜） | 準備 6 |
| `GEMINI_API_KEY` | 文字起こし（ステップ5〜） | 準備 7 |

どれも `wrangler secret put` で登録し、リポジトリには書きません。手元用の `.dev.vars` も Git に入らない設定です。

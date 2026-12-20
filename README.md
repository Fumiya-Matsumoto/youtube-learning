# YouTube学習

ランニング中や移動中に聞いた YouTube 動画をカテゴリ別にため、エンジニア系の動画は要約とクイズで復習するための自分専用アプリです。設計は「YouTube学習アプリ MVP設計書」に沿っています。

- **構成:** Cloudflare Workers（Hono の API）＋ D1（SQLite）＋ React の PWA。全部 TypeScript
- **ログイン:** Google OAuth（Personal モード）。自分のアカウント 1 つだけがログインできる
- **AI:** 分類は Claude Haiku 5.5、要約・クイズ・サジェストは Claude Sonnet 5.5、文字起こしは Gemini（YouTube URL 入力）

## 作る順番と進み具合

| # | 内容 | 状態 |
|---|------|------|
| 1 | 土台：Workers・D1・PWA の骨組み・Google ログイン | このPR |
| 2 | 高評価と「ラン用」リストの同期、iPhone ショートカットからの記録 | これから |
| 3 | Haiku でカテゴリ分け、カテゴリ別・日付順の一覧 | これから |
| 4 | Takeout の視聴履歴の取り込み（まず手動アップロード、のちにドライブ経由） | これから |
| 5 | エンジニア系を Gemini で文字起こしし、Claude で要約 | これから |
| 6 | 要約からクイズを作り、毎日の間隔反復 | これから |
| 7 | 概要欄に載っている「次の動画」を拾って一覧に出す | これから |

## フォルダ構成

```
src/worker/      API（Cloudflare Worker, Hono）
  auth/          Google ログインとセッション
  lib/           暗号化などの小物
src/web/         画面（React の PWA）
public/          manifest・Service Worker・アイコン
migrations/      D1 のテーブル定義
test/            テスト（Workers のランタイム上で動く）
```

## ご自身でやっていただく準備

アカウント作成、鍵の発行、Cloudflare へのデプロイはご自身の操作になります。今の段階（ステップ1）で必要なのは 1〜3 です。4 と 5 は該当するステップの前で大丈夫です。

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

### 4. Anthropic Console（ステップ3から）

1. [Claude Console](https://console.anthropic.com/) でアカウントを作り、前払いのクレジットを入れる（claude.ai の契約とは別）
2. 「Limits」でワークスペースの月の支出上限を **$10** にする
3. API キーを作り、`npx wrangler secret put ANTHROPIC_API_KEY` で登録する

### 5. Gemini（ステップ5から）

[Google AI Studio](https://aistudio.google.com/) で API キーを作り、`npx wrangler secret put GEMINI_API_KEY` で登録する。

## 手元で動かす

```sh
cp .dev.vars.example .dev.vars   # 値を入れる（Google のクライアントは 1 と同じものでよい）
npm run db:migrate:local
npm run dev                      # http://localhost:8787 を開く
```

`npm run dev` は画面のビルド（変更を監視）と `wrangler dev` を同時に動かします。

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
| `ANTHROPIC_API_KEY` | 分類・要約・クイズ（ステップ3〜） | 準備 4 |
| `GEMINI_API_KEY` | 文字起こし（ステップ5〜） | 準備 5 |

どれも `wrangler secret put` で登録し、リポジトリには書きません。手元用の `.dev.vars` も Git に入らない設定です。

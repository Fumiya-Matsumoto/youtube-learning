-- 土台のテーブル。時刻はすべて UNIX ミリ秒（INTEGER）

-- 自分の Google アカウント（1行だけ）。トークンは暗号化して保存する
CREATE TABLE google_account (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  email TEXT NOT NULL,
  refresh_token_enc TEXT,
  access_token_enc TEXT,
  access_token_expires_at INTEGER,
  scope TEXT,
  updated_at INTEGER NOT NULL
);

-- ログインセッション。Cookie の値そのものは保存せず、ハッシュだけ持つ
CREATE TABLE sessions (
  id_hash TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX idx_sessions_expires_at ON sessions (expires_at);

-- 動画 1 本につき 1 行（YouTube の動画 ID が主キー）
CREATE TABLE videos (
  id TEXT PRIMARY KEY,
  title TEXT,
  description TEXT,
  channel_id TEXT,
  channel_title TEXT,
  tags TEXT,                 -- JSON 配列
  duration_seconds INTEGER,
  published_at INTEGER,
  category_major TEXT,
  category_minor TEXT,
  category_source TEXT,      -- 'ai' | 'channel' | 'manual'
  categorized_at INTEGER,
  metadata_fetched_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_videos_category ON videos (category_major, category_minor);
CREATE INDEX idx_videos_channel ON videos (channel_id);

-- 「いつ、どの経路でその動画に触れたか」。同じ動画が複数行になってよい
CREATE TABLE video_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  video_id TEXT NOT NULL REFERENCES videos (id) ON DELETE CASCADE,
  source TEXT NOT NULL,      -- 'like' | 'playlist' | 'capture' | 'takeout'
  occurred_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (video_id, source, occurred_at)
);
CREATE INDEX idx_video_events_occurred_at ON video_events (occurred_at);
CREATE INDEX idx_video_events_video ON video_events (video_id);

-- 固定の 2 階層カテゴリ。小分類は設定画面から増やせる
CREATE TABLE categories (
  major TEXT NOT NULL,
  minor TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (major, minor)
);

INSERT INTO categories (major, minor, sort_order) VALUES
  ('エンジニア', 'インフラ・クラウド', 10),
  ('エンジニア', 'AI・機械学習', 20),
  ('エンジニア', 'ソフトウェア設計', 30),
  ('エンジニア', 'フロントエンド', 40),
  ('エンジニア', 'データエンジニアリング', 50),
  ('エンジニア', 'キャリア・その他', 60),
  ('陸上・ランニング', '駅伝予想・ニュース', 110),
  ('陸上・ランニング', 'インタビュー（現役）', 120),
  ('陸上・ランニング', 'インタビュー（OB・過去）', 130),
  ('陸上・ランニング', 'トレーニング理論', 140),
  ('陸上・ランニング', 'レース中継・解説', 150),
  ('その他', 'その他', 900);

-- チャンネルごとの「いつもこの分類」。手で直したらここに入れて次回から優先する
CREATE TABLE channel_categories (
  channel_id TEXT PRIMARY KEY,
  major TEXT NOT NULL,
  minor TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

-- 同期の続きや最終実行時刻などを覚えておく汎用テーブル
CREATE TABLE sync_state (
  key TEXT PRIMARY KEY,
  value TEXT,
  updated_at INTEGER NOT NULL
);

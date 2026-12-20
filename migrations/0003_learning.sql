-- ステップ5〜7：文字起こし・要約・概念・クイズ（間隔反復）・次の動画

-- 要約の進み具合（エンジニア系だけが対象）
ALTER TABLE videos ADD COLUMN summary_status TEXT;          -- NULL | 'done' | 'failed'
ALTER TABLE videos ADD COLUMN summary_attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE videos ADD COLUMN summary_error TEXT;
-- 概要欄から「次の動画」を拾ったか
ALTER TABLE videos ADD COLUMN next_extracted_at INTEGER;

CREATE TABLE transcripts (
  video_id TEXT PRIMARY KEY REFERENCES videos (id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  source TEXT NOT NULL,      -- 'gemini'
  model TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE summaries (
  video_id TEXT PRIMARY KEY REFERENCES videos (id) ON DELETE CASCADE,
  short TEXT NOT NULL,          -- JSON: 3 行要約
  chapters TEXT NOT NULL,       -- JSON: [{startSeconds, title, points[]}]
  next_to_learn TEXT NOT NULL,  -- JSON: 次に学ぶとよいこと
  model TEXT NOT NULL,
  input_tokens INTEGER,
  output_tokens INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_summaries_created_at ON summaries (created_at);

-- 復習の単位になる「概念」。同じ概念を複数の動画で聞いたらまとめて扱う
CREATE TABLE concepts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key TEXT NOT NULL UNIQUE,     -- 表記ゆれを抑えた比較用の名前（小文字・空白なし）
  name TEXT NOT NULL,
  category_major TEXT,
  category_minor TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE concept_videos (
  concept_id INTEGER NOT NULL REFERENCES concepts (id) ON DELETE CASCADE,
  video_id TEXT NOT NULL REFERENCES videos (id) ON DELETE CASCADE,
  explanation TEXT,
  PRIMARY KEY (concept_id, video_id)
);

-- クイズの問題カード。FSRS（間隔反復）の状態を JSON で持ち、次の出題日だけ列にする
CREATE TABLE quiz_cards (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  concept_id INTEGER NOT NULL REFERENCES concepts (id) ON DELETE CASCADE,
  video_id TEXT NOT NULL REFERENCES videos (id) ON DELETE CASCADE,
  kind TEXT NOT NULL,           -- 'choice' | 'short' | 'why'
  question TEXT NOT NULL,
  choices TEXT,                 -- JSON（四択のときだけ）
  answer TEXT NOT NULL,
  explanation TEXT NOT NULL,
  evidence_seconds INTEGER,     -- 聞き直す場所（動画の何秒目か）
  fsrs TEXT NOT NULL,           -- ts-fsrs の Card（JSON）
  due INTEGER NOT NULL,
  reps INTEGER NOT NULL DEFAULT 0,
  lapses INTEGER NOT NULL DEFAULT 0,
  last_review INTEGER,
  suspended INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_quiz_cards_due ON quiz_cards (suspended, due);
CREATE INDEX idx_quiz_cards_concept ON quiz_cards (concept_id);

CREATE TABLE review_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  card_id INTEGER NOT NULL REFERENCES quiz_cards (id) ON DELETE CASCADE,
  rating INTEGER NOT NULL,      -- 1 分からない / 2 自信ない / 3 分かる / 4 簡単
  answer_text TEXT,
  grade TEXT,                   -- 記述式の Claude の採点：'pass' | 'close' | 'fail'
  grade_comment TEXT,
  reviewed_at INTEGER NOT NULL
);
CREATE INDEX idx_review_logs_reviewed_at ON review_logs (reviewed_at);

-- 概要欄に載っている「次の動画」の候補
CREATE TABLE next_videos (
  source_video_id TEXT NOT NULL REFERENCES videos (id) ON DELETE CASCADE,
  video_id TEXT NOT NULL,
  title TEXT,
  channel_title TEXT,
  duration_seconds INTEGER,
  position INTEGER NOT NULL,
  dismissed INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (source_video_id, video_id)
);
CREATE INDEX idx_next_videos_video ON next_videos (video_id);

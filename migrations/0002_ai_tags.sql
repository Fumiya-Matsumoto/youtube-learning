-- AI が付ける自由なタグ（固定カテゴリとは別。JSON 配列）
ALTER TABLE videos ADD COLUMN ai_tags TEXT;
-- 分類に失敗した回数。何度も失敗する動画で毎回お金を使わないため
ALTER TABLE videos ADD COLUMN categorize_attempts INTEGER NOT NULL DEFAULT 0;
CREATE INDEX idx_videos_uncategorized ON videos (category_major) WHERE category_major IS NULL;

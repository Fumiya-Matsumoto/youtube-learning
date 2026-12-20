-- 学習の記録を増やす：答えが合っていたか、動画の「済み」「いいね」、記事を読んだか

-- 四択は選んだ答えと正解が同じか、記述式は AI の採点が「合格」か、一問一答は自己評価が「分かる」以上か
ALTER TABLE review_logs ADD COLUMN correct INTEGER;
UPDATE review_logs SET correct = CASE WHEN rating >= 3 THEN 1 ELSE 0 END;
CREATE INDEX idx_review_logs_card ON review_logs (card_id, reviewed_at);

-- watched：1 = 済みにした、0 = 未に戻した、NULL = 自分では決めていない（視聴履歴があれば済みとみなす）
ALTER TABLE videos ADD COLUMN watched INTEGER;
ALTER TABLE videos ADD COLUMN watched_at INTEGER;
-- アプリの中だけのいいね（YouTube の高評価とは別）
ALTER TABLE videos ADD COLUMN favorite_at INTEGER;
-- 要約記事を最後まで読んだ時刻
ALTER TABLE videos ADD COLUMN article_read_at INTEGER;
CREATE INDEX idx_videos_favorite ON videos (favorite_at) WHERE favorite_at IS NOT NULL;

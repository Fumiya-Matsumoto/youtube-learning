-- 要約を「3 分で読める記事」にする。見出し・リード・用語・明日から使えることを JSON でまとめて持つ
-- 章（chapters）は本文・補足・表も持つ記事の節になる（古い要約はそのまま読める）
ALTER TABLE summaries ADD COLUMN article TEXT;

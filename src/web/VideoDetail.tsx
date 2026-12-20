import { useCallback, useEffect, useState } from "react";
import { apiGet, apiPost } from "./api";
import { formatDuration } from "./format";
import { formatTimestamp, youtubeUrl } from "./nav";

interface Detail {
  video: {
    id: string;
    title: string | null;
    channel_title: string | null;
    duration_seconds: number | null;
    category_major: string | null;
    category_minor: string | null;
    summary_status: string | null;
    summary_error: string | null;
    ai_tags: string[];
  };
  summary: {
    short: string[];
    chapters: { startSeconds: number; title: string; points: string[] }[];
    nextToLearn: string[];
  } | null;
  concepts: { id: number; name: string; explanation: string | null; cards: number }[];
  nextVideos: { video_id: string; title: string | null; channel_title: string | null; duration_seconds: number | null }[];
}

export function VideoDetail({ id, onBack }: { id: string; onBack: () => void }) {
  const [data, setData] = useState<Detail | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(() => apiGet<Detail>(`/api/videos/${id}`).then(setData), [id]);
  useEffect(() => {
    void load();
  }, [load]);

  async function summarize() {
    setBusy(true);
    setMessage("文字起こしと要約をしています。長い動画だと数分かかります…");
    try {
      await apiPost(`/api/videos/${id}/summarize`);
      setMessage(null);
      await load();
    } catch {
      setMessage("要約できませんでした。公開されていない動画や、とても長い動画は要約できないことがあります。");
    } finally {
      setBusy(false);
    }
  }

  if (!data) return <p className="muted">読み込み中…</p>;
  const v = data.video;
  return (
    <>
      <section className="card">
        <button type="button" className="link back" onClick={onBack}>
          ‹ 戻る
        </button>
        <a href={youtubeUrl(v.id)} target="_blank" rel="noreferrer">
          <img className="hero" src={`https://i.ytimg.com/vi/${v.id}/mqdefault.jpg`} alt="" />
        </a>
        <h2>{v.title ?? v.id}</h2>
        <p className="muted">
          {[v.channel_title, formatDuration(v.duration_seconds), v.category_minor].filter(Boolean).join(" · ")}
        </p>
        {v.ai_tags.length > 0 && (
          <div className="tags">
            {v.ai_tags.map((t) => (
              <span key={t} className="tag">
                {t}
              </span>
            ))}
          </div>
        )}
      </section>

      {data.summary ? (
        <>
          <section className="card">
            <h2>要約</h2>
            <ul className="bullets">
              {data.summary.short.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ul>
          </section>
          <section className="card">
            <h2>章ごとの要点</h2>
            {data.summary.chapters.map((c) => (
              <div key={`${c.startSeconds}-${c.title}`} className="chapter">
                <a href={youtubeUrl(v.id, c.startSeconds)} target="_blank" rel="noreferrer">
                  {formatTimestamp(c.startSeconds)}
                </a>{" "}
                <strong>{c.title}</strong>
                <ul className="bullets">
                  {c.points.map((p) => (
                    <li key={p}>{p}</li>
                  ))}
                </ul>
              </div>
            ))}
          </section>
          {data.concepts.length > 0 && (
            <section className="card">
              <h2>この動画で学べること</h2>
              {data.concepts.map((c) => (
                <p key={c.id}>
                  <strong>{c.name}</strong>
                  {c.explanation ? `：${c.explanation}` : ""}
                  <span className="muted">（問題 {c.cards}）</span>
                </p>
              ))}
            </section>
          )}
          {data.summary.nextToLearn.length > 0 && (
            <section className="card">
              <h2>次に学ぶとよいこと</h2>
              <div className="tags">
                {data.summary.nextToLearn.map((t) => (
                  <span key={t} className="tag">
                    {t}
                  </span>
                ))}
              </div>
            </section>
          )}
        </>
      ) : (
        v.category_major === "エンジニア" && (
          <section className="card">
            <p className="muted">
              {v.summary_status === "failed"
                ? "この動画は要約できませんでした。"
                : "まだ要約していません。最近高評価・保存・記録したエンジニア系の動画は、自動で要約されます。"}
            </p>
            <button type="button" className="button small" disabled={busy} onClick={summarize}>
              {busy ? "要約中…" : "今すぐ要約する"}
            </button>
            {message && <p className="muted">{message}</p>}
          </section>
        )
      )}

      {data.nextVideos.length > 0 && (
        <section className="card">
          <h2>概要欄に載っている動画</h2>
          <NextList items={data.nextVideos.map((n) => ({ videoId: n.video_id, title: n.title, channelTitle: n.channel_title, durationSeconds: n.duration_seconds }))} />
        </section>
      )}
    </>
  );
}

export function NextList({
  items,
  onDismiss,
}: {
  items: { videoId: string; title: string | null; channelTitle: string | null; durationSeconds: number | null; sourceTitle?: string | null }[];
  onDismiss?: (id: string) => void;
}) {
  return (
    <ul className="videos">
      {items.map((n) => (
        <li key={n.videoId} className="video">
          <a href={youtubeUrl(n.videoId)} target="_blank" rel="noreferrer">
            <img src={`https://i.ytimg.com/vi/${n.videoId}/mqdefault.jpg`} alt="" loading="lazy" />
          </a>
          <div className="meta">
            <a className="title" href={youtubeUrl(n.videoId)} target="_blank" rel="noreferrer">
              {n.title ?? n.videoId}
            </a>
            <div className="sub">{[n.channelTitle, formatDuration(n.durationSeconds)].filter(Boolean).join(" · ")}</div>
            {n.sourceTitle && <div className="sub">「{n.sourceTitle}」の概要欄から</div>}
            {onDismiss && (
              <button type="button" className="link inline" onClick={() => onDismiss(n.videoId)}>
                候補から外す
              </button>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}

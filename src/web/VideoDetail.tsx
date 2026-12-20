import { Brain, CalendarClock, Compass, Lightbulb, ListTree, Pencil, Play, RefreshCw, Sparkles, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { apiGet, apiPost, type VideoDetailData } from "./api";
import { CategoryPicker } from "./CategoryPicker";
import { formatDay, formatDue, formatDuration } from "./format";
import { formatTimestamp, thumbUrl, useNav, youtubeUrl } from "./nav";
import { CategoryBadge, Dots, Section, SourceIcons, tone, VideoRow } from "./ui";

export function VideoDetail({ id }: { id: string }) {
  const nav = useNav();
  const [data, setData] = useState<VideoDetailData | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);

  const load = useCallback(() => apiGet<VideoDetailData>(`/api/videos/${id}`).then(setData), [id]);
  useEffect(() => {
    void load();
  }, [load]);

  async function summarize() {
    setBusy(true);
    setMessage("文字起こしと要約をしています。長い動画は数分かかります");
    try {
      await apiPost(`/api/videos/${id}/summarize`);
      setMessage(null);
      await load();
    } catch {
      setMessage("要約できませんでした（非公開の動画などは対象外です）");
    } finally {
      setBusy(false);
    }
  }

  if (!data) return <div className="loading" />;
  const v = data.video;
  const cards = data.concepts.reduce((n, c) => n + c.cards, 0);
  const related = data.concepts
    .flatMap((c) => c.otherVideos)
    .filter((x, i, arr) => arr.findIndex((y) => y.id === x.id) === i);

  return (
    <div className="detail">
      <a className={`hero t-${tone(v.category_major)}`} href={youtubeUrl(v.id)} target="_blank" rel="noreferrer" aria-label="YouTube で再生">
        <img src={thumbUrl(v.id)} alt="" />
        <span className="hero-play">
          <Play size={30} fill="currentColor" />
        </span>
        {v.duration_seconds != null && <span className="dur">{formatDuration(v.duration_seconds)}</span>}
      </a>

      <div className="detail-head">
        <h1>{v.title ?? v.id}</h1>
        <div className="meta-line">
          <button type="button" className="cat-pill" onClick={() => setEditing(true)} aria-label="分類を直す">
            <CategoryBadge major={v.category_major} minor={v.category_minor} size={14} />
            <span>{v.category_minor ?? "未分類"}</span>
            <Pencil size={12} />
          </button>
          <SourceIcons sources={data.sources} />
          {data.lastSeenAt && <span className="muted small">{formatDay(data.lastSeenAt)}</span>}
        </div>
        <p className="muted small">{v.channel_title}</p>
      </div>

      {data.summary ? (
        <>
          <section className="summary-box">
            {data.summary.short.map((s, i) => (
              <p key={s}>
                <span className="num">{i + 1}</span>
                {s}
              </p>
            ))}
          </section>

          {cards > 0 && (
            <button type="button" className="btn primary wide" onClick={() => nav.push({ kind: "review", videoId: v.id })}>
              <Brain size={18} /> この動画でクイズ（{cards}）
            </button>
          )}

          {data.concepts.length > 0 && (
            <Section icon={Lightbulb} title="学べること">
              <div className="concepts">
                {data.concepts.map((c) => (
                  <div key={c.id} className="concept">
                    <div className="concept-top">
                      <b>{c.name}</b>
                      <Dots value={c.dots} />
                    </div>
                    {c.explanation && <p className="muted small">{c.explanation}</p>}
                    {c.nextDue && (
                      <span className="due">
                        <CalendarClock size={13} /> {formatDue(c.nextDue)}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </Section>
          )}

          {data.summary.chapters.length > 0 && (
            <Section icon={ListTree} title="章">
              <ol className="timeline">
                {data.summary.chapters.map((c) => (
                  <li key={`${c.startSeconds}-${c.title}`}>
                    <a className="pill" href={youtubeUrl(v.id, c.startSeconds)} target="_blank" rel="noreferrer">
                      <Play size={11} fill="currentColor" /> {formatTimestamp(c.startSeconds)}
                    </a>
                    <div>
                      <b>{c.title}</b>
                      <ul>
                        {c.points.map((p) => (
                          <li key={p}>{p}</li>
                        ))}
                      </ul>
                    </div>
                  </li>
                ))}
              </ol>
            </Section>
          )}

          {data.summary.nextToLearn.length > 0 && (
            <div className="tags-row">
              <Sparkles size={16} aria-label="次に学ぶとよいこと" />
              {data.summary.nextToLearn.map((t) => (
                <span key={t} className="tag">
                  {t}
                </span>
              ))}
            </div>
          )}
        </>
      ) : (
        v.category_major === "エンジニア" && (
          <section className="summary-box empty-sum">
            <Sparkles size={22} />
            <p>{v.summary_status === "failed" ? "要約できませんでした" : "まだ要約がありません"}</p>
            <button type="button" className="btn primary" disabled={busy} onClick={summarize}>
              <RefreshCw size={16} className={busy ? "spin" : ""} /> {busy ? "要約中" : "要約する"}
            </button>
            {message && <p className="muted small">{message}</p>}
          </section>
        )
      )}

      {(data.nextVideos.length > 0 || related.length > 0) && (
        <Section icon={Compass} title="次に聞く">
          {data.nextVideos.map((n) => (
            <VideoRow
              key={n.video_id}
              id={n.video_id}
              title={n.title}
              channel={n.channel_title}
              duration={n.duration_seconds}
              trailing={
                <button
                  type="button"
                  className="icon-btn"
                  aria-label="候補から外す"
                  onClick={async () => {
                    await apiPost(`/api/next/${n.video_id}/dismiss`);
                    await load();
                  }}
                >
                  <X size={18} />
                </button>
              }
            />
          ))}
          {related.map((r) => (
            <VideoRow key={r.id} id={r.id} title={r.title} channel="同じ概念" />
          ))}
        </Section>
      )}

      {editing && (
        <CategoryPicker
          video={{ id: v.id, title: v.title, channelTitle: v.channel_title, categoryMajor: v.category_major, categoryMinor: v.category_minor }}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            void load();
          }}
        />
      )}
    </div>
  );
}

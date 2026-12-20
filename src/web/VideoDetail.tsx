import {
  AlertTriangle, BookOpen, Brain, CalendarClock, Check, ChevronRight, Clock3, Compass, FlaskConical, Footprints, Heart,
  FileText, Lightbulb, type LucideIcon, Pencil, Play, Quote, RefreshCw, Signpost, X,
} from "lucide-react";
import { Fragment, type ReactNode, type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { type ArticleSection, apiGet, apiPost, type CalloutKind, type VideoDetailData } from "./api";
import { CategoryPicker } from "./CategoryPicker";
import { formatDay, formatDue, formatDuration } from "./format";
import { formatTimestamp, thumbUrl, useNav, youtubeUrl } from "./nav";
import { CategoryBadge, Dots, percent, Section, SourceIcons, StageMeter, tone, VideoRow } from "./ui";

/**
 * 動画の詳細 ＝ 3 分で読める要約記事。
 * 見返さなくても中身を思い出せるように、見出し → リード → 3 行 → 節 → 用語 → 明日から → クイズ の順に読む。
 */
export function VideoDetail({ id }: { id: string }) {
  const nav = useNav();
  const [data, setData] = useState<VideoDetailData | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const articleRef = useRef<HTMLElement>(null);
  const progress = useReadingProgress(articleRef, data != null);

  const load = useCallback(() => apiGet<VideoDetailData>(`/api/videos/${id}`).then(setData), [id]);
  useEffect(() => {
    void load();
  }, [load]);

  // 記事を最後まで読んだら「読んだ」を記録する（1 回だけ）
  const readSent = useRef(false);
  useEffect(() => {
    if (!data?.summary?.article || data.progress.articleRead || readSent.current || progress < 0.92) return;
    readSent.current = true;
    apiPost(`/api/videos/${id}/read`)
      .then(load)
      .catch(() => {
        readSent.current = false;
      });
  }, [data, progress, id, load]);

  async function toggle(kind: "watched" | "favorite") {
    if (!data) return;
    const on = !data.progress[kind];
    setData({ ...data, progress: { ...data.progress, [kind]: on } }); // 押した瞬間に反映する
    try {
      await apiPost(`/api/videos/${id}/${kind}`, { on });
    } finally {
      await load();
    }
  }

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
  const s = data.summary;
  const article = s?.article ?? null;
  const cards = data.concepts.reduce((n, c) => n + c.cards, 0);
  const related = data.concepts
    .flatMap((c) => c.otherVideos)
    .filter((x, i, arr) => arr.findIndex((y) => y.id === x.id) === i);

  return (
    <article ref={articleRef} className={`article t-${tone(v.category_major)}`}>
      {s && <div className="read-progress" style={{ transform: `scaleX(${progress})` }} aria-hidden />}

      <a className="hero" href={youtubeUrl(v.id)} target="_blank" rel="noreferrer" aria-label="YouTube で再生">
        <img src={thumbUrl(v.id)} alt="" />
        <span className="hero-play">
          <Play size={26} fill="currentColor" />
        </span>
        {v.duration_seconds != null && <span className="dur">{formatDuration(v.duration_seconds)}</span>}
      </a>

      <div className="status-row">
        <button
          type="button"
          className={`toggle t-done${data.progress.watched ? " on" : ""}`}
          aria-pressed={data.progress.watched}
          aria-label="済み"
          onClick={() => toggle("watched")}
        >
          <Check size={20} strokeWidth={3} />
        </button>
        <button
          type="button"
          className={`toggle t-fav${data.progress.favorite ? " on" : ""}`}
          aria-pressed={data.progress.favorite}
          aria-label="いいね"
          onClick={() => toggle("favorite")}
        >
          <Heart size={20} strokeWidth={2.4} fill={data.progress.favorite ? "currentColor" : "none"} />
        </button>
        <StageMeter stage={data.progress.stage} steps={s ? 4 : 1} />
      </div>

      <header className="a-head">
        <div className="kicker">
          <button type="button" className="cat-pill" onClick={() => setEditing(true)} aria-label="分類を直す">
            <CategoryBadge major={v.category_major} minor={v.category_minor} size={13} />
            <span>{v.category_minor ?? "未分類"}</span>
            <Pencil size={11} />
          </button>
          {article && (
            <span className="read-time" aria-label={`${article.readingMinutes} 分で読める`}>
              <Clock3 size={13} strokeWidth={2.4} /> {article.readingMinutes}分
            </span>
          )}
        </div>
        <h1 className="headline">{article?.headline ?? v.title ?? v.id}</h1>
        {article && <p className="orig-title">{v.title}</p>}
        <div className="byline">
          <span>{v.channel_title}</span>
          <SourceIcons sources={data.sources} />
          {data.lastSeenAt && <span className="muted">{formatDay(data.lastSeenAt)}</span>}
        </div>
        {article?.lede && <p className="lede">{article.lede}</p>}
      </header>

      {s ? (
        <>
          <section className="tldr" aria-label="3 行で">
            {s.short.map((line, i) => (
              <p key={line}>
                <span className="tldr-n">{i + 1}</span>
                <span>{line}</span>
              </p>
            ))}
          </section>

          {s.chapters.length > 1 && <Toc sections={s.chapters} />}

          <div className="sections">
            {s.chapters.map((c, i) => (
              <ArticleSectionView key={`${c.startSeconds}-${c.title}`} n={i + 1} videoId={v.id} section={c} />
            ))}
          </div>

          {article && article.glossary.length > 0 && (
            <Section icon={BookOpen} title="用語">
              <dl className="glossary">
                {article.glossary.map((g) => (
                  <div key={g.term}>
                    <dt>{g.term}</dt>
                    <dd>{g.meaning}</dd>
                  </div>
                ))}
              </dl>
            </Section>
          )}

          {article && article.takeaways.length > 0 && (
            <section className="takeaways" aria-label="明日から">
              <span className="take-icon">
                <Footprints size={20} strokeWidth={2.4} />
              </span>
              <ul>
                {article.takeaways.map((t) => (
                  <li key={t}>{t}</li>
                ))}
              </ul>
            </section>
          )}

          {(cards > 0 || data.concepts.length > 0) && (
            <section className="recall">
              <div className="recall-top">
                <Brain size={22} strokeWidth={2.2} />
                <b>思い出せる？</b>
              </div>
              {data.quiz.answers > 0 && (
                <div className="numbers" aria-label="この動画の成績">
                  <span>
                    <b>{data.quiz.answers}</b>
                    <small>回</small>
                  </span>
                  <span>
                    <b>{percent(data.quiz.correctRate)}</b>
                    <small>正解</small>
                  </span>
                  {data.quiz.lastAnsweredAt && (
                    <span>
                      <b>{formatDay(data.quiz.lastAnsweredAt)}</b>
                      <small>最後</small>
                    </span>
                  )}
                </div>
              )}
              {data.concepts.length > 0 && (
                <ul className="concepts">
                  {data.concepts.map((c) => (
                    <li key={c.id}>
                      <span className="c-name">{c.name}</span>
                      <Dots value={c.dots} />
                      <span className="c-meta">
                        {c.answers > 0 && (
                          <span>
                            {c.answers}回 · {percent(c.correctRate)}
                          </span>
                        )}
                        {c.nextDue && (
                          <span className="due" title="次の復習">
                            <CalendarClock size={12} /> {formatDue(c.nextDue)}
                          </span>
                        )}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {cards > 0 && (
                <button type="button" className="btn primary wide" onClick={() => nav.push({ kind: "review", videoId: v.id })}>
                  クイズ {cards}問 <ChevronRight size={18} />
                </button>
              )}
            </section>
          )}

          {s.nextToLearn.length > 0 && (
            <div className="tags-row">
              <Signpost size={16} aria-label="次に学ぶとよいこと" />
              {s.nextToLearn.map((t) => (
                <span key={t} className="tag">
                  {t}
                </span>
              ))}
            </div>
          )}
        </>
      ) : (
        v.category_major === "エンジニア" && (
          <section className="empty-sum">
            <FileText size={24} />
            <p>{v.summary_status === "failed" ? "要約できませんでした" : "まだ記事になっていません"}</p>
            <button type="button" className="btn primary" disabled={busy} onClick={summarize}>
              <RefreshCw size={16} className={busy ? "spin" : ""} /> {busy ? "要約中" : "記事にする"}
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
    </article>
  );
}

function Toc({ sections }: { sections: ArticleSection[] }) {
  return (
    <nav className="toc" aria-label="目次">
      {sections.map((c, i) => (
        <button
          key={`${c.startSeconds}-${c.title}`}
          type="button"
          onClick={() => document.getElementById(`sec-${i + 1}`)?.scrollIntoView({ behavior: "smooth", block: "start" })}
        >
          <span className="toc-n">{String(i + 1).padStart(2, "0")}</span>
          <span className="toc-t">{c.title}</span>
        </button>
      ))}
    </nav>
  );
}

const CALLOUT: Record<CalloutKind, { icon: LucideIcon; label: string }> = {
  tip: { icon: Lightbulb, label: "コツ" },
  example: { icon: FlaskConical, label: "具体例" },
  warning: { icon: AlertTriangle, label: "落とし穴" },
  quote: { icon: Quote, label: "発言" },
};

function ArticleSectionView({ n, videoId, section }: { n: number; videoId: string; section: ArticleSection }) {
  const callout = section.callout ? CALLOUT[section.callout.kind] : null;
  return (
    <section className="a-sec" id={`sec-${n}`}>
      <div className="a-sec-top">
        <span className="a-sec-n">{String(n).padStart(2, "0")}</span>
        <a className="pill" href={youtubeUrl(videoId, section.startSeconds)} target="_blank" rel="noreferrer" aria-label="この所から再生">
          <Play size={10} fill="currentColor" /> {formatTimestamp(section.startSeconds)}
        </a>
      </div>
      <h2>{section.title}</h2>
      {section.body && <p className="a-body">{marked(section.body)}</p>}
      {section.points.length > 0 && (
        <ul className="a-points">
          {section.points.map((p) => (
            <li key={p}>{marked(p)}</li>
          ))}
        </ul>
      )}
      {section.table && (
        <div className="a-table">
          <table>
            <thead>
              <tr>
                {section.table.headers.map((h) => (
                  <th key={h}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {section.table.rows.map((r) => (
                <tr key={r.join("|")}>
                  {r.map((cell, i) => (
                    <td key={i}>{cell}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {section.callout && callout && (
        <aside className={`callout c-${section.callout.kind}`} aria-label={callout.label}>
          <callout.icon size={18} strokeWidth={2.3} />
          <p>{section.callout.kind === "quote" ? `「${section.callout.text}」` : marked(section.callout.text)}</p>
        </aside>
      )}
    </section>
  );
}

/** **語句** をマーカーで強調する。それ以外の記法は使わない */
export function marked(text: string): ReactNode {
  const parts = text.split(/\*\*(.+?)\*\*/g);
  return parts.map((p, i) =>
    i % 2 === 1 ? <mark key={i}>{p}</mark> : <Fragment key={i}>{p}</Fragment>,
  );
}

/** 記事をどこまで読んだか（0〜1）。画面上部の細い線で見せる */
function useReadingProgress(ref: RefObject<HTMLElement | null>, ready: boolean): number {
  const [p, setP] = useState(0);
  useEffect(() => {
    if (!ready) return;
    const onScroll = () => {
      const el = ref.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const total = rect.height - window.innerHeight;
      setP(total <= 0 ? 1 : Math.min(1, Math.max(0, -rect.top / total)));
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, [ref, ready]);
  return p;
}

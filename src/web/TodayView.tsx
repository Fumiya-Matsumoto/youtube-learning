import { Check, Clock3, Flame, Headphones, Newspaper } from "lucide-react";
import { useEffect, useState } from "react";
import { apiGet, type HomeData, type VideoItem } from "./api";
import { dayKey, formatDay } from "./format";
import { useNav } from "./nav";
import { CategoryBadge, Empty, Ring, Section, Thumb, VideoRow } from "./ui";

export function TodayView() {
  const nav = useNav();
  const [home, setHome] = useState<HomeData | null>(null);
  const [recent, setRecent] = useState<VideoItem[] | null>(null);

  useEffect(() => {
    apiGet<HomeData>("/api/home").then(setHome);
    apiGet<{ videos: VideoItem[] }>("/api/videos?limit=20").then((r) => setRecent(r.videos));
  }, []);

  const r = home?.review;
  const done = r ? r.remaining === 0 && r.answeredToday > 0 : false;
  return (
    <>
      <section className="hero-review">
        <button
          type="button"
          className="ring-btn"
          disabled={!r || r.remaining === 0}
          onClick={() => nav.push({ kind: "review" })}
          aria-label={r ? `今日の復習 残り ${r.remaining} 問` : "今日の復習"}
        >
          <Ring value={r ? r.answeredToday : 0} max={r ? r.answeredToday + r.remaining || r.goal : 5} size={156}>
            {done ? (
              <Check size={44} strokeWidth={2.6} />
            ) : (
              <>
                <span className="big">{r ? r.remaining : "–"}</span>
                <span className="unit">問</span>
              </>
            )}
          </Ring>
        </button>
        <div className="hero-side">
          <span className="streak" aria-label={`${r?.streak ?? 0} 日連続`}>
            <Flame size={20} strokeWidth={2.4} />
            <b>{r?.streak ?? 0}</b>日
          </span>
          {r && r.remaining > 0 && (
            <button type="button" className="btn primary" onClick={() => nav.push({ kind: "review" })}>
              復習する
            </button>
          )}
          {r && r.remaining === 0 && <span className="muted">{done ? "今日はおしまい" : "今日の問題はなし"}</span>}
        </div>
      </section>

      <Section icon={Newspaper} title="届いた記事">
        {home && home.summaries.length === 0 && <Empty icon={Newspaper}>エンジニア系の動画を高評価・ラン用に入れると、3 分で読める記事が届きます</Empty>}
        <div className="cards-x">
          {home?.summaries.map((s) => (
            <button type="button" key={s.videoId} className="sum-card" onClick={() => nav.push({ kind: "video", id: s.videoId })}>
              <Thumb id={s.videoId} size="m" />
              <span className="sum-cat">
                <CategoryBadge major={s.categoryMajor} minor={s.categoryMinor} size={12} />
                <span className="muted small">{formatDay(s.createdAt)}</span>
                {s.readingMinutes != null && (
                  <span className="read-time" aria-label={`${s.readingMinutes} 分で読める`}>
                    <Clock3 size={12} strokeWidth={2.4} /> {s.readingMinutes}分
                  </span>
                )}
              </span>
              <span className="sum-line">{s.headline ?? s.firstLine ?? s.title}</span>
            </button>
          ))}
        </div>
      </Section>

      <Section icon={Headphones} title="最近聞いた">
        {recent && recent.length === 0 && <Empty icon={Headphones}>右上の歯車から同期すると、高評価とラン用の動画が入ります</Empty>}
        <DayGroups videos={recent ?? []} />
      </Section>
    </>
  );
}

export function DayGroups({ videos }: { videos: VideoItem[] }) {
  const groups: { key: string; label: string; items: VideoItem[] }[] = [];
  for (const v of videos) {
    const key = dayKey(v.lastSeenAt);
    let g = groups[groups.length - 1];
    if (!g || g.key !== key) {
      g = { key, label: formatDay(v.lastSeenAt), items: [] };
      groups.push(g);
    }
    g.items.push(v);
  }
  return (
    <>
      {groups.map((g) => (
        <div key={g.key} className="day-group">
          <div className="day">{g.label}</div>
          {g.items.map((v) => (
            <VideoRow
              key={v.id}
              id={v.id}
              title={v.title}
              channel={v.channelTitle}
              duration={v.durationSeconds}
              major={v.categoryMajor}
              minor={v.categoryMinor}
              sources={v.sources}
              progress={v.progress}
            />
          ))}
        </div>
      ))}
    </>
  );
}

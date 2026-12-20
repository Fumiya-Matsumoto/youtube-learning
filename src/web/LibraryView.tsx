import { ChevronRight, Circle, CircleCheck, Heart, Inbox, type LucideIcon } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { apiGet, type CategoryRow, fetchCategories, type LearningStats, type MasteryRow, type VideoFilter, type VideoItem } from "./api";
import { useNav } from "./nav";
import { DayGroups } from "./TodayView";
import { categoryIcon, Empty, tone } from "./ui";

const PAGE = 30;

export function LibraryView() {
  const nav = useNav();
  const [rows, setRows] = useState<CategoryRow[] | null>(null);
  const [uncategorized, setUncategorized] = useState(0);
  const [mastery, setMastery] = useState<MasteryRow[]>([]);
  const [stats, setStats] = useState<LearningStats | null>(null);

  useEffect(() => {
    fetchCategories(true).then((r) => {
      setRows(r.categories);
      setUncategorized(r.uncategorized);
    });
    apiGet<{ categories: MasteryRow[] }>("/api/mastery").then((r) => setMastery(r.categories));
    apiGet<LearningStats>("/api/stats").then(setStats);
  }, []);

  const majors: { major: string; total: number; minors: CategoryRow[] }[] = [];
  for (const r of rows ?? []) {
    let g = majors.find((m) => m.major === r.major);
    if (!g) majors.push((g = { major: r.major, total: 0, minors: [] }));
    g.total += r.count;
    g.minors.push(r);
  }

  return (
    <>
      <div className="shortcuts">
        {(["favorite", "todo", "done"] as const).map((key) => {
          const { icon: Icon, title } = FILTERS[key];
          const count = !stats ? null : key === "favorite" ? stats.favorites : key === "todo" ? stats.videos - stats.watched : stats.watched;
          return (
            <button key={key} type="button" className={`shortcut f-${key}`} onClick={() => nav.push({ kind: "list", filter: key })} aria-label={title}>
              <Icon size={20} strokeWidth={2.4} />
              <b>{count ?? "–"}</b>
              <span>{title}</span>
            </button>
          );
        })}
      </div>
      {majors.map((g) => (
        <section key={g.major} className={`sec t-${tone(g.major)}`}>
          <button type="button" className="sec-h link-h" onClick={() => nav.push({ kind: "category", major: g.major })}>
            <span>{g.major}</span>
            <span className="count">{g.total}</span>
            <ChevronRight size={18} aria-hidden="true" />
          </button>
          <div className="tiles">
            {g.minors.map((m) => {
              const Icon = categoryIcon(m.major, m.minor);
              const rate = mastery.find((x) => x.major === m.major && x.minor === m.minor)?.correctRate;
              return (
                <button
                  type="button"
                  key={m.minor}
                  className="tile"
                  disabled={m.count === 0}
                  onClick={() => nav.push({ kind: "category", major: m.major, minor: m.minor })}
                >
                  <span className="tile-icon">
                    <Icon size={22} strokeWidth={2} />
                  </span>
                  <span className="tile-name">{m.minor}</span>
                  <span className="tile-count">{m.count}</span>
                  {rate != null && (
                    <span className="tile-bar" aria-label={`正答率 ${Math.round(rate * 100)}%`}>
                      <i style={{ width: `${Math.round(rate * 100)}%` }} />
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </section>
      ))}
      {uncategorized > 0 && (
        <p className="muted center small">
          <Inbox size={14} aria-hidden="true" /> 未分類 {uncategorized}（次の同期で分類）
        </p>
      )}
    </>
  );
}

const FILTERS: Record<VideoFilter, { icon: LucideIcon; title: string; empty: string }> = {
  favorite: { icon: Heart, title: "いいね", empty: "動画の詳細でハートを押すと、ここに集まります" },
  todo: { icon: Circle, title: "まだ", empty: "まだ聞いていない動画はありません" },
  done: { icon: CircleCheck, title: "済み", empty: "済みの動画はまだありません" },
};

export function CategoryVideos({ major, minor, filter }: { major?: string; minor?: string; filter?: VideoFilter }) {
  const [videos, setVideos] = useState<VideoItem[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);

  const load = useCallback(
    async (before?: number) => {
      setLoading(true);
      try {
        const q = new URLSearchParams({ limit: String(PAGE) });
        if (major) q.set("major", major);
        if (minor) q.set("minor", minor);
        if (filter) q.set("filter", filter);
        if (before) q.set("before", String(before));
        const res = await apiGet<{ videos: VideoItem[] }>(`/api/videos?${q}`);
        setVideos((prev) => (before ? [...prev, ...res.videos] : res.videos));
        setHasMore(res.videos.length === PAGE);
      } finally {
        setLoading(false);
      }
    },
    [major, minor, filter],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const f = filter ? FILTERS[filter] : null;
  const Icon = f ? f.icon : categoryIcon(major ?? null, minor ?? null);
  return (
    <>
      <div className={`cat-head ${f ? `f-${filter}` : `t-${tone(major ?? null)}`}`}>
        <span className="tile-icon">
          <Icon size={26} />
        </span>
        <div>
          <h1>{f ? f.title : (minor ?? major)}</h1>
          {minor && <span className="muted small">{major}</span>}
        </div>
      </div>
      {!loading && videos.length === 0 && <Empty icon={f ? f.icon : Inbox}>{f ? f.empty : "まだ動画がありません"}</Empty>}
      <DayGroups videos={videos} />
      {hasMore && (
        <button type="button" className="btn ghost wide" disabled={loading} onClick={() => load(videos[videos.length - 1]?.lastSeenAt)}>
          もっと見る
        </button>
      )}
    </>
  );
}

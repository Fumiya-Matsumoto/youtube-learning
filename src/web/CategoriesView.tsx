import { useCallback, useEffect, useState } from "react";
import { apiGet, type VideoItem } from "./api";
import { type CategoriesResponse, fetchCategories, groupByMajor } from "./categories";
import { VideoList } from "./Home";

const PAGE = 30;

type Filter = { major: string; minor?: string };

export function CategoriesView() {
  const [data, setData] = useState<CategoriesResponse | null>(null);
  const [filter, setFilter] = useState<Filter | null>(null);

  const reload = useCallback(() => {
    fetchCategories(true).then(setData);
  }, []);

  useEffect(() => {
    fetchCategories().then(setData);
  }, []);

  if (filter) {
    return (
      <FilteredList
        filter={filter}
        onBack={() => {
          setFilter(null);
          reload();
        }}
      />
    );
  }
  if (!data) return <p className="muted">読み込み中…</p>;

  return (
    <>
      {data.uncategorized > 0 && (
        <section className="card">
          <p className="muted">まだ分類していない動画が {data.uncategorized} 本あります。次の同期で分類します。</p>
        </section>
      )}
      {groupByMajor(data.categories).map((g) => (
        <section className="card" key={g.major}>
          <button type="button" className="row cat-major" onClick={() => setFilter({ major: g.major })}>
            <h2>{g.major}</h2>
            <span className="count">{g.total}</span>
          </button>
          <ul className="cat-list">
            {g.minors.map((m) => (
              <li key={m.minor}>
                <button
                  type="button"
                  className="row cat-minor"
                  disabled={m.count === 0}
                  onClick={() => setFilter({ major: m.major, minor: m.minor })}
                >
                  <span>{m.minor}</span>
                  <span className="count">{m.count}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}

function FilteredList({ filter, onBack }: { filter: Filter; onBack: () => void }) {
  const [videos, setVideos] = useState<VideoItem[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);

  const load = useCallback(
    async (before?: number) => {
      setLoading(true);
      try {
        const q = new URLSearchParams({ limit: String(PAGE), major: filter.major });
        if (filter.minor) q.set("minor", filter.minor);
        if (before) q.set("before", String(before));
        const res = await apiGet<{ videos: VideoItem[] }>(`/api/videos?${q}`);
        setVideos((prev) => (before ? [...prev, ...res.videos] : res.videos));
        setHasMore(res.videos.length === PAGE);
      } finally {
        setLoading(false);
      }
    },
    [filter],
  );

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <section className="card">
      <button type="button" className="link back" onClick={onBack}>
        ‹ カテゴリ一覧
      </button>
      <h2>{filter.minor ? `${filter.major} / ${filter.minor}` : filter.major}</h2>
      {videos.length === 0 && !loading && <p className="muted">動画がありません。</p>}
      <VideoList videos={videos} onChanged={() => load()} />
      {hasMore && (
        <button
          type="button"
          className="button secondary"
          disabled={loading}
          onClick={() => load(videos[videos.length - 1]?.lastSeenAt)}
        >
          もっと見る
        </button>
      )}
      {loading && <p className="muted">読み込み中…</p>}
    </section>
  );
}

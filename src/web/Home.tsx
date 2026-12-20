import { type FormEvent, useCallback, useEffect, useState } from "react";
import { ApiError, apiGet, apiPost, type Me, type SyncResult, type VideoItem } from "./api";
import { CategoryPicker } from "./CategoryPicker";
import { useNav } from "./nav";
import { NextList } from "./VideoDetail";
import { dayKey, formatDateTime, formatDay, formatDuration, SOURCE_LABEL } from "./format";

const PAGE = 30;

export function Home({ me }: { me: Me }) {
  const [videos, setVideos] = useState<VideoItem[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [sync, setSync] = useState<SyncResult | null>(null);
  const [syncing, setSyncing] = useState(false);

  const load = useCallback(async (before?: number) => {
    setLoading(true);
    try {
      const q = new URLSearchParams({ limit: String(PAGE) });
      if (before) q.set("before", String(before));
      const res = await apiGet<{ videos: VideoItem[] }>(`/api/videos?${q}`);
      setVideos((prev) => (before ? [...prev, ...res.videos] : res.videos));
      setHasMore(res.videos.length === PAGE);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    apiGet<{ youtube: SyncResult | null }>("/api/sync").then((r) => setSync(r.youtube));
  }, [load]);

  async function runSync() {
    setSyncing(true);
    try {
      const r = await apiPost<{ youtube: SyncResult }>("/api/sync");
      setSync(r.youtube);
      await load();
    } finally {
      setSyncing(false);
    }
  }

  return (
    <>
      {!me.google.connected && (
        <section className="card">
          <p className="error">YouTube と連携できていません。一度ログアウトして、もう一度ログインしてください。</p>
        </section>
      )}

      <ReviewSummary />

      <section className="card">
        <div className="row">
          <h2>同期</h2>
          <button type="button" className="button small" onClick={runSync} disabled={syncing}>
            {syncing ? "同期中…" : "今すぐ同期"}
          </button>
        </div>
        <SyncStatus sync={sync} />
      </section>

      <CaptureForm onCaptured={() => load()} />

      <NextVideos />

      <section className="card">
        <h2>最近の動画</h2>
        {videos.length === 0 && !loading && <p className="muted">まだ動画がありません。「今すぐ同期」を押してください。</p>}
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
    </>
  );
}

function SyncStatus({ sync }: { sync: SyncResult | null }) {
  if (!sync) return <p className="muted">まだ同期していません。4 時間ごとに自動で同期します。</p>;
  return (
    <>
      <p className="muted">
        最終同期 {formatDateTime(sync.at)}：高評価 +{sync.likesAdded}、ラン用 +{sync.runPlaylistAdded}
      </p>
      {!sync.runPlaylistFound && !sync.error && (
        <p className="muted">YouTube に「ラン用」という名前の再生リストが見つかりませんでした。</p>
      )}
      {sync.error && <p className="error">同期に失敗しました：{sync.error}</p>}
    </>
  );
}

function CaptureForm({ onCaptured }: { onCaptured: () => void }) {
  const [url, setUrl] = useState("");
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!url.trim()) return;
    setBusy(true);
    try {
      const r = await apiPost<{ title: string | null; duplicate: boolean }>("/api/videos/capture", { url });
      const name = r.title ? `「${r.title}」` : "動画";
      setMessage({ text: r.duplicate ? `${name}はさっき記録済みです` : `${name}を記録しました` });
      setUrl("");
      onCaptured();
    } catch (err) {
      const text =
        err instanceof ApiError && err.status === 400 ? "YouTube の動画の URL ではないようです" : "記録できませんでした";
      setMessage({ text, error: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card">
      <h2>聞いた動画を記録</h2>
      <form className="capture" onSubmit={submit}>
        <input
          type="url"
          inputMode="url"
          placeholder="https://youtu.be/..."
          value={url}
          onChange={(e) => setUrl(e.target.value)}
        />
        <button type="submit" className="button small" disabled={busy}>
          記録
        </button>
      </form>
      {message && <p className={message.error ? "error" : "muted"}>{message.text}</p>}
    </section>
  );
}

function ReviewSummary() {
  const nav = useNav();
  const [state, setState] = useState<{ count: number; answered: number } | null>(null);
  useEffect(() => {
    apiGet<{ cards: unknown[]; answeredToday: number }>("/api/review/today").then((r) =>
      setState({ count: r.cards.length, answered: r.answeredToday }),
    );
  }, []);
  if (!state || (state.count === 0 && state.answered === 0)) return null;
  return (
    <section className="card review-summary">
      <div className="row">
        <div>
          <h2>今日の復習</h2>
          <p className="muted">{state.count > 0 ? `${state.count} 問あります` : "今日の分は終わりました"}</p>
        </div>
        {state.count > 0 && (
          <button type="button" className="button small" onClick={nav.openReview}>
            始める
          </button>
        )}
      </div>
    </section>
  );
}

interface NextItem {
  videoId: string;
  title: string | null;
  channelTitle: string | null;
  durationSeconds: number | null;
  sourceTitle: string | null;
}

function NextVideos() {
  const [items, setItems] = useState<NextItem[]>([]);
  useEffect(() => {
    apiGet<{ videos: NextItem[] }>("/api/next?limit=5").then((r) => setItems(r.videos));
  }, []);
  if (items.length === 0) return null;
  return (
    <section className="card">
      <h2>次に見る動画（概要欄から）</h2>
      <NextList
        items={items}
        onDismiss={async (id) => {
          await apiPost(`/api/next/${id}/dismiss`);
          setItems((prev) => prev.filter((x) => x.videoId !== id));
        }}
      />
    </section>
  );
}

export function VideoList({ videos, onChanged }: { videos: VideoItem[]; onChanged?: () => void }) {
  const nav = useNav();
  const [editing, setEditing] = useState<VideoItem | null>(null);
  let lastDay = "";
  return (
    <>
      <ul className="videos">
        {videos.map((v) => {
          const key = dayKey(v.lastSeenAt);
          const header = key !== lastDay ? formatDay(v.lastSeenAt) : null;
          lastDay = key;
          return (
            <li key={v.id}>
              {header && <div className="day">{header}</div>}
              <div className="video">
                <a href={`https://www.youtube.com/watch?v=${v.id}`} target="_blank" rel="noreferrer">
                  <img src={`https://i.ytimg.com/vi/${v.id}/mqdefault.jpg`} alt="" loading="lazy" />
                </a>
                <div className="meta">
                  <button type="button" className="title plain" onClick={() => nav.openVideo(v.id)}>
                    {v.title ?? v.id}
                  </button>
                  <div className="sub">
                    {[v.channelTitle, formatDuration(v.durationSeconds)].filter(Boolean).join(" · ")}
                  </div>
                  <div className="tags">
                    {v.sources.map((s) => (
                      <span key={s} className={`tag tag-${s}`}>
                        {SOURCE_LABEL[s]}
                      </span>
                    ))}
                    <button type="button" className="tag tag-cat" onClick={() => setEditing(v)}>
                      {v.categoryMinor ?? "未分類"} ✎
                    </button>
                  </div>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
      {editing && (
        <CategoryPicker
          video={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            onChanged?.();
          }}
        />
      )}
    </>
  );
}

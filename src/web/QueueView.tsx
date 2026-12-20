import { Compass, ListMusic, Timer, X } from "lucide-react";
import { useEffect, useState } from "react";
import { apiGet, apiPost, type NextItem, type QueueItem } from "./api";
import { Empty, Section, VideoRow } from "./ui";

const LIMITS = [
  { label: "すべて", max: 0 },
  { label: "〜15", max: 15 },
  { label: "〜30", max: 30 },
  { label: "〜45", max: 45 },
  { label: "60+", max: -60 },
];

function fits(sec: number | null, max: number): boolean {
  if (max === 0) return true;
  if (sec == null) return false;
  const m = sec / 60;
  return max < 0 ? m >= -max : m <= max;
}

export function QueueView() {
  const [queue, setQueue] = useState<QueueItem[] | null>(null);
  const [next, setNext] = useState<NextItem[]>([]);
  const [max, setMax] = useState(0);

  useEffect(() => {
    apiGet<{ videos: QueueItem[] }>("/api/queue").then((r) => setQueue(r.videos));
    apiGet<{ videos: NextItem[] }>("/api/next?limit=20").then((r) => setNext(r.videos));
  }, []);

  const q = (queue ?? []).filter((v) => fits(v.durationSeconds, max));
  const n = next.filter((v) => fits(v.durationSeconds, max));
  return (
    <>
      <div className="chips-row" role="group" aria-label="走る時間（分）">
        <Timer size={18} aria-hidden="true" className="muted" />
        {LIMITS.map((l) => (
          <button key={l.label} type="button" className={`chip ${max === l.max ? "on" : ""}`} aria-pressed={max === l.max} onClick={() => setMax(l.max)}>
            {l.label}
          </button>
        ))}
      </div>

      <Section icon={ListMusic} title="ラン用">
        {queue && q.length === 0 && <Empty icon={ListMusic}>YouTube の「ラン用」リストに入れた、まだ聞いていない動画がここに並びます</Empty>}
        {q.map((v) => (
          <VideoRow key={v.id} id={v.id} title={v.title} channel={v.channelTitle} duration={v.durationSeconds} major={v.categoryMajor} minor={v.categoryMinor} />
        ))}
      </Section>

      <Section icon={Compass} title="次の動画">
        {n.length === 0 && <Empty icon={Compass}>聞いた動画の概要欄に載っている、まだ見ていない動画がここに並びます</Empty>}
        {n.map((v) => (
          <VideoRow
            key={v.videoId}
            id={v.videoId}
            title={v.title}
            channel={v.sourceTitle ? `← ${v.sourceTitle}` : v.channelTitle}
            duration={v.durationSeconds}
            trailing={
              <button
                type="button"
                className="icon-btn"
                aria-label="候補から外す"
                onClick={async () => {
                  await apiPost(`/api/next/${v.videoId}/dismiss`);
                  setNext((prev) => prev.filter((x) => x.videoId !== v.videoId));
                }}
              >
                <X size={18} />
              </button>
            }
          />
        ))}
      </Section>
    </>
  );
}

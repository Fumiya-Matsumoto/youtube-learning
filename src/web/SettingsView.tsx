import { FileUp, Link2, LogOut, Plus, RefreshCw, TriangleAlert } from "lucide-react";
import { type ChangeEvent, type FormEvent, useEffect, useState } from "react";
import { ApiError, apiGet, apiPost, type CategoryRow, fetchCategories, type Me, type SyncResult } from "./api";
import { formatDateTime } from "./format";
import { chunk, parseWatchHistory, TAKEOUT_CHUNK_SIZE } from "../shared/takeout";
import { Section } from "./ui";

const DAY = 24 * 60 * 60 * 1000;
const PERIODS = [
  { label: "1か月", days: 31 },
  { label: "3か月", days: 92 },
  { label: "1年", days: 366 },
  { label: "すべて", days: 0 },
];

export function SettingsView({ me, onLogout }: { me: Me; onLogout: () => void }) {
  return (
    <>
      <SyncCard />
      <CaptureCard />
      <TakeoutCard />
      <CategoryEditor />
      <section className="sec">
        <p className="muted small">{me.email}</p>
        <button
          type="button"
          className="btn ghost wide"
          onClick={async () => {
            await apiPost("/auth/logout");
            onLogout();
          }}
        >
          <LogOut size={18} /> ログアウト
        </button>
      </section>
    </>
  );
}

function SyncCard() {
  const [sync, setSync] = useState<SyncResult | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    apiGet<{ youtube: SyncResult | null }>("/api/sync").then((r) => setSync(r.youtube));
  }, []);
  return (
    <Section
      icon={RefreshCw}
      title="同期"
      action={
        <button
          type="button"
          className="btn primary sm"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              const r = await apiPost<{ youtube: SyncResult }>("/api/sync");
              setSync(r.youtube);
            } finally {
              setBusy(false);
            }
          }}
        >
          <RefreshCw size={16} className={busy ? "spin" : ""} /> 今すぐ
        </button>
      }
    >
      {sync ? (
        <div className="stats">
          <span>
            <b>+{sync.likesAdded}</b>
            <small>高評価</small>
          </span>
          <span>
            <b>+{sync.runPlaylistAdded}</b>
            <small>ラン用</small>
          </span>
          <span>
            <b>{formatDateTime(sync.at)}</b>
            <small>最終</small>
          </span>
        </div>
      ) : (
        <p className="muted small">4 時間ごとに自動で同期します</p>
      )}
      {sync && !sync.runPlaylistFound && !sync.error && (
        <p className="warn small">
          <TriangleAlert size={14} /> 「ラン用」という名前の再生リストが見つかりません
        </p>
      )}
      {sync?.error && (
        <p className="error small">
          <TriangleAlert size={14} /> {sync.error}
        </p>
      )}
    </Section>
  );
}

function CaptureCard() {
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
      setMessage({ text: r.duplicate ? `${name}は記録済み` : `${name}を記録しました` });
      setUrl("");
    } catch (err) {
      setMessage({ text: err instanceof ApiError && err.status === 400 ? "YouTube の動画の URL ではありません" : "記録できませんでした", error: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Section icon={Link2} title="URL で記録">
      <form className="inline-form" onSubmit={submit}>
        <input id="capture-url" type="url" inputMode="url" placeholder="https://youtu.be/…" value={url} onChange={(e) => setUrl(e.target.value)} />
        <button type="submit" className="btn primary sm" disabled={busy} aria-label="記録">
          <Plus size={18} />
        </button>
      </form>
      {message && <p className={`small ${message.error ? "error" : "muted"}`}>{message.text}</p>}
    </Section>
  );
}

interface TakeoutState {
  at: number;
  added: number;
  newestWatchedAt: number | null;
}

function TakeoutCard() {
  const [last, setLast] = useState<TakeoutState | null>(null);
  const [days, setDays] = useState(366);
  const [includeMusic, setIncludeMusic] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);

  useEffect(() => {
    apiGet<{ last: TakeoutState | null }>("/api/takeout").then((r) => setLast(r.last));
  }, []);

  async function onFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setMessage(null);
    let parsed;
    try {
      parsed = parseWatchHistory(JSON.parse(await file.text()), {
        sinceMs: days > 0 ? Date.now() - days * DAY : undefined,
        includeMusic,
      });
    } catch {
      setMessage({ text: "watch-history.json として読めませんでした（形式は JSON）", error: true });
      return;
    }
    if (parsed.entries.length === 0) {
      setMessage({ text: "取り込む視聴がありませんでした" });
      return;
    }
    let added = 0;
    setProgress({ done: 0, total: parsed.entries.length });
    try {
      for (const [i, part] of chunk(parsed.entries, TAKEOUT_CHUNK_SIZE).entries()) {
        added += (await apiPost<{ added: number }>("/api/takeout/import", { entries: part })).added;
        setProgress({ done: Math.min((i + 1) * TAKEOUT_CHUNK_SIZE, parsed.entries.length), total: parsed.entries.length });
      }
      setMessage({ text: `新しい視聴 ${added} 件を取り込みました。分類は次の同期で進みます` });
      setLast((await apiGet<{ last: TakeoutState | null }>("/api/takeout")).last);
    } catch {
      setMessage({ text: `途中で止まりました（${added} 件まで取り込み済み）。同じファイルでやり直せます`, error: true });
    } finally {
      setProgress(null);
    }
  }

  return (
    <Section icon={FileUp} title="視聴履歴（Takeout）">
      {last && (
        <p className="muted small">
          前回 {formatDateTime(last.at)}・{last.added} 件
        </p>
      )}
      <div className="seg" role="group" aria-label="取り込む期間">
        {PERIODS.map((p) => (
          <button key={p.days} type="button" className={days === p.days ? "on" : ""} aria-pressed={days === p.days} onClick={() => setDays(p.days)}>
            {p.label}
          </button>
        ))}
      </div>
      <label className="check">
        <input id="include-music" type="checkbox" checked={includeMusic} onChange={(e) => setIncludeMusic(e.target.checked)} />
        YouTube Music も含める
      </label>
      <label className="btn ghost wide file">
        <FileUp size={18} /> {progress ? `${progress.done} / ${progress.total}` : "watch-history.json"}
        <input type="file" accept="application/json,.json" onChange={onFile} disabled={!!progress} hidden />
      </label>
      {message && <p className={`small ${message.error ? "error" : "muted"}`}>{message.text}</p>}
    </Section>
  );
}

function CategoryEditor() {
  const [rows, setRows] = useState<CategoryRow[]>([]);
  const [major, setMajor] = useState("エンジニア");
  const [minor, setMinor] = useState("");
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    fetchCategories().then((r) => setRows(r.categories));
  }, []);

  async function add(e: FormEvent) {
    e.preventDefault();
    if (!minor.trim()) return;
    await apiPost("/api/categories", { major, minor: minor.trim() });
    setRows((await fetchCategories(true)).categories);
    setMessage(`「${minor.trim()}」を追加しました`);
    setMinor("");
  }

  const majors = [...new Set(rows.map((r) => r.major))];
  return (
    <Section icon={Plus} title="小分類を追加">
      <form className="inline-form" onSubmit={add}>
        <select id="new-major" value={major} onChange={(e) => setMajor(e.target.value)}>
          {majors.map((m) => (
            <option key={m}>{m}</option>
          ))}
        </select>
        <input id="new-minor" placeholder="例：セキュリティ" value={minor} onChange={(e) => setMinor(e.target.value)} maxLength={40} />
        <button type="submit" className="btn primary sm" aria-label="追加">
          <Plus size={18} />
        </button>
      </form>
      {message && <p className="muted small">{message}</p>}
    </Section>
  );
}

import { type ChangeEvent, type FormEvent, useEffect, useState } from "react";
import { apiGet, apiPost } from "./api";
import { fetchCategories, groupByMajor, type CategoryRow } from "./categories";
import { formatDateTime } from "./format";
import { chunk, parseWatchHistory, TAKEOUT_CHUNK_SIZE } from "../shared/takeout";

const DAY = 24 * 60 * 60 * 1000;
const PERIODS = [
  { label: "直近 1 か月", days: 31 },
  { label: "直近 3 か月", days: 92 },
  { label: "直近 1 年", days: 366 },
  { label: "すべて", days: 0 },
];

export function SettingsView() {
  return (
    <>
      <TakeoutImport />
      <CategoryEditor />
    </>
  );
}

interface TakeoutState {
  at: number;
  added: number;
  newestWatchedAt: number | null;
}

function TakeoutImport() {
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
      const json: unknown = JSON.parse(await file.text());
      parsed = parseWatchHistory(json, {
        sinceMs: days > 0 ? Date.now() - days * DAY : undefined,
        includeMusic,
      });
    } catch {
      setMessage({ text: "watch-history.json として読めませんでした。Takeout で形式を JSON にしてください。", error: true });
      return;
    }
    if (parsed.entries.length === 0) {
      setMessage({ text: "取り込む視聴がありませんでした（期間や広告を除いた結果）。" });
      return;
    }
    const chunks = chunk(parsed.entries, TAKEOUT_CHUNK_SIZE);
    let added = 0;
    setProgress({ done: 0, total: parsed.entries.length });
    try {
      for (const [i, part] of chunks.entries()) {
        const r = await apiPost<{ added: number }>("/api/takeout/import", { entries: part });
        added += r.added;
        setProgress({ done: Math.min((i + 1) * TAKEOUT_CHUNK_SIZE, parsed.entries.length), total: parsed.entries.length });
      }
      setMessage({
        text: `${parsed.entries.length} 件のうち、新しい視聴 ${added} 件を取り込みました。タイトルの取得と分類は次の同期で進みます。`,
      });
      const r = await apiGet<{ last: TakeoutState | null }>("/api/takeout");
      setLast(r.last);
    } catch {
      setMessage({ text: `途中で失敗しました（${added} 件までは取り込み済み）。同じファイルでやり直せば続きから入ります。`, error: true });
    } finally {
      setProgress(null);
    }
  }

  return (
    <section className="card">
      <h2>視聴履歴を取り込む（Takeout）</h2>
      <p className="muted">
        Google Takeout の YouTube「履歴」を JSON で書き出し、zip を開いて中の watch-history.json を選びます。同じファイルを何度入れても重複しません。
      </p>
      {last && (
        <p className="muted">
          前回 {formatDateTime(last.at)}：{last.added} 件
          {last.newestWatchedAt ? `（${formatDateTime(last.newestWatchedAt)} の視聴まで）` : ""}
        </p>
      )}
      <div className="form-row">
        <label>
          期間
          <select value={days} onChange={(e) => setDays(Number(e.target.value))}>
            {PERIODS.map((p) => (
              <option key={p.days} value={p.days}>
                {p.label}
              </option>
            ))}
          </select>
        </label>
        <label className="check">
          <input type="checkbox" checked={includeMusic} onChange={(e) => setIncludeMusic(e.target.checked)} />
          YouTube Music も含める
        </label>
      </div>
      <label className="button file">
        {progress ? `送信中… ${progress.done} / ${progress.total}` : "watch-history.json を選ぶ"}
        <input type="file" accept="application/json,.json" onChange={onFile} disabled={!!progress} hidden />
      </label>
      {message && <p className={message.error ? "error" : "muted"}>{message.text}</p>}
    </section>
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
    const r = await fetchCategories(true);
    setRows(r.categories);
    setMessage(`「${major} / ${minor.trim()}」を追加しました。これから分類する動画に使われます。`);
    setMinor("");
  }

  const majors = groupByMajor(rows).map((g) => g.major);
  return (
    <section className="card">
      <h2>小分類を増やす</h2>
      <form className="capture" onSubmit={add}>
        <select value={major} onChange={(e) => setMajor(e.target.value)}>
          {majors.map((m) => (
            <option key={m}>{m}</option>
          ))}
        </select>
        <input placeholder="例：セキュリティ" value={minor} onChange={(e) => setMinor(e.target.value)} maxLength={40} />
        <button type="submit" className="button small">
          追加
        </button>
      </form>
      {message && <p className="muted">{message}</p>}
    </section>
  );
}

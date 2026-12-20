import { Check, X } from "lucide-react";
import { useEffect, useState } from "react";
import { apiPatch, type CategoryRow, fetchCategories } from "./api";
import { categoryIcon, tone } from "./ui";

export function CategoryPicker({
  video,
  onClose,
  onSaved,
}: {
  video: { id: string; title: string | null; channelTitle: string | null; categoryMajor: string | null; categoryMinor: string | null };
  onClose: () => void;
  onSaved: () => void;
}) {
  const [rows, setRows] = useState<CategoryRow[]>([]);
  const [value, setValue] = useState<CategoryRow | null>(null);
  const [applyToChannel, setApplyToChannel] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetchCategories().then((r) => setRows(r.categories));
  }, []);

  async function save() {
    if (!value) return;
    setBusy(true);
    try {
      await apiPatch(`/api/videos/${video.id}/category`, { major: value.major, minor: value.minor, applyToChannel });
      await fetchCategories(true);
      onSaved();
    } catch {
      setError("保存できませんでした");
      setBusy(false);
    }
  }

  const current = (r: CategoryRow) => (value ? value.major === r.major && value.minor === r.minor : r.major === video.categoryMajor && r.minor === video.categoryMinor);
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="分類を直す">
        <div className="sheet-head">
          <b>分類</b>
          <button type="button" className="icon-btn" aria-label="閉じる" onClick={onClose}>
            <X size={20} />
          </button>
        </div>
        <div className="pick-grid">
          {rows.map((r) => {
            const Icon = categoryIcon(r.major, r.minor);
            return (
              <button type="button" key={`${r.major}/${r.minor}`} className={`pick t-${tone(r.major)} ${current(r) ? "on" : ""}`} onClick={() => setValue(r)}>
                <Icon size={18} />
                <span>{r.minor}</span>
              </button>
            );
          })}
        </div>
        {video.channelTitle && (
          <label className="check">
            <input type="checkbox" checked={applyToChannel} onChange={(e) => setApplyToChannel(e.target.checked)} />
            「{video.channelTitle}」は今後もこの分類
          </label>
        )}
        {error && <p className="error">{error}</p>}
        <button type="button" className="btn primary wide" onClick={save} disabled={busy || !value}>
          <Check size={18} /> 保存
        </button>
      </div>
    </div>
  );
}

import { useEffect, useState } from "react";
import { apiPatch, type VideoItem } from "./api";
import { type CategoryRow, fetchCategories } from "./categories";

export function CategoryPicker({
  video,
  onClose,
  onSaved,
}: {
  video: VideoItem;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [rows, setRows] = useState<CategoryRow[]>([]);
  const [value, setValue] = useState(
    video.categoryMajor && video.categoryMinor ? `${video.categoryMajor}\u0000${video.categoryMinor}` : "",
  );
  const [applyToChannel, setApplyToChannel] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetchCategories().then((r) => setRows(r.categories));
  }, []);

  async function save() {
    const [major, minor] = value.split("\u0000");
    if (!major || !minor) return;
    setBusy(true);
    try {
      await apiPatch(`/api/videos/${video.id}/category`, { major, minor, applyToChannel });
      await fetchCategories(true);
      onSaved();
    } catch {
      setError("保存できませんでした");
      setBusy(false);
    }
  }

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="分類を変更">
        <h2>分類を変更</h2>
        <p className="muted">{video.title ?? video.id}</p>
        <select value={value} onChange={(e) => setValue(e.target.value)}>
          <option value="" disabled>
            選んでください
          </option>
          {rows.map((r) => (
            <option key={`${r.major}/${r.minor}`} value={`${r.major}\u0000${r.minor}`}>
              {r.major} / {r.minor}
            </option>
          ))}
        </select>
        {video.channelTitle && (
          <label className="check">
            <input type="checkbox" checked={applyToChannel} onChange={(e) => setApplyToChannel(e.target.checked)} />
            「{video.channelTitle}」の動画は今後もこの分類にする
          </label>
        )}
        {error && <p className="error">{error}</p>}
        <div className="actions">
          <button type="button" className="button secondary inline" onClick={onClose}>
            やめる
          </button>
          <button type="button" className="button small" onClick={save} disabled={busy || !value}>
            保存
          </button>
        </div>
      </div>
    </div>
  );
}

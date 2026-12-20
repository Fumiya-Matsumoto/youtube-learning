import type { EventSource } from "./api";

export function formatDuration(sec: number | null): string {
  if (sec == null) return "";
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}

const dateFmt = new Intl.DateTimeFormat("ja-JP", { month: "numeric", day: "numeric", weekday: "short" });
const timeFmt = new Intl.DateTimeFormat("ja-JP", { hour: "2-digit", minute: "2-digit" });

export function formatDay(ms: number): string {
  return dateFmt.format(new Date(ms));
}

export function formatDateTime(ms: number): string {
  const d = new Date(ms);
  return `${dateFmt.format(d)} ${timeFmt.format(d)}`;
}

/** 日付ごとのまとまりに使うキー（端末のタイムゾーンで） */
export function dayKey(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

export const SOURCE_LABEL: Record<EventSource, string> = {
  like: "高評価",
  playlist: "ラン用",
  capture: "記録",
  takeout: "履歴",
};

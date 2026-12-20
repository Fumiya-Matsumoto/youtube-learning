export function formatDuration(sec: number | null): string {
  if (sec == null) return "";
  const m = Math.round(sec / 60);
  if (m < 60) return `${m}分`;
  return `${Math.floor(m / 60)}時間${m % 60 ? `${m % 60}分` : ""}`;
}

const dayFmt = new Intl.DateTimeFormat("ja-JP", { month: "numeric", day: "numeric", weekday: "short" });
const timeFmt = new Intl.DateTimeFormat("ja-JP", { hour: "2-digit", minute: "2-digit" });

export function formatDay(ms: number): string {
  const d = new Date(ms);
  const today = new Date();
  const y = new Date(Date.now() - 86400000);
  if (d.toDateString() === today.toDateString()) return "今日";
  if (d.toDateString() === y.toDateString()) return "昨日";
  return dayFmt.format(d);
}

export function formatDateTime(ms: number): string {
  const d = new Date(ms);
  return `${dayFmt.format(d)} ${timeFmt.format(d)}`;
}

/** 次の出題日を「明日」「3日後」のように */
export function formatDue(ms: number | null): string {
  if (ms == null) return "";
  const days = Math.round((ms - Date.now()) / 86400000);
  if (days <= 0) return "今日";
  if (days === 1) return "明日";
  return `${days}日後`;
}

export function dayKey(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

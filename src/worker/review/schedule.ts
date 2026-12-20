const JST_OFFSET_MS = 9 * 3600_000;
const DAY_MS = 24 * 3600_000;
/** 1 日の区切り（日本時間の午前 4 時）。夜中に答えた分が「翌日」扱いにならないように */
const DAY_START_HOUR = 4;

/** 日本時間の「今日」が始まった時刻（午前 4 時区切り） */
export function reviewDayStart(nowMs: number): number {
  const shifted = nowMs + JST_OFFSET_MS - DAY_START_HOUR * 3600_000;
  return Math.floor(shifted / DAY_MS) * DAY_MS - JST_OFFSET_MS + DAY_START_HOUR * 3600_000;
}

/** 翌日の始まり（初めての問題を出す時刻） */
export function nextReviewDayStart(nowMs: number): number {
  return reviewDayStart(nowMs) + DAY_MS;
}

/** 今日の復習に含める締め切り（今日の終わりまでに期限が来るもの） */
export function endOfReviewDay(nowMs: number): number {
  return reviewDayStart(nowMs) + DAY_MS;
}

import type { Env } from "./env";
import { classifyPending, type ClassifyRunResult } from "./ai/classify";
import { summarizePending, type SummaryRunResult } from "./ai/summarize";
import { syncYouTube, type SyncResult } from "./sync/youtube";

export interface JobsResult {
  youtube: SyncResult;
  classify: ClassifyRunResult;
}

/** 定期実行（と「今すぐ同期」）でまとめて動かす処理。取り込み → 分類の順 */
export async function runScheduledJobs(env: Env): Promise<JobsResult> {
  const youtube = await syncYouTube(env);
  const classify = await classifyPending(env);
  return { youtube, classify };
}

/** 要約は時間がかかるので別の時刻に動かす（wrangler.jsonc の 2 つ目の cron） */
export async function runSummaryJobs(env: Env): Promise<SummaryRunResult> {
  return summarizePending(env);
}

export const SUMMARY_CRON = "30 */4 * * *";

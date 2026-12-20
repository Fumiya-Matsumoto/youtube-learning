import { createApp } from "./app";
import type { Env } from "./env";
import { runScheduledJobs, runSummaryJobs, SUMMARY_CRON } from "./jobs";

const app = createApp();

export default {
  fetch: app.fetch,
  async scheduled(controller, env, ctx) {
    if (controller.cron === SUMMARY_CRON) {
      // 取り込みの 30 分後：エンジニア系の新しい動画を文字起こしして要約・クイズを作る
      ctx.waitUntil(runSummaryJobs(env).then(() => undefined));
      return;
    }
    // 4 時間ごと：高評価と「ラン用」リストを取り込み、新しい動画を分類する
    ctx.waitUntil(runScheduledJobs(env).then(() => undefined));
  },
} satisfies ExportedHandler<Env>;

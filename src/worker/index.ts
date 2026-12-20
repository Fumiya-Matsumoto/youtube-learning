import { createApp } from "./app";
import type { Env } from "./env";
import { runScheduledJobs } from "./jobs";

const app = createApp();

export default {
  fetch: app.fetch,
  async scheduled(_controller, env, ctx) {
    // 1 日数回：高評価と「ラン用」リストを取り込み、新しい動画を分類する（wrangler.jsonc の triggers.crons）
    ctx.waitUntil(runScheduledJobs(env).then(() => undefined));
  },
} satisfies ExportedHandler<Env>;

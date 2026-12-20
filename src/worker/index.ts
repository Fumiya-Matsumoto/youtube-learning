import { createApp } from "./app";
import type { Env } from "./env";
import { syncYouTube } from "./sync/youtube";

const app = createApp();

export default {
  fetch: app.fetch,
  async scheduled(_controller, env, ctx) {
    // 1 日数回、高評価と「ラン用」リストを取り込む（wrangler.jsonc の triggers.crons）
    ctx.waitUntil(syncYouTube(env).then(() => undefined));
  },
} satisfies ExportedHandler<Env>;

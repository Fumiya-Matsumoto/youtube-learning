import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// 画面（React の PWA）だけを Vite でビルドして dist/client に出す。
// API は Wrangler が動かす Worker（src/worker）で、静的ファイルもその Worker から配信する。
export default defineConfig({
  plugins: [react()],
  build: {
    outDir: "dist/client",
    emptyOutDir: true,
  },
});

import { afterEach, describe, expect, it, vi } from "vitest";
import { saveGoogleTokens } from "../src/worker/auth/google";
import { env, workerFetch } from "./helpers";
import { fakeYouTube, mockYouTubeFetch } from "./youtube-mock";

afterEach(() => vi.restoreAllMocks());

function capture(body: BodyInit, headers: Record<string, string> = {}) {
  return workerFetch("/api/capture", {
    method: "POST",
    headers: { authorization: "Bearer test-capture-token", ...headers },
    body,
  });
}

describe("POST /api/capture", () => {
  it("rejects a missing or wrong token", async () => {
    const none = await workerFetch("/api/capture", { method: "POST", body: "https://youtu.be/dQw4w9WgXcQ" });
    expect(none.status).toBe(401);
    const wrong = await capture("https://youtu.be/dQw4w9WgXcQ", { authorization: "Bearer nope" });
    expect(wrong.status).toBe(401);
  });

  it("rejects text without a YouTube video", async () => {
    const res = await capture("https://example.com", { "content-type": "text/plain" });
    expect(res.status).toBe(400);
  });

  it("records a shared URL and fetches its title", async () => {
    await saveGoogleTokens(env, "me@example.com", { access_token: "a", expires_in: 3600, refresh_token: "r", token_type: "Bearer" });
    mockYouTubeFetch(fakeYouTube({ videos: { dQw4w9WgXcQ: { title: "RAG のリランキング解説" } } }));

    const res = await capture(JSON.stringify({ url: "https://youtu.be/dQw4w9WgXcQ?si=abc" }), {
      "content-type": "application/json",
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      ok: true,
      videoId: "dQw4w9WgXcQ",
      title: "RAG のリランキング解説",
      duplicate: false,
      message: "「RAG のリランキング解説」を記録しました",
    });

    // 続けてもう一度送っても記録は 1 件のまま
    const again = await capture("https://www.youtube.com/watch?v=dQw4w9WgXcQ", { "content-type": "text/plain" });
    expect(await again.json()).toMatchObject({ duplicate: true });
    const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM video_events WHERE source = 'capture'").first<{ n: number }>();
    expect(n?.n).toBe(1);
  });

  it("still records the video when Google is not connected yet", async () => {
    const res = await capture("見た https://youtu.be/dQw4w9WgXcQ", { "content-type": "text/plain" });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, title: null, message: "動画を記録しました" });
    const row = await env.DB.prepare("SELECT metadata_fetched_at FROM videos WHERE id = 'dQw4w9WgXcQ'").first();
    expect(row).toEqual({ metadata_fetched_at: null });
  });
});

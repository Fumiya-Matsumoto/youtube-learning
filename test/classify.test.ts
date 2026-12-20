import { afterEach, describe, expect, it, vi } from "vitest";
import {
  classifyPending,
  classifyWithClaude,
  loadCategories,
  type Classifier,
} from "../src/worker/ai/classify";
import { recordEvents, saveMetadata } from "../src/worker/videos/repo";
import { env, sessionCookie, workerFetch } from "./helpers";

afterEach(() => vi.restoreAllMocks());

async function addVideo(id: string, channelId: string, title: string) {
  await recordEvents(env.DB, [{ videoId: id, source: "like", occurredAt: Date.now() }]);
  await saveMetadata(env.DB, [id], [
    { id, title, description: `${title} の解説`, channelId, channelTitle: `ch-${channelId}`, tags: [], durationSeconds: 600, publishedAt: null },
  ]);
}

function withKey<T>(fn: () => Promise<T>): Promise<T> {
  const prev = env.ANTHROPIC_API_KEY;
  env.ANTHROPIC_API_KEY = "sk-ant-test";
  return fn().finally(() => {
    env.ANTHROPIC_API_KEY = prev;
  });
}

describe("classifyWithClaude", () => {
  it("asks Haiku for structured output limited to the fixed category list", async () => {
    let sent: Record<string, any> | undefined;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      expect(url).toBe("https://api.anthropic.com/v1/messages");
      sent = JSON.parse(String(init?.body));
      return Response.json({
        id: "msg_1",
        type: "message",
        role: "assistant",
        model: "claude-haiku-5-5",
        content: [
          {
            type: "text",
            text: JSON.stringify({
              results: [
                { video_id: "aaaaaaaaaaa", category: "エンジニア / インフラ・クラウド", tags: ["Kubernetes", "Kubernetes", " HPA "] },
                { video_id: "zzzzzzzzzzz", category: "その他 / その他", tags: [] },
              ],
            }),
          },
        ],
        stop_reason: "end_turn",
        stop_sequence: null,
        usage: { input_tokens: 100, output_tokens: 50 },
      });
    });

    const categories = await loadCategories(env.DB);
    const result = await withKey(() =>
      classifyWithClaude(env, [{ id: "aaaaaaaaaaa", title: "K8s 入門", channelTitle: "ch", description: "x".repeat(5000), tags: [] }], categories),
    );

    expect(sent?.model).toBe("claude-haiku-5-5");
    expect(sent?.output_config?.format?.type).toBe("json_schema");
    expect(JSON.stringify(sent?.output_config?.format?.schema)).toContain("エンジニア / インフラ・クラウド");
    // 概要欄は冒頭だけ送る
    expect(String(sent?.messages?.[0]?.content).length).toBeLessThan(3000);
    // 入力にない動画 ID は捨て、タグは重複と空白を除く
    expect(result).toEqual([{ videoId: "aaaaaaaaaaa", major: "エンジニア", minor: "インフラ・クラウド", tags: ["Kubernetes", "HPA"] }]);
  });
});

describe("classifyPending", () => {
  it("does nothing with AI when no API key is set, but still applies channel rules", async () => {
    await addVideo("aaaaaaaaaaa", "UCrun", "箱根駅伝 予想");
    await env.DB.prepare("INSERT INTO channel_categories VALUES ('UCrun', '陸上・ランニング', '駅伝予想・ニュース', 0)").run();
    await addVideo("bbbbbbbbbbb", "UCother", "何か");
    const classifier = vi.fn<Classifier>();
    const r = await classifyPending(env, { classifier });
    expect(r).toMatchObject({ byChannel: 1, byAi: 0, remaining: 1, error: "ANTHROPIC_API_KEY is not set" });
    expect(classifier).not.toHaveBeenCalled();
    const row = await env.DB.prepare("SELECT category_minor, category_source FROM videos WHERE id = 'aaaaaaaaaaa'").first();
    expect(row).toEqual({ category_minor: "駅伝予想・ニュース", category_source: "channel" });
  });

  it("saves AI results and counts failed attempts for videos it skipped", async () => {
    await addVideo("aaaaaaaaaaa", "UC1", "Terraform state 管理");
    await addVideo("bbbbbbbbbbb", "UC2", "よく分からない動画");
    const classifier: Classifier = async (_env, videos) =>
      videos
        .filter((v) => v.id === "aaaaaaaaaaa")
        .map((v) => ({ videoId: v.id, major: "エンジニア", minor: "インフラ・クラウド", tags: ["Terraform"] }));

    const r = await withKey(() => classifyPending(env, { classifier, maxBatches: 1 }));
    expect(r).toMatchObject({ byAi: 1, remaining: 1 });
    const rows = await env.DB.prepare("SELECT id, category_minor, ai_tags, categorize_attempts FROM videos ORDER BY id").all();
    expect(rows.results).toEqual([
      { id: "aaaaaaaaaaa", category_minor: "インフラ・クラウド", ai_tags: '["Terraform"]', categorize_attempts: 0 },
      { id: "bbbbbbbbbbb", category_minor: null, ai_tags: null, categorize_attempts: 1 },
    ]);

    // 3 回失敗したら対象から外れる
    await withKey(() => classifyPending(env, { classifier, maxBatches: 1 }));
    const last = await withKey(() => classifyPending(env, { classifier, maxBatches: 1 }));
    expect(last.remaining).toBe(0);
  });
});

describe("category API", () => {
  it("lists categories with counts and lets me fix one, remembering the channel", async () => {
    await addVideo("aaaaaaaaaaa", "UCrun", "選手インタビュー 1");
    await addVideo("bbbbbbbbbbb", "UCrun", "選手インタビュー 2");
    await env.DB.prepare(
      "UPDATE videos SET category_major = 'その他', category_minor = 'その他', category_source = 'ai'",
    ).run();
    const cookie = await sessionCookie();

    const bad = await workerFetch("/api/videos/aaaaaaaaaaa/category", {
      method: "PATCH",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ major: "存在しない", minor: "x" }),
    });
    expect(bad.status).toBe(400);

    const ok = await workerFetch("/api/videos/aaaaaaaaaaa/category", {
      method: "PATCH",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ major: "陸上・ランニング", minor: "インタビュー（現役）" }),
    });
    expect(await ok.json()).toEqual({ ok: true, channelUpdated: 1 });

    const list = await workerFetch("/api/categories", { headers: { cookie } });
    const body = (await list.json()) as { categories: { major: string; minor: string; count: number }[] };
    expect(body.categories.find((c) => c.minor === "インタビュー（現役）")?.count).toBe(2);
    expect(body.categories.find((c) => c.major === "その他")?.count).toBe(0);

    // 同じチャンネルの新しい動画は AI を使わずに同じ分類になる
    await addVideo("ccccccccccc", "UCrun", "選手インタビュー 3");
    const r = await classifyPending(env, { classifier: vi.fn<Classifier>() });
    expect(r.byChannel).toBe(1);

    const filtered = await workerFetch(`/api/videos?major=${encodeURIComponent("陸上・ランニング")}`, { headers: { cookie } });
    expect(((await filtered.json()) as { videos: unknown[] }).videos).toHaveLength(3);
  });

  it("adds a new minor category", async () => {
    const cookie = await sessionCookie();
    const res = await workerFetch("/api/categories", {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ major: "エンジニア", minor: "セキュリティ" }),
    });
    expect(res.status).toBe(200);
    const cats = await loadCategories(env.DB);
    expect(cats.some((c) => c.minor === "セキュリティ")).toBe(true);
    await env.DB.prepare("DELETE FROM categories WHERE minor = 'セキュリティ'").run();
  });
});

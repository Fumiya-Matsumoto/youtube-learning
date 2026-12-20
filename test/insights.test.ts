import { describe, expect, it, vi } from "vitest";
import { summarizeVideo, type SummaryDeps } from "../src/worker/ai/summarize";
import { masteryDots, reviewStreak, runQueue } from "../src/worker/learning/insights";
import { answerCard } from "../src/worker/review/review";
import { recordEvents, saveMetadata } from "../src/worker/videos/repo";
import { env, sessionCookie, workerFetch } from "./helpers";

const H = 3600_000;
const DAY = 24 * H;
const NOON_JST = Date.parse("2026-12-20T03:00:00Z");

async function addVideo(id: string, events: { source: "like" | "playlist" | "capture" | "takeout"; at: number }[], duration = 1800) {
  await recordEvents(env.DB, events.map((e) => ({ videoId: id, source: e.source, occurredAt: e.at })));
  await saveMetadata(env.DB, [id], [
    { id, title: `title ${id}`, description: "", channelId: "UC1", channelTitle: "ch", tags: [], durationSeconds: duration, publishedAt: null },
  ]);
  await env.DB.prepare("UPDATE videos SET category_major = 'エンジニア', category_minor = 'インフラ・クラウド' WHERE id = ?1").bind(id).run();
}

const deps = (names: string[]): SummaryDeps => ({
  transcribe: vi.fn(async () => ({ text: "[00:00] x", model: "g" })),
  summarize: vi.fn(async () => ({
    output: {
      headline: "見出し",
      lede: "リード",
      summary_short: ["要点 1", "要点 2", "要点 3"],
      sections: [],
      glossary: [],
      takeaways: [],
      concepts: names.map((name) => ({
        name,
        explanation: "説明",
        quiz: [{ kind: "short" as const, question: "Q", choices: null, answer: "A", explanation: "E", evidence_seconds: null }],
      })),
      next_to_learn: [],
    },
    inputTokens: 1,
    outputTokens: 1,
  })),
});

describe("masteryDots", () => {
  it("grows with stability and is 0 before any review", () => {
    expect(masteryDots(null, 0)).toBe(0);
    expect(masteryDots(1, 1)).toBe(1);
    expect(masteryDots(7, 3)).toBe(3);
    expect(masteryDots(100, 9)).toBe(5);
  });
});

describe("reviewStreak", () => {
  it("counts consecutive review days, allowing today to be still open", async () => {
    await addVideo("aaaaaaaaaaa", [{ source: "like", at: NOON_JST - 10 * DAY }]);
    await summarizeVideo(env, "aaaaaaaaaaa", deps(["c1"]), NOON_JST - 10 * DAY);
    const card = await env.DB.prepare("SELECT id FROM quiz_cards").first<{ id: number }>();
    for (const d of [3, 2, 1]) await answerCard(env.DB, card!.id, 3, {}, NOON_JST - d * DAY);
    expect(await reviewStreak(env.DB, NOON_JST)).toBe(3);
    await answerCard(env.DB, card!.id, 3, {}, NOON_JST);
    expect(await reviewStreak(env.DB, NOON_JST)).toBe(4);
    expect(await reviewStreak(env.DB, NOON_JST + 3 * DAY)).toBe(0);
  });
});

describe("runQueue", () => {
  it("lists ラン用 videos not listened to since they were added", async () => {
    await addVideo("queued00001", [{ source: "playlist", at: NOON_JST - 2 * H }]);
    await addVideo("listened001", [
      { source: "playlist", at: NOON_JST - 3 * DAY },
      { source: "takeout", at: NOON_JST - 2 * DAY },
    ]);
    await addVideo("likedonly01", [{ source: "like", at: NOON_JST }]);
    const q = await runQueue(env.DB);
    expect(q.map((v) => v.id)).toEqual(["queued00001"]);
    expect(q[0]).toMatchObject({ durationSeconds: 1800, categoryMinor: "インフラ・クラウド", hasSummary: false });
  });
});

describe("home and video detail API", () => {
  it("returns review status, new summaries, concept mastery and per-video cards", async () => {
    await addVideo("aaaaaaaaaaa", [{ source: "like", at: NOON_JST - DAY }]);
    await addVideo("bbbbbbbbbbb", [{ source: "capture", at: NOON_JST - DAY }]);
    await summarizeVideo(env, "aaaaaaaaaaa", deps(["Kubernetes の HPA", "requests"]), NOON_JST - DAY);
    await summarizeVideo(env, "bbbbbbbbbbb", deps(["Kubernetes の HPA"]), NOON_JST - DAY);
    const cookie = await sessionCookie();

    const home = (await (await workerFetch("/api/home", { headers: { cookie } })).json()) as {
      review: { goal: number; streak: number };
      summaries: { videoId: string; firstLine: string }[];
    };
    expect(home.review).toMatchObject({ goal: 5, streak: 0 });
    expect(home.summaries).toHaveLength(2);
    expect(home.summaries[0]!.firstLine).toBe("要点 1");

    const detail = (await (await workerFetch("/api/videos/aaaaaaaaaaa", { headers: { cookie } })).json()) as {
      concepts: { name: string; dots: number; cards: number; nextDue: number; otherVideos: { id: string }[] }[];
      sources: string[];
    };
    expect(detail.sources).toEqual(["like"]);
    const hpa = detail.concepts.find((c) => c.name === "Kubernetes の HPA")!;
    expect(hpa).toMatchObject({ dots: 0, cards: 2 });
    expect(hpa.otherVideos.map((v) => v.id)).toEqual(["bbbbbbbbbbb"]);

    const cards = (await (await workerFetch("/api/videos/aaaaaaaaaaa/cards", { headers: { cookie } })).json()) as { cards: { videoId: string }[] };
    expect(cards.cards).toHaveLength(2);
    expect(cards.cards.every((c) => c.videoId === "aaaaaaaaaaa")).toBe(true);

    const queue = await workerFetch("/api/queue", { headers: { cookie } });
    expect(queue.status).toBe(200);
  });
});

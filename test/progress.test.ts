import { describe, expect, it, vi } from "vitest";
import { summarizeVideo, type SummaryDeps } from "../src/worker/ai/summarize";
import { judgeCorrect, learningStats, stageOf } from "../src/worker/learning/progress";
import { answerCard } from "../src/worker/review/review";
import { listRecentVideos, recordEvents, saveMetadata } from "../src/worker/videos/repo";
import { env, sessionCookie, workerFetch } from "./helpers";

const H = 3600_000;
const DAY = 24 * H;
const NOON_JST = Date.parse("2026-12-20T03:00:00Z");

async function addVideo(id: string, source: "like" | "playlist" | "takeout" = "like", at = NOON_JST - DAY) {
  await recordEvents(env.DB, [{ videoId: id, source, occurredAt: at }]);
  await saveMetadata(env.DB, [id], [
    { id, title: `title ${id}`, description: "", channelId: "UC1", channelTitle: "ch", tags: [], durationSeconds: 1200, publishedAt: null },
  ]);
  await env.DB.prepare("UPDATE videos SET category_major = 'エンジニア', category_minor = 'インフラ・クラウド' WHERE id = ?1").bind(id).run();
}

const deps: SummaryDeps = {
  transcribe: vi.fn(async () => ({ text: "[00:00] x", model: "g" })),
  summarize: vi.fn(async () => ({
    output: {
      headline: "h",
      lede: "l",
      summary_short: ["a", "b", "c"],
      sections: [],
      glossary: [],
      takeaways: [],
      concepts: [
        {
          name: "HPA",
          explanation: "e",
          quiz: [
            { kind: "choice" as const, question: "Q1", choices: ["正解", "B", "C", "D"], answer: "正解", explanation: "", evidence_seconds: null },
            { kind: "why" as const, question: "Q2", choices: null, answer: "理由", explanation: "", evidence_seconds: null },
          ],
        },
      ],
      next_to_learn: [],
    },
    inputTokens: 1,
    outputTokens: 1,
  })),
};

async function cardIds(videoId: string): Promise<{ choice: number; why: number }> {
  const rows = await env.DB.prepare("SELECT id, kind FROM quiz_cards WHERE video_id = ?1 ORDER BY id").bind(videoId).all<{ id: number; kind: string }>();
  return { choice: rows.results.find((r) => r.kind === "choice")!.id, why: rows.results.find((r) => r.kind === "why")!.id };
}

const post = async (path: string, body?: unknown) =>
  workerFetch(path, { method: "POST", headers: { cookie: await sessionCookie(), "content-type": "application/json" }, body: JSON.stringify(body ?? {}) });

describe("judgeCorrect", () => {
  it("uses the picked choice, the AI grade, then the self-rating", () => {
    expect(judgeCorrect({ kind: "choice", answer: "A" }, 4, { answerText: "B" })).toBe(0);
    expect(judgeCorrect({ kind: "choice", answer: "A" }, 1, { answerText: "A" })).toBe(1);
    expect(judgeCorrect({ kind: "why", answer: "x" }, 4, { grade: "close" })).toBe(0);
    expect(judgeCorrect({ kind: "why", answer: "x" }, 1, { grade: "pass" })).toBe(1);
    expect(judgeCorrect({ kind: "short", answer: "x" }, 3, {})).toBe(1);
    expect(judgeCorrect({ kind: "short", answer: "x" }, 2, {})).toBe(0);
  });
});

describe("stageOf", () => {
  const base = { watched: null, favorite_at: null, article_read_at: null, has_takeout: 0, cards: 0, answered: 0, mastered: 0 };
  it("goes from not yet to mastered", () => {
    expect(stageOf(base)).toBe(0);
    expect(stageOf({ ...base, has_takeout: 1 })).toBe(1);
    expect(stageOf({ ...base, has_takeout: 1, watched: 0 })).toBe(0); // 自分で未に戻した
    expect(stageOf({ ...base, watched: 1 })).toBe(1);
    expect(stageOf({ ...base, article_read_at: 1 })).toBe(2);
    expect(stageOf({ ...base, cards: 3, answered: 2, article_read_at: 1 })).toBe(2);
    expect(stageOf({ ...base, cards: 3, answered: 3 })).toBe(3);
    expect(stageOf({ ...base, cards: 3, answered: 3, mastered: 3 })).toBe(4);
  });
});

describe("video progress and learning stats", () => {
  it("records real correctness, counts answers per video and week, and tracks stages", async () => {
    await addVideo("aaaaaaaaaaa");
    await summarizeVideo(env, "aaaaaaaaaaa", deps, NOON_JST - 3 * DAY);
    const ids = await cardIds("aaaaaaaaaaa");

    // 四択を外したのに「簡単」を押しても、正解率は外れとして数える
    await answerCard(env.DB, ids.choice, 4, { answerText: "B" }, NOON_JST - 2 * DAY);
    await answerCard(env.DB, ids.why, 3, { answerText: "…", grade: "pass" }, NOON_JST - 2 * DAY);

    const stats = await learningStats(env.DB, NOON_JST);
    expect(stats.total).toMatchObject({ answers: 2, correct: 1, correctRate: 0.5 });
    expect(stats.weeks).toHaveLength(8);
    expect(stats.weeks.at(-1)).toMatchObject({ answers: 2, correctRate: 0.5 });
    expect(stats.stages).toEqual([0, 0, 0, 1, 0]); // 全問解いた
    expect(stats.cards).toMatchObject({ total: 2, started: 2 });

    const cookie = await sessionCookie();
    const detail = (await (await workerFetch("/api/videos/aaaaaaaaaaa", { headers: { cookie } })).json()) as {
      progress: { watched: boolean; favorite: boolean; articleRead: boolean; stage: number };
      quiz: { answers: number; correctRate: number };
      concepts: { answers: number; correctRate: number }[];
      video: Record<string, unknown>;
    };
    expect(detail.quiz).toMatchObject({ answers: 2, correctRate: 0.5 });
    expect(detail.concepts[0]).toMatchObject({ answers: 2, correctRate: 0.5 });
    expect(detail.progress).toEqual({ watched: false, favorite: false, articleRead: false, stage: 3 });
    expect(detail.video).not.toHaveProperty("watched");

    const answered = await post(`/api/review/${ids.choice}/answer`, { rating: 3, answerText: "正解" });
    expect(await answered.json()).toMatchObject({ ok: true, correct: true });
  });

  it("marks a video done, liked and read, and filters lists by them", async () => {
    await addVideo("bbbbbbbbbbb");
    await addVideo("ccccccccccc", "takeout");
    await addVideo("ddddddddddd", "playlist", NOON_JST - H);

    expect((await post("/api/videos/bbbbbbbbbbb/watched", { on: true })).status).toBe(200);
    expect((await post("/api/videos/bbbbbbbbbbb/favorite", { on: true })).status).toBe(200);
    expect((await post("/api/videos/bbbbbbbbbbb/read")).status).toBe(200);
    expect((await post("/api/videos/zzzzzzzzzzz/favorite", { on: true })).status).toBe(404);

    const ids = (f: "favorite" | "todo" | "done") => listRecentVideos(env.DB, { limit: 10, filter: f }).then((v) => v.map((x) => x.id).sort());
    expect(await ids("favorite")).toEqual(["bbbbbbbbbbb"]);
    expect(await ids("done")).toEqual(["bbbbbbbbbbb", "ccccccccccc"]); // 視聴履歴にあれば済み
    expect(await ids("todo")).toEqual(["ddddddddddd"]);

    // 済みにした「ラン用」の動画は、次に聞く一覧から外れる
    const cookie = await sessionCookie();
    const queue = async () => ((await (await workerFetch("/api/queue", { headers: { cookie } })).json()) as { videos: { id: string }[] }).videos;
    expect((await queue()).map((v) => v.id)).toEqual(["ddddddddddd"]);
    await post("/api/videos/ddddddddddd/watched", { on: true });
    expect(await queue()).toEqual([]);

    // 視聴履歴のある動画も、自分で未に戻せる
    await post("/api/videos/ccccccccccc/watched", { on: false });
    expect(await ids("todo")).toEqual(["ccccccccccc"]);

    const list = await listRecentVideos(env.DB, { limit: 10 });
    expect(list.find((v) => v.id === "bbbbbbbbbbb")!.progress).toEqual({ watched: true, favorite: true, articleRead: true, stage: 2 });

    const stats = (await (await workerFetch("/api/stats", { headers: { cookie } })).json()) as { favorites: number; articlesRead: number; watched: number; stages: number[] };
    expect(stats).toMatchObject({ favorites: 1, articlesRead: 1, watched: 2 });
    expect(stats.stages).toEqual([1, 1, 1, 0, 0]); // c は未に戻した、d は済み、b は読んだ
  });
});

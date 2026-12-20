import { afterEach, describe, expect, it, vi } from "vitest";
import { extractText, transcribeWithGemini } from "../src/worker/ai/gemini";
import {
  conceptKey,
  readingMinutes,
  startOfMonthJst,
  summarizePending,
  summarizeVideo,
  summarizeWithClaude,
  type SummaryDeps,
  type SummaryOutput,
} from "../src/worker/ai/summarize";
import { answerCard, todaysReview } from "../src/worker/review/review";
import { nextReviewDayStart, reviewDayStart } from "../src/worker/review/schedule";
import { recordEvents, saveMetadata } from "../src/worker/videos/repo";
import { env, sessionCookie, workerFetch } from "./helpers";

afterEach(() => vi.restoreAllMocks());

const H = 3600_000;
// 2026-12-20 12:00 JST
const NOON_JST = Date.parse("2026-12-20T03:00:00Z");

async function addVideo(id: string, opts: { major?: string; source?: "like" | "takeout"; at?: number; duration?: number } = {}) {
  await recordEvents(env.DB, [{ videoId: id, source: opts.source ?? "like", occurredAt: opts.at ?? NOON_JST - H }]);
  await saveMetadata(env.DB, [id], [
    { id, title: `title ${id}`, description: "概要", channelId: "UC1", channelTitle: "ch", tags: [], durationSeconds: opts.duration ?? 1800, publishedAt: null },
  ]);
  if (opts.major) {
    await env.DB.prepare("UPDATE videos SET category_major = ?2, category_minor = 'インフラ・クラウド' WHERE id = ?1").bind(id, opts.major).run();
  }
}

function fakeSummary(concepts: string[]): SummaryOutput {
  return {
    headline: "負荷に合わせて台数を変える",
    lede: "HPA の仕組みと落とし穴の話。",
    summary_short: ["一行目", "二行目", "三行目"],
    sections: [
      {
        start_seconds: 0,
        heading: "はじめに",
        body: "**HPA** は CPU を見て Pod を増やす。".repeat(20),
        points: ["要点"],
        callout: { kind: "warning", text: "下限を 1 にしない" },
        table: { headers: ["項目", "値"], rows: [["min", "2"], ["壊れた行"]] },
      },
    ],
    glossary: [{ term: "HPA", meaning: "Pod の数を自動で増減する仕組み" }],
    takeaways: ["下限を 2 にする"],
    concepts: concepts.map((name) => ({
      name,
      explanation: `${name} の説明`,
      quiz: [
        { kind: "choice", question: `${name} とは？`, choices: ["A", "B", "C", "D"], answer: "A", explanation: "A だから", evidence_seconds: 30 },
        { kind: "why", question: `なぜ ${name}？`, choices: null, answer: "理由", explanation: "説明", evidence_seconds: null },
      ],
    })),
    next_to_learn: ["Terraform"],
  };
}

function deps(concepts: string[] = ["Kubernetes の HPA"]): SummaryDeps & { transcribe: ReturnType<typeof vi.fn>; summarize: ReturnType<typeof vi.fn> } {
  return {
    transcribe: vi.fn(async () => ({ text: "[00:00] こんにちは", model: "gemini-test" })),
    summarize: vi.fn(async () => ({ output: fakeSummary(concepts), inputTokens: 100, outputTokens: 50 })),
  };
}

function withKeys<T>(fn: () => Promise<T>): Promise<T> {
  const prev = [env.ANTHROPIC_API_KEY, env.GEMINI_API_KEY];
  env.ANTHROPIC_API_KEY = "sk-ant-test";
  env.GEMINI_API_KEY = "gm-test";
  return fn().finally(() => {
    [env.ANTHROPIC_API_KEY, env.GEMINI_API_KEY] = prev;
  });
}

describe("review day boundaries (JST, 4am)", () => {
  it("treats 2am JST as the previous day", () => {
    const twoAm = Date.parse("2026-12-20T17:00:00Z"); // 12/21 02:00 JST
    expect(new Date(reviewDayStart(twoAm)).toISOString()).toBe("2026-12-19T19:00:00.000Z"); // 12/20 04:00 JST
    expect(new Date(nextReviewDayStart(NOON_JST)).toISOString()).toBe("2026-12-20T19:00:00.000Z"); // 12/21 04:00 JST
  });

  it("finds the start of the month in JST", () => {
    expect(new Date(startOfMonthJst(Date.parse("2026-11-30T16:00:00Z"))).toISOString()).toBe("2026-11-30T15:00:00.000Z");
  });
});

describe("Gemini", () => {
  it("reads text from interactions responses", () => {
    expect(extractText({ output_text: "hello" })).toBe("hello");
    expect(
      extractText({
        steps: [
          { type: "user_input", content: [{ type: "text", text: "prompt" }] },
          { type: "model_output", content: [{ type: "text", text: "[00:00] 本文" }] },
        ],
      }),
    ).toBe("[00:00] 本文");
  });

  it("sends the YouTube URL as a video input", async () => {
    let body: any;
    let headers: Headers | undefined;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      expect(String(input)).toBe("https://generativelanguage.googleapis.com/v1beta/interactions");
      body = JSON.parse(String(init?.body));
      headers = new Headers(init?.headers);
      return Response.json({ steps: [{ type: "model_output", content: [{ type: "text", text: "[00:00] hi" }] }] });
    });
    const r = await withKeys(() => transcribeWithGemini(env, "aaaaaaaaaaa"));
    expect(r.text).toBe("[00:00] hi");
    expect(headers?.get("x-goog-api-key")).toBe("gm-test");
    expect(body.input[1]).toEqual({ type: "video", uri: "https://www.youtube.com/watch?v=aaaaaaaaaaa" });
  });
});

describe("summarizeWithClaude", () => {
  it("uses Sonnet with structured output and server-side fallback", async () => {
    let sent: any;
    let headers: Headers | undefined;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      expect(url).toContain("https://api.anthropic.com/v1/messages");
      sent = JSON.parse(String(init?.body));
      headers = new Headers(init?.headers);
      return Response.json({
        id: "msg_1",
        type: "message",
        role: "assistant",
        model: "claude-sonnet-5-5",
        content: [{ type: "text", text: JSON.stringify(fakeSummary(["RAG"])) }],
        stop_reason: "end_turn",
        stop_sequence: null,
        usage: { input_tokens: 1000, output_tokens: 300 },
      });
    });
    const r = await withKeys(() =>
      summarizeWithClaude(env, { title: "t", channelTitle: "c", description: "d", transcript: "[00:00] x" }),
    );
    expect(sent.model).toBe("claude-sonnet-5-5");
    expect(sent.fallbacks).toBe("default");
    expect(headers?.get("anthropic-beta")).toContain("server-side-fallback-2026-07-01");
    expect(sent.output_config.format.type).toBe("json_schema");
    expect(r.output.concepts[0]!.name).toBe("RAG");
    expect(r.inputTokens).toBe(1000);
  });
});

describe("summarizeVideo", () => {
  it("stores the summary as a 3-minute article and serves it on the detail page", async () => {
    await addVideo("ccccccccccc", { major: "エンジニア" });
    await summarizeVideo(env, "ccccccccccc", deps(), NOON_JST);
    const cookie = await sessionCookie();
    const res = await workerFetch("/api/videos/ccccccccccc", { headers: { cookie } });
    const body = (await res.json()) as {
      summary: {
        article: { headline: string; lede: string; readingMinutes: number; glossary: unknown[]; takeaways: string[] };
        chapters: { title: string; body: string; callout: { kind: string } | null; table: { rows: string[][] } | null }[];
      };
    };
    expect(body.summary.article.headline).toBe("負荷に合わせて台数を変える");
    expect(body.summary.article.readingMinutes).toBeGreaterThanOrEqual(1);
    expect(body.summary.article.takeaways).toEqual(["下限を 2 にする"]);
    const section = body.summary.chapters[0]!;
    expect(section.title).toBe("はじめに");
    expect(section.body).toContain("**HPA**");
    expect(section.callout?.kind).toBe("warning");
    // 列の数が合わない行は落とす
    expect(section.table?.rows).toEqual([["min", "2"]]);

    const home = (await (await workerFetch("/api/home", { headers: { cookie } })).json()) as {
      summaries: { headline: string | null; readingMinutes: number | null }[];
    };
    expect(home.summaries[0]).toMatchObject({ headline: "負荷に合わせて台数を変える" });
  });

  it("estimates reading time at about 500 characters a minute", () => {
    const base = { lede: "", summary_short: [], glossary: [], takeaways: [] };
    expect(readingMinutes({ ...base, sections: [] })).toBe(1);
    const body = "あ".repeat(1500);
    expect(readingMinutes({ ...base, sections: [{ start_seconds: 0, heading: "", body, points: [], callout: null, table: null }] })).toBe(3);
  });

  it("saves the transcript, summary, concepts and quiz cards due tomorrow morning", async () => {
    await addVideo("aaaaaaaaaaa", { major: "エンジニア" });
    const d = deps(["Kubernetes の HPA", "Pod の requests"]);
    const r = await summarizeVideo(env, "aaaaaaaaaaa", d, NOON_JST);
    expect(r).toEqual({ videoId: "aaaaaaaaaaa", ok: true });

    const cards = await env.DB.prepare("SELECT kind, choices, due FROM quiz_cards ORDER BY id").all<{ kind: string; choices: string | null; due: number }>();
    expect(cards.results).toHaveLength(4);
    expect(cards.results.every((c) => c.due === nextReviewDayStart(NOON_JST))).toBe(true);
    expect(cards.results[0]!.choices).toBe('["A","B","C","D"]');

    // 2 本目の動画で同じ概念（表記ゆれ）が出たら同じ概念にまとめる
    await addVideo("bbbbbbbbbbb", { major: "エンジニア" });
    await summarizeVideo(env, "bbbbbbbbbbb", deps(["kubernetes の  hpa"]), NOON_JST);
    const concepts = await env.DB.prepare("SELECT COUNT(*) AS n FROM concepts").first<{ n: number }>();
    expect(concepts?.n).toBe(2);
    const links = await env.DB.prepare("SELECT COUNT(*) AS n FROM concept_videos").first<{ n: number }>();
    expect(links?.n).toBe(3);

    // 文字起こしは保存済みのものを使い回す
    await summarizeVideo(env, "aaaaaaaaaaa", d, NOON_JST);
    expect(d.transcribe).toHaveBeenCalledTimes(1);
  });

  it("records failures and gives up after two attempts", async () => {
    await addVideo("aaaaaaaaaaa", { major: "エンジニア" });
    const failing: SummaryDeps = { transcribe: async () => { throw new Error("private video"); } };
    await summarizeVideo(env, "aaaaaaaaaaa", failing);
    await summarizeVideo(env, "aaaaaaaaaaa", failing);
    const row = await env.DB.prepare("SELECT summary_status, summary_attempts, summary_error FROM videos").first();
    expect(row).toEqual({ summary_status: "failed", summary_attempts: 2, summary_error: "private video" });
  });
});

describe("summarizePending", () => {
  it("only summarizes recent engineering videos I chose, within the monthly limit", async () => {
    await addVideo("engLiked001", { major: "エンジニア" });
    await addVideo("runLiked001", { major: "陸上・ランニング" });
    await addVideo("engHistory1", { major: "エンジニア", source: "takeout" });
    await addVideo("engOld00001", { major: "エンジニア", at: NOON_JST - 60 * 24 * H });
    await addVideo("engLong0001", { major: "エンジニア", duration: 4 * 3600 });
    const d = deps();

    const none = await summarizePending(env, d, NOON_JST);
    expect(none.error).toMatch(/not set/);

    const r = await withKeys(() => summarizePending(env, d, NOON_JST));
    expect(r).toMatchObject({ done: 1, failed: 0 });
    expect(d.summarize).toHaveBeenCalledTimes(1);

    const prev = env.SUMMARY_MONTHLY_LIMIT;
    env.SUMMARY_MONTHLY_LIMIT = "1";
    await addVideo("engLiked002", { major: "エンジニア" });
    const limited = await withKeys(() => summarizePending(env, d, NOON_JST));
    env.SUMMARY_MONTHLY_LIMIT = prev;
    expect(limited.skippedByLimit).toBe(true);
  });
});

describe("daily review", () => {
  async function seedCards(conceptCount: number) {
    await addVideo("aaaaaaaaaaa", { major: "エンジニア" });
    const names = Array.from({ length: conceptCount }, (_, i) => `概念${i}`);
    await summarizeVideo(env, "aaaaaaaaaaa", deps(names), NOON_JST - 24 * H);
  }

  it("shows up to five cards, one per concept, and counts answers toward today's five", async () => {
    await seedCards(7);
    const today = await todaysReview(env.DB, NOON_JST);
    expect(today.cards).toHaveLength(5);
    expect(new Set(today.cards.map((c) => c.conceptName)).size).toBe(5);
    expect(today.cards[0]!.choices).toEqual(["A", "B", "C", "D"]);

    const first = today.cards[0]!;
    const r = await answerCard(env.DB, first.id, 3, {}, NOON_JST);
    expect(r!.due).toBeGreaterThan(NOON_JST);

    const after = await todaysReview(env.DB, NOON_JST + H);
    expect(after.answeredToday).toBe(1);
    expect(after.cards).toHaveLength(4);
    expect(after.cards.map((c) => c.id)).not.toContain(first.id);
  });

  it("shows nothing on the day the cards were made", async () => {
    await addVideo("aaaaaaaaaaa", { major: "エンジニア" });
    await summarizeVideo(env, "aaaaaaaaaaa", deps(["x"]), NOON_JST);
    expect((await todaysReview(env.DB, NOON_JST + H)).cards).toHaveLength(0);
  });

  it("schedules a card further out when it was easy than when it was forgotten", async () => {
    await seedCards(2);
    const { cards } = await todaysReview(env.DB, NOON_JST);
    const again = await answerCard(env.DB, cards[0]!.id, 1, {}, NOON_JST);
    const easy = await answerCard(env.DB, cards[1]!.id, 4, {}, NOON_JST);
    expect(easy!.due).toBeGreaterThan(again!.due);
  });

  it("exposes review through the API", async () => {
    await seedCards(1);
    const cookie = await sessionCookie();
    const res = await workerFetch("/api/review/today", { headers: { cookie } });
    const body = (await res.json()) as { cards: { id: number }[] };
    expect(body.cards.length).toBeGreaterThan(0);
    const bad = await workerFetch(`/api/review/${body.cards[0]!.id}/answer`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ rating: 9 }),
    });
    expect(bad.status).toBe(400);
    const ok = await workerFetch(`/api/review/${body.cards[0]!.id}/answer`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ rating: 3 }),
    });
    expect(ok.status).toBe(200);

    const detail = await workerFetch("/api/videos/aaaaaaaaaaa", { headers: { cookie } });
    const d = (await detail.json()) as { summary: { short: string[] }; concepts: unknown[] };
    expect(d.summary.short).toHaveLength(3);
    expect(d.concepts).toHaveLength(1);
  });
});

describe("conceptKey", () => {
  it("ignores case, width and spaces", () => {
    expect(conceptKey("Kubernetes の HPA")).toBe(conceptKey("ｋｕｂｅｒｎｅｔｅｓ　の　hpa"));
  });
});

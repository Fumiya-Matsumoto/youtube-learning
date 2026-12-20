import { describe, expect, it } from "vitest";
import { cleanTakeoutTitle, parseWatchHistory } from "../src/shared/takeout";
import { env, sessionCookie, workerFetch } from "./helpers";

const SAMPLE = [
  {
    header: "YouTube",
    title: "Watched Kubernetes HPA explained",
    titleUrl: "https://www.youtube.com/watch?v=aaaaaaaaaaa",
    subtitles: [{ name: "Infra Ch", url: "https://www.youtube.com/channel/UC1" }],
    time: "2026-12-10T12:00:00.000Z",
    products: ["YouTube"],
  },
  {
    header: "YouTube",
    title: "箱根駅伝 2027 予想 を視聴しました",
    titleUrl: "https://www.youtube.com/watch?v=bbbbbbbbbbb",
    subtitles: [{ name: "陸上ch" }],
    time: "2026-12-11T12:00:00.000Z",
  },
  {
    header: "YouTube",
    title: "Watched Some Ad",
    titleUrl: "https://www.youtube.com/watch?v=ccccccccccc",
    time: "2026-12-11T12:00:00.000Z",
    details: [{ name: "From Google Ads" }],
  },
  { header: "YouTube Music", title: "Watched song", titleUrl: "https://www.youtube.com/watch?v=ddddddddddd", time: "2026-12-11T12:00:00.000Z" },
  { header: "YouTube", title: "Watched a video that has been removed", time: "2026-12-11T12:00:00.000Z" },
  { header: "YouTube", title: "Watched old", titleUrl: "https://www.youtube.com/watch?v=eeeeeeeeeee", time: "2020-01-01T00:00:00.000Z" },
];

describe("parseWatchHistory", () => {
  it("keeps real watches and skips ads, music, removed and old ones", () => {
    const r = parseWatchHistory(SAMPLE, { sinceMs: Date.parse("2026-01-01T00:00:00Z") });
    expect(r.entries).toEqual([
      { videoId: "aaaaaaaaaaa", watchedAt: Date.parse("2026-12-10T12:00:00.000Z"), title: "Kubernetes HPA explained", channelTitle: "Infra Ch" },
      { videoId: "bbbbbbbbbbb", watchedAt: Date.parse("2026-12-11T12:00:00.000Z"), title: "箱根駅伝 2027 予想", channelTitle: "陸上ch" },
    ]);
    expect(r.skipped).toEqual({ ads: 1, music: 1, removed: 1, old: 1 });
  });

  it("can include YouTube Music", () => {
    const r = parseWatchHistory(SAMPLE, { includeMusic: true });
    expect(r.entries.map((e) => e.videoId)).toContain("ddddddddddd");
  });

  it("rejects something that is not a history file", () => {
    expect(() => parseWatchHistory({ foo: 1 })).toThrow();
  });

  it("cleans titles in English and Japanese", () => {
    expect(cleanTakeoutTitle("Watched 「RAG入門」")).toBe("RAG入門");
    expect(cleanTakeoutTitle("「RAG入門」を視聴しました")).toBe("RAG入門");
  });
});

describe("POST /api/takeout/import", () => {
  it("imports entries once, even if the same file is sent twice", async () => {
    const cookie = await sessionCookie();
    const { entries } = parseWatchHistory(SAMPLE);
    const send = () =>
      workerFetch("/api/takeout/import", {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({ entries }),
      });
    expect(await (await send()).json()).toEqual({ added: 3 });
    expect(await (await send()).json()).toEqual({ added: 0 });

    const row = await env.DB.prepare("SELECT title, channel_title FROM videos WHERE id = 'aaaaaaaaaaa'").first();
    expect(row).toEqual({ title: "Kubernetes HPA explained", channel_title: "Infra Ch" });
    const state = await workerFetch("/api/takeout", { headers: { cookie } });
    expect(await state.json()).toMatchObject({ last: { added: 3 } });
  });

  it("rejects bad entries and oversized chunks", async () => {
    const cookie = await sessionCookie();
    const post = (body: unknown) =>
      workerFetch("/api/takeout/import", {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    expect((await post({ entries: [{ videoId: "bad", watchedAt: 1 }] })).status).toBe(400);
    const many = Array.from({ length: 501 }, () => ({ videoId: "aaaaaaaaaaa", watchedAt: 1 }));
    expect((await post({ entries: many })).status).toBe(400);
  });
});

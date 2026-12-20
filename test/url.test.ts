import { describe, expect, it } from "vitest";
import { findAllVideoIds, findVideoId, parseIsoDuration, videoIdFromUrl } from "../src/worker/youtube/url";

describe("videoIdFromUrl", () => {
  it.each([
    ["https://www.youtube.com/watch?v=dQw4w9WgXcQ", "dQw4w9WgXcQ"],
    ["https://youtube.com/watch?v=dQw4w9WgXcQ&t=42s", "dQw4w9WgXcQ"],
    ["https://m.youtube.com/watch?v=dQw4w9WgXcQ", "dQw4w9WgXcQ"],
    ["https://music.youtube.com/watch?v=dQw4w9WgXcQ&list=RD", "dQw4w9WgXcQ"],
    ["https://youtu.be/dQw4w9WgXcQ?si=abc", "dQw4w9WgXcQ"],
    ["https://www.youtube.com/shorts/dQw4w9WgXcQ", "dQw4w9WgXcQ"],
    ["https://www.youtube.com/live/dQw4w9WgXcQ?feature=share", "dQw4w9WgXcQ"],
    ["https://www.youtube.com/embed/dQw4w9WgXcQ", "dQw4w9WgXcQ"],
  ])("reads %s", (url, id) => {
    expect(videoIdFromUrl(url)).toBe(id);
  });

  it.each([
    "https://www.youtube.com/playlist?list=PL123",
    "https://www.youtube.com/@somechannel",
    "https://example.com/watch?v=dQw4w9WgXcQ",
    "https://youtu.be/short",
    "not a url",
  ])("ignores %s", (url) => {
    expect(videoIdFromUrl(url)).toBeNull();
  });
});

describe("findVideoId", () => {
  it("finds a URL inside shared text", () => {
    expect(findVideoId("この動画おすすめ https://youtu.be/dQw4w9WgXcQ?si=x ぜひ")).toBe("dQw4w9WgXcQ");
  });
});

describe("findAllVideoIds", () => {
  it("lists video links in a description in order, without duplicates", () => {
    const text = `前編 → https://youtu.be/AAAAAAAAAAA
後編: https://www.youtube.com/watch?v=BBBBBBBBBBB
もう一度 https://youtu.be/AAAAAAAAAAA
チャンネル https://www.youtube.com/@foo`;
    expect(findAllVideoIds(text)).toEqual(["AAAAAAAAAAA", "BBBBBBBBBBB"]);
  });
});

describe("parseIsoDuration", () => {
  it.each([
    ["PT45S", 45],
    ["PT12M3S", 723],
    ["PT1H2M3S", 3723],
    ["P1DT1S", 86401],
    ["PT0S", 0],
  ])("parses %s", (iso, sec) => {
    expect(parseIsoDuration(iso)).toBe(sec);
  });

  it("returns null for junk", () => {
    expect(parseIsoDuration("abc")).toBeNull();
    expect(parseIsoDuration(undefined)).toBeNull();
  });
});

import { describe, expect, it } from "vitest";
import { decryptString, encryptString, timingSafeEqual } from "../src/worker/lib/crypto";

const KEY = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";

describe("crypto", () => {
  it("encrypts and decrypts a string", async () => {
    const enc = await encryptString(KEY, "refresh-token-123");
    expect(enc).not.toContain("refresh-token-123");
    expect(await decryptString(KEY, enc)).toBe("refresh-token-123");
  });

  it("uses a fresh IV each time", async () => {
    const a = await encryptString(KEY, "same");
    const b = await encryptString(KEY, "same");
    expect(a).not.toBe(b);
  });

  it("rejects a key of the wrong length", async () => {
    await expect(encryptString("c2hvcnQ=", "x")).rejects.toThrow(/32 bytes/);
  });

  it("compares strings without short-circuiting", () => {
    expect(timingSafeEqual("abc", "abc")).toBe(true);
    expect(timingSafeEqual("abc", "abd")).toBe(false);
    expect(timingSafeEqual("abc", "abcd")).toBe(false);
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";
import { getGoogleAccessToken, GoogleNotConnectedError, saveGoogleTokens } from "../src/worker/auth/google";
import { cookieHeader, env, fakeIdToken, workerFetch } from "./helpers";

afterEach(() => {
  vi.restoreAllMocks();
});

async function startLogin() {
  const res = await workerFetch("/auth/login");
  expect(res.status).toBe(302);
  const location = new URL(res.headers.get("location")!);
  return { res, location, cookies: cookieHeader(res), state: location.searchParams.get("state")! };
}

function mockGoogleToken(claims: Record<string, unknown>) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url === "https://oauth2.googleapis.com/token") {
      return Response.json({
        access_token: "access-1",
        expires_in: 3600,
        refresh_token: "refresh-1",
        scope: "openid email https://www.googleapis.com/auth/youtube.readonly",
        token_type: "Bearer",
        id_token: fakeIdToken({
          iss: "https://accounts.google.com",
          aud: env.GOOGLE_CLIENT_ID,
          exp: Math.floor(Date.now() / 1000) + 3600,
          email_verified: true,
          ...claims,
        }),
      });
    }
    throw new Error(`unexpected fetch ${url}`);
  });
}

describe("health", () => {
  it("responds without login", async () => {
    const res = await workerFetch("/api/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });
});

describe("login flow", () => {
  it("rejects /api/me without a session", async () => {
    const res = await workerFetch("/api/me");
    expect(res.status).toBe(401);
  });

  it("redirects to Google with PKCE, offline access and YouTube read-only scope", async () => {
    const { location, cookies } = await startLogin();
    expect(location.origin + location.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(location.searchParams.get("redirect_uri")).toBe("https://app.example.com/auth/callback");
    expect(location.searchParams.get("code_challenge_method")).toBe("S256");
    expect(location.searchParams.get("access_type")).toBe("offline");
    expect(location.searchParams.get("scope")).toContain("https://www.googleapis.com/auth/youtube.readonly");
    expect(cookies).toContain("yl_oauth_state=");
    expect(cookies).toContain("yl_oauth_verifier=");
  });

  it("rejects a callback whose state does not match", async () => {
    const { cookies } = await startLogin();
    const res = await workerFetch("/auth/callback?code=abc&state=wrong", { headers: { cookie: cookies } });
    expect(res.status).toBe(400);
  });

  it("signs in the allowed account and stores encrypted tokens", async () => {
    mockGoogleToken({ email: "Me@Example.com" });
    const { cookies, state } = await startLogin();
    const res = await workerFetch(`/auth/callback?code=abc&state=${state}`, { headers: { cookie: cookies } });
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/");
    const session = cookieHeader(res);
    expect(session).toMatch(/yl_session=/);

    const me = await workerFetch("/api/me", { headers: { cookie: session } });
    expect(me.status).toBe(200);
    expect(await me.json()).toMatchObject({ email: "Me@Example.com", google: { connected: true } });

    const row = await env.DB.prepare("SELECT refresh_token_enc, access_token_enc FROM google_account WHERE id = 1").first<{
      refresh_token_enc: string;
      access_token_enc: string;
    }>();
    expect(row?.refresh_token_enc).toBeTruthy();
    expect(row?.refresh_token_enc).not.toContain("refresh-1");
    expect(row?.access_token_enc).not.toContain("access-1");

    const logout = await workerFetch("/auth/logout", { method: "POST", headers: { cookie: session } });
    expect(logout.status).toBe(200);
    const after = await workerFetch("/api/me", { headers: { cookie: session } });
    expect(after.status).toBe(401);
  });

  it("refuses any other Google account", async () => {
    mockGoogleToken({ email: "someone-else@example.com" });
    const { cookies, state } = await startLogin();
    const res = await workerFetch(`/auth/callback?code=abc&state=${state}`, { headers: { cookie: cookies } });
    expect(res.status).toBe(403);
    const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM google_account").first<{ n: number }>();
    expect(count?.n).toBe(0);
  });
});

describe("getGoogleAccessToken", () => {
  it("throws when no account is connected", async () => {
    await expect(getGoogleAccessToken(env)).rejects.toBeInstanceOf(GoogleNotConnectedError);
  });

  it("returns the stored token while it is valid", async () => {
    const now = Date.now();
    await saveGoogleTokens(env, "me@example.com", { access_token: "a1", expires_in: 3600, refresh_token: "r1", token_type: "Bearer" }, now);
    expect(await getGoogleAccessToken(env, now)).toBe("a1");
  });

  it("refreshes an expired token and keeps the refresh token", async () => {
    const past = Date.now() - 2 * 3600 * 1000;
    await saveGoogleTokens(env, "me@example.com", { access_token: "old", expires_in: 3600, refresh_token: "r1", token_type: "Bearer" }, past);
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (_input, init) => {
      const body = new URLSearchParams(String(init?.body));
      expect(body.get("grant_type")).toBe("refresh_token");
      expect(body.get("refresh_token")).toBe("r1");
      return Response.json({ access_token: "new", expires_in: 3600, token_type: "Bearer" });
    });
    expect(await getGoogleAccessToken(env)).toBe("new");
    expect(fetchSpy).toHaveBeenCalledOnce();
    // 次はリフレッシュせずに新しいトークンを返す
    expect(await getGoogleAccessToken(env)).toBe("new");
    expect(fetchSpy).toHaveBeenCalledOnce();
  });
});

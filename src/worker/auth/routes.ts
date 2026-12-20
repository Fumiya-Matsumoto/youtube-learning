import { Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { AppEnv } from "../env";
import { randomToken, timingSafeEqual } from "../lib/crypto";
import {
  buildAuthUrl,
  exchangeCode,
  isAllowedEmail,
  parseIdToken,
  pkceChallenge,
  saveGoogleTokens,
} from "./google";
import { createSession, destroySession } from "./session";

const STATE_COOKIE = "yl_oauth_state";
const VERIFIER_COOKIE = "yl_oauth_verifier";

export const authRoutes = new Hono<AppEnv>();

function redirectUri(url: string): string {
  return `${new URL(url).origin}/auth/callback`;
}

authRoutes.get("/login", async (c) => {
  const state = randomToken(24);
  const verifier = randomToken(48);
  const secure = new URL(c.req.url).protocol === "https:";
  const cookieOpts = { httpOnly: true, secure, sameSite: "Lax" as const, path: "/auth", maxAge: 600 };
  setCookie(c, STATE_COOKIE, state, cookieOpts);
  setCookie(c, VERIFIER_COOKIE, verifier, cookieOpts);
  const url = buildAuthUrl({
    clientId: c.env.GOOGLE_CLIENT_ID,
    redirectUri: redirectUri(c.req.url),
    state,
    codeChallenge: await pkceChallenge(verifier),
  });
  return c.redirect(url, 302);
});

authRoutes.get("/callback", async (c) => {
  const error = c.req.query("error");
  if (error) return c.redirect(`/?login_error=${encodeURIComponent(error)}`, 302);

  const code = c.req.query("code");
  const state = c.req.query("state");
  const expectedState = getCookie(c, STATE_COOKIE);
  const verifier = getCookie(c, VERIFIER_COOKIE);
  deleteCookie(c, STATE_COOKIE, { path: "/auth" });
  deleteCookie(c, VERIFIER_COOKIE, { path: "/auth" });

  if (!code || !state || !expectedState || !verifier || !timingSafeEqual(state, expectedState)) {
    return c.text("ログインの確認に失敗しました。もう一度やり直してください。", 400);
  }

  const tokens = await exchangeCode(c.env, {
    code,
    redirectUri: redirectUri(c.req.url),
    codeVerifier: verifier,
  });
  if (!tokens.id_token) return c.text("Google からメールアドレスを受け取れませんでした。", 400);

  const claims = parseIdToken(tokens.id_token, c.env.GOOGLE_CLIENT_ID);
  if (!claims.email_verified || !isAllowedEmail(c.env, claims.email)) {
    return c.text("このアカウントではログインできません。", 403);
  }

  await saveGoogleTokens(c.env, claims.email!, tokens);
  await createSession(c, claims.email!);
  return c.redirect("/", 302);
});

authRoutes.post("/logout", async (c) => {
  await destroySession(c);
  return c.json({ ok: true });
});

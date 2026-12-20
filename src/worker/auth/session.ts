import type { Context, MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { AppEnv, Env } from "../env";
import { hmacSha256Base64Url, randomToken } from "../lib/crypto";

export const SESSION_COOKIE = "yl_session";
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 日

function isSecureRequest(c: Context): boolean {
  return new URL(c.req.url).protocol === "https:";
}

async function hashSessionId(env: Env, id: string): Promise<string> {
  return hmacSha256Base64Url(env.SESSION_SECRET, id);
}

export async function createSession(c: Context<AppEnv>, email: string, nowMs = Date.now()): Promise<void> {
  const id = randomToken(32);
  const idHash = await hashSessionId(c.env, id);
  await c.env.DB.prepare(
    "INSERT INTO sessions (id_hash, email, created_at, expires_at) VALUES (?1, ?2, ?3, ?4)",
  )
    .bind(idHash, email, nowMs, nowMs + SESSION_TTL_MS)
    .run();
  // 期限切れのセッションはついでに掃除する
  await c.env.DB.prepare("DELETE FROM sessions WHERE expires_at < ?1").bind(nowMs).run();
  setCookie(c, SESSION_COOKIE, id, {
    httpOnly: true,
    secure: isSecureRequest(c),
    sameSite: "Lax",
    path: "/",
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
  });
}

export async function readSessionEmail(c: Context<AppEnv>, nowMs = Date.now()): Promise<string | null> {
  const id = getCookie(c, SESSION_COOKIE);
  if (!id) return null;
  const idHash = await hashSessionId(c.env, id);
  const row = await c.env.DB.prepare("SELECT email, expires_at FROM sessions WHERE id_hash = ?1")
    .bind(idHash)
    .first<{ email: string; expires_at: number }>();
  if (!row || row.expires_at < nowMs) return null;
  return row.email;
}

export async function destroySession(c: Context<AppEnv>): Promise<void> {
  const id = getCookie(c, SESSION_COOKIE);
  if (id) {
    const idHash = await hashSessionId(c.env, id);
    await c.env.DB.prepare("DELETE FROM sessions WHERE id_hash = ?1").bind(idHash).run();
  }
  deleteCookie(c, SESSION_COOKIE, { path: "/", secure: isSecureRequest(c) });
}

/** ログイン必須の API に付けるミドルウェア */
export const requireSession: MiddlewareHandler<AppEnv> = async (c, next) => {
  const email = await readSessionEmail(c);
  if (!email) return c.json({ error: "unauthorized" }, 401);
  c.set("userEmail", email);
  await next();
};

import type { Env } from "../env";
import { base64UrlDecode, base64UrlEncode, decryptString, encryptString } from "../lib/crypto";

export const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
export const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";

/**
 * 1 回のログインでまとめてもらう権限。
 * - youtube.readonly: 高評価と自分の再生リストを読む
 * - drive.readonly: Takeout の書き出しファイルをドライブから読む（ステップ4で使う）
 */
export const GOOGLE_SCOPES = [
  "openid",
  "email",
  "https://www.googleapis.com/auth/youtube.readonly",
  "https://www.googleapis.com/auth/drive.readonly",
];

export interface GoogleTokenResponse {
  access_token: string;
  expires_in: number;
  refresh_token?: string;
  scope?: string;
  token_type: string;
  id_token?: string;
}

export interface IdTokenClaims {
  iss: string;
  aud: string;
  email?: string;
  email_verified?: boolean;
  exp: number;
}

export async function pkceChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return base64UrlEncode(digest);
}

export function buildAuthUrl(params: {
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
}): string {
  const url = new URL(GOOGLE_AUTH_URL);
  url.searchParams.set("client_id", params.clientId);
  url.searchParams.set("redirect_uri", params.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", GOOGLE_SCOPES.join(" "));
  url.searchParams.set("state", params.state);
  url.searchParams.set("code_challenge", params.codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  // リフレッシュトークンを毎回確実にもらうため offline + consent
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "consent");
  url.searchParams.set("include_granted_scopes", "true");
  return url.toString();
}

export async function exchangeCode(
  env: Env,
  params: { code: string; redirectUri: string; codeVerifier: string },
): Promise<GoogleTokenResponse> {
  const res = await fetch(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code: params.code,
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      redirect_uri: params.redirectUri,
      grant_type: "authorization_code",
      code_verifier: params.codeVerifier,
    }),
  });
  if (!res.ok) {
    throw new Error(`Google token exchange failed: ${res.status}`);
  }
  return (await res.json()) as GoogleTokenResponse;
}

/**
 * ID トークンの中身を読む。Google のトークンエンドポイントから TLS で直接受け取った
 * トークンなので、OpenID Connect の仕様どおり署名検証は省き、iss・aud・期限を確かめる。
 */
export function parseIdToken(idToken: string, clientId: string, nowMs = Date.now()): IdTokenClaims {
  const parts = idToken.split(".");
  if (parts.length !== 3) throw new Error("Malformed id_token");
  const claims = JSON.parse(new TextDecoder().decode(base64UrlDecode(parts[1]!))) as IdTokenClaims;
  if (claims.iss !== "https://accounts.google.com" && claims.iss !== "accounts.google.com") {
    throw new Error("Unexpected id_token issuer");
  }
  if (claims.aud !== clientId) throw new Error("Unexpected id_token audience");
  if (claims.exp * 1000 < nowMs) throw new Error("id_token expired");
  return claims;
}

export function isAllowedEmail(env: Env, email: string | undefined): boolean {
  if (!email || !env.ALLOWED_EMAIL) return false;
  return email.trim().toLowerCase() === env.ALLOWED_EMAIL.trim().toLowerCase();
}

export async function saveGoogleTokens(
  env: Env,
  email: string,
  tokens: GoogleTokenResponse,
  nowMs = Date.now(),
): Promise<void> {
  const accessEnc = await encryptString(env.TOKEN_ENCRYPTION_KEY, tokens.access_token);
  const refreshEnc = tokens.refresh_token
    ? await encryptString(env.TOKEN_ENCRYPTION_KEY, tokens.refresh_token)
    : null;
  const expiresAt = nowMs + tokens.expires_in * 1000;
  // リフレッシュトークンが返ってこなかったときは以前のものを残す
  await env.DB.prepare(
    `INSERT INTO google_account (id, email, refresh_token_enc, access_token_enc, access_token_expires_at, scope, updated_at)
     VALUES (1, ?1, ?2, ?3, ?4, ?5, ?6)
     ON CONFLICT (id) DO UPDATE SET
       email = excluded.email,
       refresh_token_enc = COALESCE(excluded.refresh_token_enc, google_account.refresh_token_enc),
       access_token_enc = excluded.access_token_enc,
       access_token_expires_at = excluded.access_token_expires_at,
       scope = COALESCE(excluded.scope, google_account.scope),
       updated_at = excluded.updated_at`,
  )
    .bind(email, refreshEnc, accessEnc, expiresAt, tokens.scope ?? null, nowMs)
    .run();
}

export class GoogleNotConnectedError extends Error {
  constructor(message = "Google account is not connected") {
    super(message);
    this.name = "GoogleNotConnectedError";
  }
}

/**
 * 有効なアクセストークンを返す。期限が近ければリフレッシュトークンで取り直す。
 * 同期ジョブ（Cron）からも呼べるよう、ログイン中かどうかには依存しない。
 */
export async function getGoogleAccessToken(env: Env, nowMs = Date.now()): Promise<string> {
  const row = await env.DB.prepare(
    "SELECT email, refresh_token_enc, access_token_enc, access_token_expires_at FROM google_account WHERE id = 1",
  ).first<{
    email: string;
    refresh_token_enc: string | null;
    access_token_enc: string | null;
    access_token_expires_at: number | null;
  }>();
  if (!row) throw new GoogleNotConnectedError();

  const marginMs = 60_000;
  if (row.access_token_enc && row.access_token_expires_at && row.access_token_expires_at - marginMs > nowMs) {
    return decryptString(env.TOKEN_ENCRYPTION_KEY, row.access_token_enc);
  }
  if (!row.refresh_token_enc) {
    throw new GoogleNotConnectedError("No refresh token stored; sign in again");
  }

  const refreshToken = await decryptString(env.TOKEN_ENCRYPTION_KEY, row.refresh_token_enc);
  const res = await fetch(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }),
  });
  if (!res.ok) {
    // invalid_grant などは再ログインが必要
    throw new GoogleNotConnectedError(`Token refresh failed: ${res.status}`);
  }
  const tokens = (await res.json()) as GoogleTokenResponse;
  await saveGoogleTokens(env, row.email, tokens, nowMs);
  return tokens.access_token;
}

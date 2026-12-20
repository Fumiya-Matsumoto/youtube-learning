import { env } from "cloudflare:workers";
import { exports } from "cloudflare:workers";

export const BASE = "https://app.example.com";

export function workerFetch(path: string, init?: RequestInit): Promise<Response> {
  return (exports as unknown as { default: Fetcher }).default.fetch(new Request(`${BASE}${path}`, { redirect: "manual", ...init }));
}

/** Set-Cookie から name=value だけを取り出して Cookie ヘッダー用に並べる */
export function cookieHeader(res: Response): string {
  return res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0]!)
    .filter((c) => !c.endsWith("="))
    .join("; ");
}

export function fakeIdToken(claims: Record<string, unknown>): string {
  const enc = (o: unknown) =>
    btoa(JSON.stringify(o)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `${enc({ alg: "RS256", typ: "JWT" })}.${enc(claims)}.sig`;
}

export { env };

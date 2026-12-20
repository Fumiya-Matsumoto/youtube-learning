export interface Me {
  email: string;
  google: { connected: boolean; scope?: string | null };
}

export type EventSource = "like" | "playlist" | "capture" | "takeout";

export interface VideoItem {
  id: string;
  title: string | null;
  channelTitle: string | null;
  durationSeconds: number | null;
  categoryMajor: string | null;
  categoryMinor: string | null;
  lastSeenAt: number;
  sources: EventSource[];
}

export interface SyncResult {
  at: number;
  likesAdded: number;
  runPlaylistAdded: number;
  runPlaylistFound: boolean;
  metadataFetched: number;
  error?: string;
}

export class UnauthorizedError extends Error {}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly body: unknown,
  ) {
    super(`API error ${status}`);
  }
}

async function handle<T>(res: Response): Promise<T> {
  if (res.status === 401) throw new UnauthorizedError();
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, body);
  return body as T;
}

export async function apiGet<T>(path: string): Promise<T> {
  return handle<T>(await fetch(path, { credentials: "same-origin" }));
}

export async function apiPost<T>(path: string, body?: unknown): Promise<T> {
  return handle<T>(
    await fetch(path, {
      method: "POST",
      credentials: "same-origin",
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
}

export async function apiPatch<T>(path: string, body: unknown): Promise<T> {
  return handle<T>(
    await fetch(path, {
      method: "PATCH",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

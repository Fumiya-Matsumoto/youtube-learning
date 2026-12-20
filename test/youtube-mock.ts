import { vi } from "vitest";

export interface FakeItem {
  videoId: string;
  addedAt: string;
  title?: string;
}

export interface FakeYouTube {
  likes: FakeItem[];
  playlists: { id: string; title: string; items: FakeItem[] }[];
  videos: Record<string, { title: string; description?: string; channelId?: string; channelTitle?: string; duration?: string; tags?: string[] }>;
  calls: string[];
}

export function fakeYouTube(init: Partial<FakeYouTube> = {}): FakeYouTube {
  return { likes: [], playlists: [], videos: {}, calls: [], ...init };
}

/** fetch を差し替えて、YouTube Data API と Google のトークン更新を真似る */
export function mockYouTubeFetch(state: FakeYouTube, pageSize = 50) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    state.calls.push(`${url.pathname}${url.search}`);
    if (url.href === "https://oauth2.googleapis.com/token") {
      return Response.json({ access_token: "fresh", expires_in: 3600, token_type: "Bearer" });
    }
    const path = url.pathname.replace("/youtube/v3/", "");
    if (path === "channels") {
      return Response.json({ items: [{ contentDetails: { relatedPlaylists: { likes: "LL" } } }] });
    }
    if (path === "playlists") {
      return Response.json({
        items: state.playlists.map((p) => ({ id: p.id, snippet: { title: p.title }, contentDetails: { itemCount: p.items.length } })),
      });
    }
    if (path === "playlistItems") {
      const id = url.searchParams.get("playlistId");
      const all = id === "LL" ? state.likes : (state.playlists.find((p) => p.id === id)?.items ?? []);
      const start = Number(url.searchParams.get("pageToken") ?? 0);
      const slice = all.slice(start, start + pageSize);
      const next = start + pageSize < all.length ? String(start + pageSize) : undefined;
      return Response.json({
        items: slice.map((it) => ({
          snippet: { publishedAt: it.addedAt, title: it.title ?? `title ${it.videoId}`, resourceId: { videoId: it.videoId } },
          contentDetails: { videoId: it.videoId },
          status: { privacyStatus: "public" },
        })),
        ...(next ? { nextPageToken: next } : {}),
      });
    }
    if (path === "videos") {
      const ids = (url.searchParams.get("id") ?? "").split(",");
      return Response.json({
        items: ids
          .filter((id) => state.videos[id])
          .map((id) => {
            const v = state.videos[id]!;
            return {
              id,
              snippet: {
                title: v.title,
                description: v.description ?? "",
                channelId: v.channelId ?? "UC1",
                channelTitle: v.channelTitle ?? "Channel",
                tags: v.tags ?? [],
                publishedAt: "2026-01-01T00:00:00Z",
              },
              contentDetails: { duration: v.duration ?? "PT10M" },
            };
          }),
      });
    }
    throw new Error(`unexpected fetch ${url.href}`);
  });
}

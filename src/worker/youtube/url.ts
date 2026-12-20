const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const YT_HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "music.youtube.com",
  "youtube-nocookie.com",
  "www.youtube-nocookie.com",
]);

/** 1 つの URL から YouTube の動画 ID を取り出す。動画でなければ null */
export function videoIdFromUrl(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  if (host === "youtu.be") {
    const id = url.pathname.split("/")[1] ?? "";
    return VIDEO_ID.test(id) ? id : null;
  }
  if (!YT_HOSTS.has(host)) return null;
  const v = url.searchParams.get("v");
  if (url.pathname === "/watch" && v && VIDEO_ID.test(v)) return v;
  const m = url.pathname.match(/^\/(?:shorts|live|embed|v)\/([A-Za-z0-9_-]{11})(?:[/?]|$)/);
  return m ? m[1]! : null;
}

/** 文章の中から最初に見つかった YouTube 動画の ID を返す（共有シートが文章ごと渡してくる場合用） */
export function findVideoId(text: string): string | null {
  const direct = videoIdFromUrl(text);
  if (direct) return direct;
  for (const match of text.matchAll(/https?:\/\/[^\s<>"']+/g)) {
    const id = videoIdFromUrl(match[0]);
    if (id) return id;
  }
  return null;
}

/** 概要欄などに出てくる YouTube 動画 ID をすべて（重複なし・出現順に）返す */
export function findAllVideoIds(text: string): string[] {
  const out: string[] = [];
  for (const match of text.matchAll(/https?:\/\/[^\s<>"')\]]+/g)) {
    const id = videoIdFromUrl(match[0]);
    if (id && !out.includes(id)) out.push(id);
  }
  return out;
}

/** ISO 8601 の長さ（PT1H2M3S, P1DT2H など）を秒にする */
export function parseIsoDuration(iso: string | undefined | null): number | null {
  if (!iso) return null;
  const m = iso.match(/^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/);
  if (!m) return null;
  const [, d, h, min, s] = m;
  return Number(d ?? 0) * 86400 + Number(h ?? 0) * 3600 + Number(min ?? 0) * 60 + Math.round(Number(s ?? 0));
}

export function thumbnailUrl(videoId: string): string {
  return `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`;
}

export function watchUrl(videoId: string, startSeconds?: number): string {
  const t = startSeconds ? `&t=${Math.floor(startSeconds)}s` : "";
  return `https://www.youtube.com/watch?v=${videoId}${t}`;
}

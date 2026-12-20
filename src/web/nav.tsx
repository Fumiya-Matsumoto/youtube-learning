import { createContext, useContext } from "react";

export type Tab = "today" | "queue" | "library" | "review";

export type Screen =
  | { kind: "video"; id: string }
  | { kind: "review"; videoId?: string }
  | { kind: "category"; major: string; minor?: string }
  | { kind: "list"; filter: "favorite" | "todo" | "done" }
  | { kind: "settings" };

export interface Nav {
  push: (s: Screen) => void;
  back: () => void;
}

export const NavContext = createContext<Nav>({ push: () => {}, back: () => {} });

export function useNav(): Nav {
  return useContext(NavContext);
}

export function youtubeUrl(id: string, seconds?: number | null): string {
  return `https://www.youtube.com/watch?v=${id}${seconds ? `&t=${Math.max(0, Math.floor(seconds))}s` : ""}`;
}

export function thumbUrl(id: string): string {
  return `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;
}

export function formatTimestamp(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}

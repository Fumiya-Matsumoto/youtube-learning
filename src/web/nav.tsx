import { createContext, useContext } from "react";

export interface Nav {
  openVideo: (id: string) => void;
  openReview: () => void;
}

export const NavContext = createContext<Nav>({ openVideo: () => {}, openReview: () => {} });

export function useNav(): Nav {
  return useContext(NavContext);
}

export function youtubeUrl(id: string, seconds?: number | null): string {
  return `https://www.youtube.com/watch?v=${id}${seconds ? `&t=${Math.max(0, Math.floor(seconds))}s` : ""}`;
}

export function formatTimestamp(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}

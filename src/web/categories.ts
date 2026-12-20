import { apiGet } from "./api";

export interface CategoryRow {
  major: string;
  minor: string;
  count: number;
}

export interface CategoriesResponse {
  categories: CategoryRow[];
  uncategorized: number;
}

let cache: Promise<CategoriesResponse> | null = null;

export function fetchCategories(force = false): Promise<CategoriesResponse> {
  if (!cache || force) cache = apiGet<CategoriesResponse>("/api/categories");
  return cache;
}

export function groupByMajor(rows: CategoryRow[]): { major: string; total: number; minors: CategoryRow[] }[] {
  const out: { major: string; total: number; minors: CategoryRow[] }[] = [];
  for (const r of rows) {
    let g = out.find((x) => x.major === r.major);
    if (!g) {
      g = { major: r.major, total: 0, minors: [] };
      out.push(g);
    }
    g.total += r.count;
    g.minors.push(r);
  }
  return out;
}

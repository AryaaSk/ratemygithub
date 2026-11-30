import type { LeaderboardRow } from "@/lib/data";

export const LEADERBOARD_PAGE_SIZE = 100;
export const SHAME_PAGE_SIZE = 6;
export type LeaderboardKind = "top" | "shame";
export type LeaderboardPage = {
  rows: LeaderboardRow[];
  total: number;
  page: number;
  pageSize: number;
  match?: { login: string; rank: number } | null;
};

export function normalizeLeaderboardLogin(value: string): string | null {
  const login = value.trim().replace(/^@/, "").toLowerCase();
  return /^[a-z\d](?:[a-z\d]|-(?=[a-z\d])){0,38}$/.test(login) ? login : null;
}

export function parseLeaderboardPage(value: string | null): number | null {
  if (value === null) return 1;
  if (!/^[1-9]\d{0,6}$/.test(value)) return null;
  return Number(value);
}

import type { LeaderboardRow } from "@/lib/data";

export const LEADERBOARD_PAGE_SIZE = 100;
export const SHAME_PAGE_SIZE = 6;
export type LeaderboardKind = "top" | "shame";
export type LeaderboardPage = {
  rows: LeaderboardRow[];
  total: number;
  page: number;
  pageSize: number;
};

export function parseLeaderboardPage(value: string | null): number | null {
  if (value === null) return 1;
  if (!/^[1-9]\d{0,6}$/.test(value)) return null;
  return Number(value);
}

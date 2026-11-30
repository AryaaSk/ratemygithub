import { z } from "zod";
import { CATEGORIES, type CategoryKey } from "@/lib/scoring/rubric";

export const loginSchema = z
  .string()
  .trim()
  .regex(
    /^[a-zA-Z0-9](?:[a-zA-Z0-9]|-(?=[a-zA-Z0-9])){0,38}$/,
    "Enter a valid GitHub username.",
  )
  .transform((s) => s.toLowerCase());
export const profileInput = z.object({ login: loginSchema });
export const leagueInput = profileInput.extend({
  name: z
    .string()
    .trim()
    .min(3, "Use at least 3 characters for the league name.")
    .max(60),
  description: z.string().trim().max(240).default(""),
  kind: z.enum(["friends", "college", "community", "team"]),
});
export type Player = {
  login: string;
  score: number;
  tier: string;
  avatar: string | null;
  categories: Record<CategoryKey, number>;
  ratedAt: string;
};
export type League = {
  id: string;
  name: string;
  description: string;
  kind: string;
  members: number;
};

export function comparePlayers(a: Player, b: Player) {
  const delta = Math.round((a.score - b.score) * 10) / 10;
  return {
    delta,
    winner: delta === 0 ? null : delta > 0 ? a.login : b.login,
    categories: CATEGORIES.map((c) => ({
      ...c,
      a: a.categories[c.key],
      b: b.categories[c.key],
    })),
  };
}

export function rankPlayers(players: Player[]) {
  const sorted = [...players].sort(
    (a, b) =>
      b.score - a.score ||
      a.login.toLowerCase().localeCompare(b.login.toLowerCase()),
  );
  let rank = 1;
  return sorted.map((p, i) => {
    if (i === 0 || p.score !== sorted[i - 1].score) rank = i + 1;
    return { ...p, rank };
  });
}

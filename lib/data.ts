import "server-only";
import {
  getLeaderboardPage,
  getRecentRatings,
  getLatestRating,
  getRecentRoastSamples,
  getDailyStats,
  getTopClimbers,
  type RoastSample,
  type DailyStats,
  type Climber,
} from "@/lib/db/queries";
import { db, schema } from "@/lib/db/client";
import { eq, sql } from "drizzle-orm";
import {
  leaderboardRows as mockLeaderboardRows,
  recentRows as mockRecentRows,
  MOCK_BY_LOGIN,
  type RatedUser,
} from "@/lib/mock";
import { tierForScore } from "@/lib/scoring/rubric";
import type { Tier } from "@/lib/scoring/rubric";
import { LEADERBOARD_PAGE_SIZE, SHAME_PAGE_SIZE, type LeaderboardKind, type LeaderboardPage } from "@/lib/leaderboard";

/**
 * Data gateway. If DATABASE_URL is unset, every reader falls back to the
 * mock fixture so the whole site demos without infra. The moment a real
 * DB is configured, every page starts reading live data.
 */

const HAS_DB = Boolean(process.env.DATABASE_URL);

export type LeaderboardRow = {
  login: string;
  avatarUrl: string | null;
  score: number;
  tier: Tier;
  ratedAt: string;
};

function mockToRow(r: {
  login: string;
  avatar: string;
  score: number;
  tier: Tier;
  ratedAt: string;
}): LeaderboardRow {
  return {
    login: r.login,
    avatarUrl: r.avatar,
    score: r.score,
    tier: r.tier,
    ratedAt: r.ratedAt,
  };
}

/**
 * Collapse duplicate logins (users rated more than once) to a single row.
 * Keeps the first occurrence, so callers that pre-sort by score desc get
 * the user's best score, and callers sorted by recency get their latest.
 */
function dedupeByLogin<T extends { login: string }>(rows: T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const r of rows) {
    const k = r.login.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(r);
  }
  return out;
}

export async function leaderboardPageData(kind: LeaderboardKind, requestedPage = 1, searchLogin?: string): Promise<LeaderboardPage> {
  if (HAS_DB) return getLeaderboardPage(kind, requestedPage, searchLogin);
  const all = dedupeByLogin(mockLeaderboardRows().map(mockToRow));
  const pageSize = kind === "shame" ? SHAME_PAGE_SIZE : LEADERBOARD_PAGE_SIZE;
  const index = searchLogin ? all.findIndex((row) => row.login.toLowerCase() === searchLogin.toLowerCase()) : -1;
  const match = index >= 0 ? { login: all[index].login, rank: index + 1 } : null;
  if (match) requestedPage = Math.ceil(match.rank / pageSize);
  const page = kind === "shame" ? 1 : Math.min(requestedPage, Math.max(1, Math.ceil(all.length / pageSize)));
  const rows = kind === "shame" ? all.slice(-pageSize).reverse() : all.slice((page - 1) * pageSize, page * pageSize);
  return { rows, total: all.length, page, pageSize, match };
}

export async function recentRowsData(): Promise<LeaderboardRow[]> {
  if (!HAS_DB) return mockRecentRows().map(mockToRow);
  const rows = await getRecentRatings(20);
  return rows.map((r) => ({
    login: r.login,
    avatarUrl: r.avatarUrl,
    score: r.score,
    tier: r.tier as Tier,
    ratedAt: r.ratedAt.toISOString(),
  }));
}

// -----------------------------------------------------------------------------
// "Daily vibes" homepage panel — recent roasts, stats, climbers.
// -----------------------------------------------------------------------------

export type DailyVibes = {
  stats: DailyStats;
  roasts: RoastSample[];
  climbers: Climber[];
};

const VIBES_HOURS = 48;
const ROASTS_SHOWN = 3;
const CLIMBERS_SHOWN = 3;

export async function dailyVibesData(): Promise<DailyVibes> {
  if (!HAS_DB) return mockVibes();
  const [stats, roastPool, climbers] = await Promise.all([
    getDailyStats(VIBES_HOURS),
    // Pool more than we render so each ISR rebuild rotates the line shown.
    getRecentRoastSamples(VIBES_HOURS, 24),
    getTopClimbers(VIBES_HOURS, CLIMBERS_SHOWN),
  ]);
  return {
    stats,
    roasts: roastPool.slice(0, ROASTS_SHOWN),
    climbers,
  };
}

function mockVibes(): DailyVibes {
  // Sample from existing mock users so the panel has something to show in
  // local dev without DB.
  const users = Object.values(MOCK_BY_LOGIN);
  const pool = users.flatMap((u) =>
    u.roasts.map((r) => ({
      login: u.login,
      displayLogin: u.login,
      avatarUrl: u.avatar,
      score: u.score,
      tier: u.tier,
      label: r.label,
      body: r.body,
      flavor: r.flavor,
    })),
  );
  // Stable but pseudo-random pick on every dev refresh.
  const shuffled = [...pool].sort(() => Math.random() - 0.5);
  return {
    stats: {
      hours: VIBES_HOURS,
      nRatings: users.length,
      nUsers: users.length,
      medianScore: 50,
      avgScore: 52,
      sCount: users.filter((u) => u.tier === "S").length,
      fCount: users.filter((u) => u.tier === "F").length,
    },
    roasts: shuffled.slice(0, ROASTS_SHOWN),
    climbers: [],
  };
}

export type ProfileData = RatedUser & {
  /** Present for persisted ratings; omitted by deterministic mock fixtures. */
  ratingId?: string;
  rank: number;
  percentile: number;
  /** 365 for GraphQL-sourced heatmap, 90 for events fallback, undefined for mocks. */
  heatmapWindowDays: number;
};

export async function profileData(loginParam: string): Promise<ProfileData | null> {
  const key = loginParam.toLowerCase();

  if (!HAS_DB) {
    const u = MOCK_BY_LOGIN[key];
    if (!u) return null;
    const all = mockLeaderboardRows();
    const rank = all.findIndex((r) => r.login.toLowerCase() === key) + 1;
    const percentile = ((all.length - rank + 1) / all.length) * 100;
    return { ...u, rank, percentile, heatmapWindowDays: 365 };
  }

  // Real DB path: join user with their latest rating + compute rank.
  const rating = await getLatestRating(key);
  if (!rating) return null;

  const [userRow] = await db()
    .select()
    .from(schema.users)
    .where(eq(schema.users.login, key))
    .limit(1);
  if (!userRow) return null;

  // Rank against each user's *latest* rating, not every rating event —
  // otherwise users with multiple re-ratings get counted multiple times.
  // Tiebreaker on (score desc, created_at desc, login asc) must match the
  // leaderboard query so the displayed rank lines up with the visible row.
  // Date → ISO string + explicit cast: drizzle's raw `sql` template doesn't
  // serialize JS Date instances for the postgres-js text protocol, which
  // throws "must be string/Buffer/ArrayBuffer".
  const createdAtIso = rating.createdAt.toISOString();
  const rankRows = await db().execute<{ rank: number; total: number }>(
    sql`with latest as (
          select distinct on (login) login, score, created_at
          from ${schema.ratings}
          order by login, created_at desc
        )
        select
          (
            select count(*) from latest l
            where l.score > ${rating.score}
               or (l.score = ${rating.score} and l.created_at > ${createdAtIso}::timestamptz)
               or (l.score = ${rating.score} and l.created_at = ${createdAtIso}::timestamptz and l.login <= ${key})
          )::int as rank,
          (select count(*) from latest)::int as total`,
  );
  const { rank, total } = rankRows[0] ?? { rank: 1, total: 1 };
  const percentile = total ? ((total - rank + 1) / total) * 100 : 100;

  const tier = tierForScore(rating.score).tier;

  const profile: ProfileData = {
    ratingId: rating.id,
    login: userRow.displayLogin,
    name: userRow.name ?? userRow.displayLogin,
    avatar: userRow.avatarUrl ?? `https://github.com/${userRow.displayLogin}.png`,
    bio: userRow.bio ?? "",
    // Real GitHub join date, not the DB row's insert time.
    joined: (userRow.githubJoinedAt ?? userRow.createdAt).toISOString(),
    categoryScores: rating.categoryScores as ProfileData["categoryScores"],
    categoryReasoning: (rating.categoryReasoning ?? {}) as ProfileData["categoryReasoning"],
    languages: rating.languages,
    heatmap: rating.heatmap,
    repos: rating.repos,
    roasts: rating.roasts.map((r) => ({
      label: r.label,
      body: r.body,
      flavor: r.flavor as ProfileData["roasts"][number]["flavor"],
    })),
    timeline: rating.timeline,
    totalRepos: rating.totals.repos,
    totalCommits: rating.totals.commits,
    followers: rating.totals.followers,
    ratedAt: rating.createdAt.toISOString(),
    score: rating.score,
    tier,
    rank,
    percentile,
    heatmapWindowDays: rating.heatmapWindowDays ?? 365,
  };
  return profile;
}

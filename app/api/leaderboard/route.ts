import { NextRequest, NextResponse } from "next/server";
import { leaderboardPageData, recentRowsData } from "@/lib/data";
import { parseLeaderboardPage } from "@/lib/leaderboard";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const params = req.nextUrl.searchParams;
  const kind = params.get("kind") ?? "top";
  const page = parseLeaderboardPage(params.get("page"));
  if (!["top", "shame", "recent"].includes(kind) || page === null) {
    return NextResponse.json({ error: "Invalid leaderboard page." }, { status: 400 });
  }
  try {
    const result = kind === "recent"
      ? { rows: (await recentRowsData()).filter((row, i, all) => all.findIndex((r) => r.login.toLowerCase() === row.login.toLowerCase()) === i) }
      : await leaderboardPageData(kind as "top" | "shame", page);
    return NextResponse.json(result, {
      headers: { "Cache-Control": "public, max-age=0, s-maxage=15, stale-while-revalidate=30" },
    });
  } catch (err) {
    console.error("Leaderboard fetch failed", err);
    return NextResponse.json({ error: "Couldn’t load the leaderboard." }, { status: 500 });
  }
}

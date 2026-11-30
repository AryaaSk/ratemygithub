import { NextRequest, NextResponse } from "next/server";
import { leaderboardPageData, recentRowsData } from "@/lib/data";
import { normalizeLeaderboardLogin, parseLeaderboardPage } from "@/lib/leaderboard";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const params = req.nextUrl.searchParams;
  const kind = params.get("kind") ?? "top";
  const page = parseLeaderboardPage(params.get("page"));
  const search = params.get("login");
  const login = search === null ? undefined : normalizeLeaderboardLogin(search);
  if (login === null || (search !== null && kind !== "top")) {
    return NextResponse.json({ error: "Enter a valid GitHub username to find its rank." }, { status: 400 });
  }
  if (!["top", "shame", "recent"].includes(kind) || page === null) {
    return NextResponse.json({ error: "Invalid leaderboard page." }, { status: 400 });
  }
  try {
    const result = kind === "recent"
      ? { rows: (await recentRowsData()).filter((row, i, all) => all.findIndex((r) => r.login.toLowerCase() === row.login.toLowerCase()) === i) }
      : await leaderboardPageData(kind as "top" | "shame", page, login);
    if (login && (!("match" in result) || !result.match)) {
      return NextResponse.json({ error: `@${login} hasn’t been rated yet. Rate their profile above to add them to the leaderboard.` }, { status: 404 });
    }
    return NextResponse.json(result, {
      headers: { "Cache-Control": "public, max-age=0, s-maxage=15, stale-while-revalidate=30" },
    });
  } catch (err) {
    console.error("Leaderboard fetch failed", err);
    return NextResponse.json({ error: "Couldn’t load the leaderboard." }, { status: 500 });
  }
}

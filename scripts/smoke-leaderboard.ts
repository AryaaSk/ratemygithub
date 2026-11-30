import assert from "node:assert/strict";
import postgres from "postgres";
import { LEADERBOARD_PAGE_SIZE } from "../lib/leaderboard";
import { getLeaderboardPage, getTopRatings } from "../lib/db/queries";

// Fixtures belong only in the isolated local preview database.
assert.match(process.env.DATABASE_URL || "", /127\.0\.0\.1:55439\/ratemygithub_preview$/);
const pool = postgres(process.env.DATABASE_URL!, { max: 1 });
const prefix = `qapages-${Date.now().toString(36)}-`;
async function main() {
  try {
    for (let i = 0; i < LEADERBOARD_PAGE_SIZE * 2 + 5; i++) {
      const login = prefix + String(i).padStart(3, "0");
      await pool`insert into users (login, display_login) values (${login}, ${i % 2 ? login.toUpperCase() : login})`;
      // Tied latest scores test ordering across page boundaries. The older,
      // higher rating must neither win nor add another leaderboard entry.
      await pool`insert into ratings (login, score, tier, category_scores, languages, heatmap, repos, roasts, timeline, totals, rubric_version, created_at)
        values (${login}, 99, 'S', '{}', '[]', '[]', '[]', '[]', '[]', '{}', 2, '2026-01-01'),
               (${login}, ${50 + Math.floor(i / 10)}, 'D', '{}', '[]', '[]', '[]', '[]', '[]', '{}', 2, '2026-01-02')`;
    }
    const all = await getTopRatings(10_000);
    const first = await getLeaderboardPage("top");
    assert.equal(first.total, all.length);
    assert.equal(first.rows.length, LEADERBOARD_PAGE_SIZE);
    const combined: string[] = [];
    const pages = Math.ceil(all.length / LEADERBOARD_PAGE_SIZE);
    for (let page = 1; page <= pages; page++) {
      const result = await getLeaderboardPage("top", page);
      assert.equal(result.page, page);
      assert.deepEqual(result.rows.map(r => [r.login, r.score, r.tier]), all.slice((page - 1) * LEADERBOARD_PAGE_SIZE, page * LEADERBOARD_PAGE_SIZE).map(r => [r.login, r.score, r.tier]));
      combined.push(...result.rows.map(r => r.login));
    }
    assert.equal(new Set(combined).size, all.length);
    const last = await getLeaderboardPage("top", 9999999);
    assert.equal(last.page, pages);
    const shame = await getLeaderboardPage("shame");
    assert.equal(shame.total, all.length);
    assert.deepEqual(shame.rows.map(r => r.login), all.slice(-6).reverse().map(r => r.login));
    for (const page of ["0", "-1", "1.5", "hello", "10000000"]) {
      assert.equal((await fetch(`http://localhost:3000/api/leaderboard?page=${page}`)).status, 400);
    }
    const api = await fetch("http://localhost:3000/api/leaderboard?page=2&limit=10000");
    const body = await api.json();
    assert.equal(api.status, 200);
    assert.equal(body.rows.length, LEADERBOARD_PAGE_SIZE);
    assert.equal(body.page, 2);
    assert.match(api.headers.get("cache-control")!, /s-maxage=15/);
    for (const index of [0, LEADERBOARD_PAGE_SIZE - 1, LEADERBOARD_PAGE_SIZE, LEADERBOARD_PAGE_SIZE + 1, all.length - 1]) {
      const expected = all[index];
      const found = await getLeaderboardPage("top", 1, expected.login.toUpperCase());
      assert.deepEqual(found.match, { login: expected.login, rank: index + 1 });
      assert.equal(found.page, Math.floor(index / LEADERBOARD_PAGE_SIZE) + 1);
      assert.equal(found.rows[index % LEADERBOARD_PAGE_SIZE].login, expected.login);
      assert.deepEqual(found.rows.map(r => r.login), all.slice((found.page - 1) * LEADERBOARD_PAGE_SIZE, found.page * LEADERBOARD_PAGE_SIZE).map(r => r.login));
    }
    const query = encodeURIComponent("@" + all[LEADERBOARD_PAGE_SIZE].login.toUpperCase());
    const search = await fetch(`http://localhost:3000/api/leaderboard?login=${query}`);
    assert.equal(search.status, 200);
    assert.equal((await search.json()).match.rank, LEADERBOARD_PAGE_SIZE + 1);
    assert.equal((await fetch(`http://localhost:3000/api/leaderboard?login=${prefix}missing`)).status, 404);
    assert.equal((await fetch("http://localhost:3000/api/leaderboard?login=not%2Fa%2Fusername")).status, 400);
    assert.equal((await getLeaderboardPage("top", 1, prefix + "missing")).match, null);
    console.log("PASS: search finds exact ranks across page boundaries, preserves neighboring rows, normalizes @handles and case, and handles missing/invalid users.");
    console.log(`PASS: ${all.length} profiles across ${pages} pages; identical order/scores, tied scores, latest-rating deduplication, final-page clamping, shame ranks, invalid input and bounded API response.`);
    if (process.env.KEEP_LEADERBOARD_FIXTURES === "1") {
      console.log("Keeping local fixtures for browser QA. Prefix:", prefix);
      return;
    }
  } finally {
    if (process.env.KEEP_LEADERBOARD_FIXTURES !== "1") await pool`delete from users where login like ${prefix + "%"}`;
    await pool.end();
  }
}
main().then(() => process.exit(0)).catch(error => { console.error(error); process.exit(1); });

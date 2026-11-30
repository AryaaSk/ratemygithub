/** Requires pnpm dev:local. Uses and cleans up only its own local test records. */
import assert from "node:assert/strict";
import postgres from "postgres";
import { userInfo } from "node:os";
const base = "http://localhost:3000";
const sql = postgres(
  `postgresql://${encodeURIComponent(userInfo().username)}@127.0.0.1:55439/ratemygithub_preview`,
  { max: 1 },
);
async function post(path: string, data: unknown, expected = 200) {
  const res = await fetch(base + path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(data),
  });
  const body = await res.json();
  assert.equal(res.status, expected, JSON.stringify(body));
  return body;
}
async function main() {
  let leagueId = "";
  try {
    for (const path of [
      "/play",
      "/leagues",
      "/leagues/new",
      "/challenges/demo-rivalry",
      "/challenges/demo-rivalry?opponent=tpope",
      "/leagues/weekend-shippers",
      "/u/yukikurosawa",
      "/",
    ]) {
      const res = await fetch(base + path);
      assert.equal(res.status, 200, path);
      const html = await res.text();
      assert.match(html, /Local preview/);
    }
    console.log(
      "PASS: landing, invitations, results, league pages, profile, and home",
    );
    const challenge = await post("/api/challenges", {
      login: " YUKIKUROSAWA ",
    });
    assert.equal(challenge.path, "/challenges/demo-rivalry");
    await post("/api/challenges/demo-rivalry", { login: "yukikurosawa" }, 400);
    await post("/api/challenges/missing", { login: "tpope" }, 404);
    await post("/api/challenges", { login: "not-rated-local-qa" }, 409);
    await post("/api/challenges", { login: "bad--login" }, 400);
    await post(
      "/api/leagues",
      { name: "x", login: "tpope", kind: "friends" },
      400,
    );
    const [before] =
      await sql`select rating_id from challenge_entries where challenge_id='demo-rivalry' and login='tpope'`;
    await Promise.all(
      Array.from({ length: 4 }, () =>
        post("/api/challenges/demo-rivalry", { login: "TPOPE" }),
      ),
    );
    const after =
      await sql`select rating_id from challenge_entries where challenge_id='demo-rivalry' and login='tpope'`;
    assert.equal(after.length, 1);
    assert.equal(after[0].rating_id, before.rating_id);
    console.log(
      "PASS: reuse, validation, missing profile, self-challenge, concurrent duplicate acceptance",
    );
    const league = await post("/api/leagues", {
      name: "QA temporary league",
      description: "Integration smoke test",
      kind: "friends",
      login: "tpope",
    });
    leagueId = league.path.split("?")[0].split("/").pop();
    await Promise.all(
      Array.from({ length: 4 }, () =>
        post(`/api/leagues/${leagueId}`, { login: "sindresorhus" }),
      ),
    );
    const rows =
      await sql`select login from league_members where league_id=${leagueId}`;
    assert.equal(rows.length, 2);
    const html = await (await fetch(base + league.path)).text();
    assert.match(html, /QA temporary league/);
    assert.match(html, /sindresorhus/);
    await post("/api/leagues/missing", { login: "tpope" }, 404);
    const [original] =
      await sql`select rating_id from challenge_entries where challenge_id='demo-rivalry' and login='tpope'`;
    const [newRating] =
      await sql`insert into ratings(login,score,tier,category_scores,languages,heatmap,repos,roasts,timeline,totals,rubric_version) select login,99,'S',category_scores,languages,heatmap,repos,roasts,timeline,totals,rubric_version from ratings where id=${original.rating_id} returning id`;
    try {
      await post("/api/challenges/demo-rivalry", { login: "tpope" });
      const [entry] =
        await sql`select rating_id from challenge_entries where challenge_id='demo-rivalry' and login='tpope'`;
      assert.equal(entry.rating_id, original.rating_id);
      const leagueHtml = await (
        await fetch(base + `/leagues/${leagueId}`)
      ).text();
      assert.match(leagueHtml, /99\.0/);
    } finally {
      await sql`delete from ratings where id=${newRating.id}`;
    }
    console.log(
      "PASS: league creation, concurrent duplicate joins, latest league score, frozen challenge result",
    );
    const image = await fetch(
      base + "/api/challenges/demo-rivalry/og?opponent=tpope",
    );
    assert.equal(image.status, 200);
    assert.match(image.headers.get("content-type") || "", /image\/png/);
    assert.ok((await image.arrayBuffer()).byteLength > 1000);
    const bad = await fetch(base + "/api/challenges", {
      method: "POST",
      body: "{",
    });
    assert.equal(bad.status, 400);
    const cross = await fetch(base + "/api/challenges", {
      method: "POST",
      headers: {
        origin: "https://elsewhere.example",
        "content-type": "application/json",
      },
      body: JSON.stringify({ login: "tpope" }),
    });
    assert.equal(cross.status, 403);
    console.log("PASS: share image, malformed JSON, cross-origin rejection");
  } finally {
    if (leagueId) await sql`delete from leagues where id=${leagueId}`;
    await sql.end();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

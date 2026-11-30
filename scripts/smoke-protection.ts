/** Isolated local DB only. Exercises independent connections, not a serial singleton. */
import assert from "node:assert/strict";
import { userInfo } from "node:os";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import * as schema from "../lib/db/schema";
import {
  claimRatingJob,
  consumeBudget,
  budgetKey,
} from "../lib/protection/server";
import {
  RequestError,
  readLimitedJson,
  requestIp,
} from "../lib/protection/http";

const client = postgres(
  `postgresql://${encodeURIComponent(userInfo().username)}@127.0.0.1:55439/ratemygithub_preview`,
  { max: 16 },
);
const database = drizzle(client, { schema });
const prefix = `qa${Date.now()}`;
const ip = `qa-${prefix}`;
const budgetKeys = [
  budgetKey(prefix, ip),
  budgetKey("community:write", "192.0.2.199"),
  budgetKey("community:create-league", "192.0.2.199"),
];
const createdLeagues: string[] = [];
async function post(path: string, body: unknown) {
  const r = await fetch(`http://localhost:3000${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-forwarded-for": "192.0.2.199",
    },
    body: JSON.stringify(body),
  });
  return {
    status: r.status,
    retry: r.headers.get("retry-after"),
    body: await r.json(),
  };
}
async function main() {
  try {
    await client`delete from request_buckets where key in ${client(budgetKeys)}`;
    const attempts = await Promise.allSettled(
      Array.from({ length: 20 }, () =>
        consumeBudget(prefix, ip, 5, 3600, database),
      ),
    );
    assert.equal(attempts.filter((r) => r.status === "fulfilled").length, 5);
    for (const r of attempts)
      if (r.status === "rejected") {
        assert.ok(r.reason instanceof RequestError);
        assert.equal(r.reason.status, 429);
        assert.ok((r.reason.retryAfter ?? 0) > 0);
      }
    const [bucket] =
      await client`select used from request_buckets where key=${budgetKeys[0]}`;
    assert.equal(bucket.used, 5);
    await client`update request_buckets set expires_at=now()-interval '1 second' where key=${budgetKeys[0]}`;
    await consumeBudget(prefix, ip, 5, 3600, database);
    const [reset] =
      await client`select used from request_buckets where key=${budgetKeys[0]}`;
    assert.equal(reset.used, 1);
    console.log(
      "PASS: concurrent budgets never exceed limit; expiry resets; Retry-After supplied.",
    );

    await client`insert into users(login,display_login) values(${prefix},${prefix})`;
    const claims = await Promise.all(
      Array.from({ length: 16 }, () => claimRatingJob(prefix, ip, database)),
    );
    assert.equal(claims.filter((r) => r.status === "acquired").length, 1);
    assert.equal(claims.filter((r) => r.status === "in_progress").length, 15);
    await client`update jobs set status='failed',finished_at=now() where login=${prefix}`;
    assert.equal(
      (await claimRatingJob(prefix, ip, database)).status,
      "acquired",
    );
    await client`update jobs set created_at=now()-interval '11 minutes' where login=${prefix} and status='running'`;
    assert.equal(
      (await claimRatingJob(prefix, ip, database)).status,
      "acquired",
    );
    const [active] =
      await client`select count(*)::int as n from jobs where login=${prefix} and status='running'`;
    assert.equal(active.n, 1);
    await client`insert into ratings(login,score,tier,category_scores,languages,heatmap,repos,roasts,timeline,totals,rubric_version) select ${prefix},score,tier,category_scores,languages,heatmap,repos,roasts,timeline,totals,rubric_version from ratings where login='tpope' order by created_at desc limit 1`;
    assert.equal(
      (await claimRatingJob(prefix, ip, database)).status,
      "cooldown",
    );
    console.log(
      "PASS: 16 concurrent rating requests admit one; failures retry; abandoned work expires; completed scores enforce cooldown.",
    );

    const limitedIp = ip + "-cap";
    await client`insert into jobs(login,client_ip,status) select ${prefix}||'-old-'||i,${limitedIp},'done' from generate_series(1,11) i`;
    const cap = await Promise.all(
      ["a", "b"].map((s) => claimRatingJob(prefix + s, limitedIp, database)),
    );
    assert.deepEqual(cap.map((r) => r.status).sort(), ["acquired", "ip_limit"]);
    console.log(
      "PASS: concurrent profiles cannot bypass the 12-job rolling hourly IP cap.",
    );

    const missing = await post("/api/leagues/not-a-real-league", {
      login: prefix + "unrated",
    });
    assert.equal(missing.status, 404);
    for (let i = 0; i < 5; i++) {
      const r = await post("/api/leagues", {
        name: "QA temporary protection " + i,
        kind: "friends",
        login: "tpope",
      });
      assert.equal(r.status, 200, JSON.stringify(r));
      createdLeagues.push(r.body.path.split("?")[0].split("/").pop());
    }
    const limited = await post("/api/leagues", {
      name: "QA temporary protection 6",
      kind: "friends",
      login: "tpope",
    });
    assert.equal(limited.status, 429);
    assert.ok(Number(limited.retry) > 0);
    await client`insert into request_buckets(key,used,expires_at) values(${budgetKeys[1]},60,now()+interval '1 hour') on conflict(key) do update set used=60,expires_at=excluded.expires_at`;
    const join = await post("/api/challenges/demo-rivalry", { login: "tpope" });
    assert.equal(join.status, 429);
    console.log(
      "PASS: HTTP routes enforce league-creation and shared write limits; missing leagues do not prompt for paid ratings.",
    );

    await assert.rejects(
      readLimitedJson(
        new Request("http://localhost", {
          method: "POST",
          body: '"' + "a".repeat(5000) + '"',
        }),
      ),
      (e: unknown) => e instanceof RequestError && e.status === 413,
    );
    await assert.rejects(
      readLimitedJson(
        new Request("http://localhost", { method: "POST", body: "{" }),
      ),
      (e: unknown) => e instanceof RequestError && e.status === 400,
    );
    assert.equal(
      requestIp(
        new Request("http://localhost", {
          headers: {
            "x-vercel-forwarded-for": "203.0.113.1",
            "x-forwarded-for": "1.2.3.4",
          },
        }),
      ),
      "203.0.113.1",
    );
    assert.equal(
      requestIp(
        new Request("http://localhost", {
          headers: { "x-forwarded-for": "not-an-ip" },
        }),
      ),
      "unknown",
    );
    assert.equal(
      requestIp(
        new Request("http://localhost", {
          headers: { "x-forwarded-for": "2001:0db8:0:0:0:0:0:1" },
        }),
      ),
      "2001:db8::1",
    );
    console.log(
      "PASS: bounded bodies, malformed JSON, trusted header preference, canonical IPv6, missing-IP fallback.",
    );
  } finally {
    if (createdLeagues.length)
      await client`delete from leagues where id in ${client(createdLeagues)}`;
    await client`delete from request_buckets where key in ${client(budgetKeys)}`;
    await client`delete from jobs where left(login,length(${prefix}))=${prefix}`;
    await client`delete from users where login=${prefix}`;
    await client.end();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

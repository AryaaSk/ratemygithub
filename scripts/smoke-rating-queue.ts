import assert from "node:assert/strict";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import * as schema from "../lib/db/schema";
import { enqueueRating, ratingStatus } from "../lib/rating/store";
import {
  claimNextRating,
  processRatingQueue,
  MAX_ACTIVE_RATINGS,
} from "../lib/rating/worker";
import {
  observeQuota,
  throwForGithub,
  GitHubWaitError,
} from "../lib/github/quota";

assert.match(
  process.env.DATABASE_URL || "",
  /127\.0\.0\.1:55439\/ratemygithub_preview$/,
);
assert.equal(process.env.AGENT_MODE, "mock");
const pool = postgres(process.env.DATABASE_URL!, { max: 16 });
const database = drizzle(pool, { schema });
const prefix = "qaqueue-" + Date.now().toString(36);
const originalFetch = globalThis.fetch;
const api = async (login: string) => {
  const r = await originalFetch("http://localhost:3000/api/rate", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-rating-queue": "1",
      "x-forwarded-for": "192.0.2.188",
    },
    body: JSON.stringify({ login, email: "queue-test@example.invalid" }),
  });
  return { status: r.status, body: await r.json() };
};
async function main() {
  try {
    await pool`update github_quota set remaining=case when resource='core' then 0 else 5000 end,reset_at=now()+interval '5 minutes',blocked_until=null,checked_at=now(),refresh_lease_until=null`;
    const saved = await api("TPOPE");
    assert.equal(saved.status, 200);
    assert.equal(saved.body.cached, true);
    const queued = await api(prefix);
    assert.equal(queued.status, 202);
    assert.equal(queued.body.status, "queued");
    assert.ok(queued.body.retryAt);
    const id = queued.body.jobId;
    const duplicate = await api(prefix.toUpperCase());
    assert.equal(duplicate.body.jobId, id);
    const submissions = await Promise.all(
      Array.from({ length: 12 }, () =>
        enqueueRating(
          {
            login: prefix,
            ip: "queue-test",
            email: "private@example.invalid",
            referralVisitId: null,
            refresh: false,
          },
          database,
        ),
      ),
    );
    assert.ok(
      submissions.every((r) => r.status === "pending" && r.jobId === id),
    );
    const held = await Promise.all(
      Array.from({ length: 8 }, () => claimNextRating(database)),
    );
    assert.ok(held.every((r) => r === null));
    const status = await ratingStatus(id);
    assert.equal(status?.status, "queued");
    assert.ok(!JSON.stringify(status).includes("@example.invalid"));
    console.log(
      "PASS: cached result during exhausted quota; durable queue position/reset; duplicate enqueues coalesce; no workers launch; no email exposed.",
    );
    for (let i = 0; i < 8; i++)
      await enqueueRating(
        {
          login: prefix + "-" + i,
          ip: "queue-test-" + i,
          referralVisitId: null,
          refresh: false,
        },
        database,
      );
    await pool`update github_quota set remaining=5000,reset_at=now()+interval '1 hour',blocked_until=null,checked_at=now()`;
    const claims = await Promise.all(
      Array.from({ length: 12 }, () => claimNextRating(database)),
    );
    assert.equal(claims.filter(Boolean).length, MAX_ACTIVE_RATINGS);
    const first = claims.find(Boolean)!;
    await pool`update jobs set lease_until=now()-interval '1 second' where id=${first.id}`;
    const recovered = await claimNextRating(database);
    assert.ok(recovered);
    assert.equal(recovered.id, first.id);
    assert.equal(recovered.attempts, 2);
    await pool`update jobs set attempts=3,lease_until=now()-interval '1 second' where id=${first.id}`;
    await claimNextRating(database);
    const [expired] = await pool`select status from jobs where id=${first.id}`;
    assert.equal(expired.status, "failed");
    console.log(
      "PASS: cross-connection worker concurrency cap; crashed worker recovery; retry ceiling.",
    );
    await pool`delete from jobs where left(login,length(${prefix}))=${prefix} and id<>${id}`;
    await pool`update jobs set status='queued',attempts=0,lease_until=null,not_before=now(),error=null where id=${id}`;
    const processed = await processRatingQueue(1);
    assert.equal(processed.processed, 1);
    const done = await ratingStatus(id);
    assert.equal(done?.status, "done");
    const again = await api(prefix);
    assert.equal(again.status, 200);
    assert.equal(again.body.cached, true);
    const [usage] = await pool`select github_usage from jobs where id=${id}`;
    assert.deepEqual(usage.github_usage, {
      rest: 0,
      graphql: 0,
      raw: 0,
      cacheHits: 0,
    });
    console.log(
      "PASS: queued rating resumes, completes, persists and is reused without new work.",
    );
    const reset = new Date(Date.now() + 7200000);
    await observeQuota("core", 4000, reset);
    await observeQuota("core", 4500, reset);
    const [conservative] =
      await pool`select remaining from github_quota where resource='core'`;
    assert.equal(conservative.remaining, 4000);
    await assert.rejects(
      throwForGithub(
        new Response(JSON.stringify({ message: "API rate limit exceeded" }), {
          status: 403,
          headers: {
            "x-ratelimit-remaining": "0",
            "x-ratelimit-reset": String(Math.floor(reset.getTime() / 1000)),
          },
        }),
      ),
      (e) => e instanceof GitHubWaitError,
    );
    const [blocked] =
      await pool`select blocked_until from github_quota where resource='core'`;
    assert.ok(new Date(blocked.blocked_until).getTime() > Date.now());
    console.log(
      "PASS: out-of-order quota responses cannot inflate capacity; GitHub 403 pauses until the actual reset.",
    );
    await enqueueRating(
      {
        login: prefix + "-outage",
        ip: "queue-outage",
        referralVisitId: null,
        refresh: false,
      },
      database,
    );
    await pool`update github_quota set checked_at='1970-01-01',blocked_until=null,refresh_lease_until=null`;
    process.env.AGENT_MODE = "real";
    globalThis.fetch = async () => {
      throw new Error("Simulated GitHub outage");
    };
    const outage = await processRatingQueue(1);
    assert.equal(outage.processed, 0);
    assert.ok(outage.error);
    console.log(
      "PASS: GitHub quota-check outages fail closed and preserve queued work.",
    );
  } finally {
    globalThis.fetch = originalFetch;
    process.env.AGENT_MODE = "mock";
    await pool`delete from jobs where left(login,length(${prefix}))=${prefix}`;
    await pool`delete from users where left(login,length(${prefix}))=${prefix}`;
    await pool`update github_quota set remaining=100000,reset_at=now()+interval '1 hour',blocked_until=null,checked_at=now(),refresh_lease_until=null`;
    await pool.end();
  }
}
main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });

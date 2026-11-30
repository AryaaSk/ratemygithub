import assert from "node:assert/strict";
import { drizzle } from "drizzle-orm/postgres-js";
import { sql } from "drizzle-orm";
import { createResilientClient } from "../lib/db/resilient-client";
import * as schema from "../lib/db/schema";

const url = process.env.DATABASE_URL!;
assert.match(url || "", /127\.0\.0\.1:55439\/ratemygithub_preview$/);
const login = `qarecovery-${Date.now().toString(36)}`;
async function main() {
  const normal = createResilientClient(url, () => assert.fail("Healthy pool timed out"), 2000);
  const database = drizzle(normal, { schema });
  try {
    const slow = database.execute(sql`select pg_sleep(0.6)`);
    const slowStarted = Promise.resolve(slow);
    await new Promise(resolve => setTimeout(resolve, 50));
    const started = Date.now();
    assert.equal((await database.execute<{ ok: number }>(sql`select 1 as ok`))[0].ok, 1);
    assert.ok(Date.now() - started < 400, "A busy connection must not block unrelated reads");
    await slowStarted;
    await database.transaction(async tx => {
      await tx.insert(schema.users).values({ login, displayLogin: login });
    });
    assert.equal((await database.select().from(schema.users).where(sql`login=${login}`))[0].login, login);
    await assert.rejects(database.transaction(async tx => {
      await tx.execute(sql`update users set display_login='must-roll-back' where login=${login}`);
      throw new Error("rollback test");
    }), /rollback test/);
    assert.equal((await database.select().from(schema.users).where(sql`login=${login}`))[0].displayLogin, login);
    let invalidations = 0;
    const stuck = createResilientClient(url, () => { invalidations++; }, 300);
    const stalledDatabase = drizzle(stuck, { schema });
    const beforeTimeout = Date.now();
    await assert.rejects(stalledDatabase.transaction(async tx => {
      await tx.execute(sql`update users set display_login='timed-out-write' where login=${login}`);
      await tx.execute(sql`select pg_sleep(5)`);
    }));
    assert.equal(invalidations, 1);
    assert.ok(Date.now() - beforeTimeout < 1500);
    const recovery = createResilientClient(url, () => assert.fail("Recovery timed out"), 2000);
    try {
      const fresh = drizzle(recovery, { schema });
      assert.equal((await fresh.select().from(schema.users).where(sql`login=${login}`))[0].displayLogin, login);
      assert.equal((await fresh.execute<{ ok: number }>(sql`select 1 as ok`))[0].ok, 1);
    } finally { await recovery.end(); }
    console.log("PASS: concurrent reads stay responsive; ORM mapping, commits and rollback preserved; stalled transaction aborted within deadline; pool invalidated once; fresh connection recovers with no partial write.");
  } finally {
    await database.delete(schema.users).where(sql`login=${login}`);
    await normal.end();
  }
}
main().then(() => process.exit(0)).catch(error => { console.error(error); process.exit(1); });

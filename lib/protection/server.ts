import "server-only";
import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import { db } from "@/lib/db/client";
import { RequestError } from "./http";

type Database = ReturnType<typeof db>;
export const RATING_JOB_LEASE_MINUTES = 10; // Vercel function ceiling is 5 minutes.
export const RATING_IP_HOURLY_LIMIT = 12;

export function budgetKey(scope: string, client: string) {
  return createHash("sha256").update(`${scope}\0${client}`).digest("hex");
}

/** Atomic upsert: counters cannot overrun their limit under concurrent requests. */
export async function consumeBudget(
  scope: string,
  client: string,
  limit: number,
  seconds: number,
  database: Database = db(),
) {
  const key = budgetKey(scope, client);
  const result = await database.execute<{ expires: string }>(sql`
    insert into public.request_buckets(key,used,expires_at)
    values(${key},1,now()+${seconds}*interval '1 second')
    on conflict(key) do update set
      used=case when request_buckets.expires_at <= now() then 1 else request_buckets.used+1 end,
      expires_at=case when request_buckets.expires_at <= now() then excluded.expires_at else request_buckets.expires_at end
    where request_buckets.expires_at <= now() or request_buckets.used < ${limit}
    returning expires_at::text as expires`);
  if (!result.length) {
    const [row] = await database.execute<{ retry: number }>(
      sql`select greatest(1,ceil(extract(epoch from (expires_at-now()))))::int as retry from public.request_buckets where key=${key}`,
    );
    throw new RequestError(
      "Too many requests. Please try again later.",
      429,
      "rate_limited",
      row?.retry ?? seconds,
    );
  }
  // Bounded cleanup: a batch, on a small fraction of admitted requests.
  if (Math.random() < 0.01) {
    await database.execute(sql`delete from public.request_buckets where key in
      (select key from public.request_buckets where expires_at < now()-interval '1 day' limit 200)`);
  }
}

export type RatingClaim =
  | { status: "acquired"; jobId: string }
  | { status: "cooldown" }
  | { status: "in_progress" }
  | { status: "ip_limit" };

/** Admission and job creation are a single short DB transaction, not a long-lived connection lock. */
export async function claimRatingJob(
  login: string,
  ip: string,
  database: Database = db(),
): Promise<RatingClaim> {
  const key = login.toLowerCase();
  return database.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${"rmg:rating:login:" + key},0))`,
    );
    const [recent] = await tx.execute(
      sql`select id from public.ratings where login=${key} and created_at >= now()-interval '24 hours' limit 1`,
    );
    if (recent) return { status: "cooldown" };
    const [active] = await tx.execute(
      sql`select id from public.jobs where login=${key} and status in ('queued','running') and created_at >= now()-${RATING_JOB_LEASE_MINUTES}*interval '1 minute' limit 1`,
    );
    if (active) return { status: "in_progress" };
    // Always acquire login before IP to keep lock ordering consistent.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${"rmg:rating:ip:" + ip},0))`,
    );
    const [count] = await tx.execute<{ n: number }>(
      sql`select count(*)::int as n from public.jobs where client_ip=${ip} and created_at >= now()-interval '1 hour'`,
    );
    if (count.n >= RATING_IP_HOURLY_LIMIT) return { status: "ip_limit" };
    await tx.execute(sql`update public.jobs set status='failed',finished_at=now(),error='Scoring worker expired; retry admitted.'
      where login=${key} and status in ('queued','running') and created_at < now()-${RATING_JOB_LEASE_MINUTES}*interval '1 minute'`);
    const [job] = await tx.execute<{ id: string }>(
      sql`insert into public.jobs(login,client_ip,status,started_at) values(${key},${ip},'running',now()) returning id`,
    );
    return { status: "acquired", jobId: job.id };
  });
}

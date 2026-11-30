import "server-only";
import { sql } from "drizzle-orm";
import { db, schema } from "@/lib/db/client";
import { isTransientDatabaseError } from "@/lib/db/resilient-client";
import { runAgent } from "@/lib/agent/run";
import { upsertUser } from "@/lib/db/queries";
import { fetchProfile } from "@/lib/github/profile";
import {
  refreshGithubQuota,
  GitHubWaitError,
  GitHubProfileError,
  GitHubTransientError,
  withGithubUsage,
  type GithubUsage,
} from "@/lib/github/quota";
import { savedRating } from "./store";

export const MAX_ACTIVE_RATINGS = 6;
export const REST_RESERVATION = 14; // Up to 12 trees + events, plus headroom separately.
export const GRAPHQL_RESERVATION = 50;
export async function claimNextRating(database: ReturnType<typeof db> = db()) {
  return database.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended('rmg:queue:dispatch',0))`,
    );
    await tx.execute(
      sql`update jobs set status='failed',finished_at=now(),lease_until=null,error='PUBLIC:This queued request expired. Please enter your username again.' where queue_managed and status in ('queued','running') and created_at<now()-interval '24 hours'`,
    );
    await tx.execute(
      sql`update jobs set status=case when attempts>=3 then 'failed'::job_status else 'queued'::job_status end,not_before=now(),lease_until=null,error='Scoring worker expired.' where queue_managed and status='running' and lease_until<now()`,
    );
    const [active] = await tx.execute<{ n: number }>(
      sql`select count(*)::int as n from jobs where status='running' and ((queue_managed and lease_until>now()) or (not queue_managed and created_at>now()-interval '10 minutes'))`,
    );
    if (active.n >= MAX_ACTIVE_RATINGS) return null;
    const quota = await tx.execute<{
      resource: string;
      remaining: number;
      reset_at: Date;
      blocked_until: Date | null;
      checked_at: Date;
    }>(sql`select * from github_quota where resource in ('core','graphql')`);
    if (quota.length !== 2) return null;
    for (const q of quota) {
      const reserve =
        q.resource === "core" ? REST_RESERVATION : GRAPHQL_RESERVATION;
      const margin = q.resource === "core" ? 20 : 25;
      if (
        new Date(q.reset_at).getTime() <= Date.now() ||
        (q.blocked_until && new Date(q.blocked_until).getTime() > Date.now()) ||
        Date.now() - new Date(q.checked_at).getTime() > 120000 ||
        q.remaining - active.n * reserve < reserve + margin
      )
        return null;
    }
    const [job] = await tx.execute<{
      id: string;
      login: string;
      attempts: number;
    }>(
      sql`select j.id,j.login,j.attempts from jobs j join rating_queue q on q.job_id=j.id where j.queue_managed and j.status='queued' and j.not_before<=now() order by j.created_at,j.id limit 1 for update of j skip locked`,
    );
    if (!job) return null;
    await tx.execute(
      sql`update jobs set status='running',started_at=now(),lease_until=now()+interval '6 minutes',attempts=attempts+1,error=null where id=${job.id}`,
    );
    return { ...job, attempts: job.attempts + 1 };
  });
}
async function runJob(job: { id: string; login: string; attempts: number }) {
  let displayLogin = job.login;
  const usage: GithubUsage = { rest: 0, graphql: 0, raw: 0, cacheHits: 0 };
  try {
    await withGithubUsage(usage, async () => {
      const [payload] = await db().execute<{
        email: string | null;
        referral_visit_id: string | null;
        force_refresh: boolean;
      }>(sql`select * from rating_queue where job_id=${job.id}`);
      const cached = await savedRating(job.login);
      if (
        cached &&
        (!payload?.force_refresh ||
          Date.now() - Date.parse(cached.ratedAt) < 86400000)
      ) {
        displayLogin = cached.login;
        await db().execute(
          sql`update jobs set status='done',finished_at=now(),lease_until=null,rating_id=${cached.ratingId},github_usage=${JSON.stringify(usage)}::jsonb where id=${job.id} and status='running' and attempts=${job.attempts} and lease_until>now()`,
        );
        return;
      }
      const profile =
        process.env.AGENT_MODE === "mock"
          ? undefined
          : await fetchProfile(job.login);
      const user = profile?.user;
      displayLogin = user?.login || job.login;
      await upsertUser({
        login: job.login,
        displayLogin: user?.login || job.login,
        avatarUrl: user?.avatar_url || null,
        name: user?.name || null,
        bio: user?.bio || null,
        email: payload?.email || null,
        githubJoinedAt: user?.created_at || null,
      });
      const { rating, heatmapWindowDays } = await runAgent(job.login, profile);
      await db().transaction(async (tx) => {
        const [owned] = await tx.execute(
          sql`select id from jobs where id=${job.id} and status='running' and attempts=${job.attempts} and lease_until>now() for update`,
        );
        if (!owned) throw new Error("Scoring lease expired before saving.");
        const [r] = await tx
          .insert(schema.ratings)
          .values({
            login: job.login,
            score: rating.overallScore,
            tier: rating.tier,
            categoryScores: rating.categoryScores,
            categoryReasoning: rating.categoryReasoning,
            languages: rating.languages,
            heatmap: rating.heatmap,
            repos: rating.repos,
            roasts: rating.roasts,
            timeline: rating.timeline,
            totals: rating.totals,
            heatmapWindowDays,
            referralVisitId: payload?.referral_visit_id || null,
            rubricVersion: rating.rubricVersion,
          })
          .returning({ id: schema.ratings.id });
        await tx.execute(
          sql`update jobs set status='done',finished_at=now(),lease_until=null,rating_id=${r.id},github_usage=${JSON.stringify(usage)}::jsonb where id=${job.id}`,
        );
      });
    });
    console.log(`[queue] ${job.login} done ${JSON.stringify(usage)}`);
    return displayLogin;
  } catch (error) {
    if (error instanceof GitHubWaitError) {
      await db().execute(
        sql`update jobs set status='queued',not_before=${error.retryAt.toISOString()},lease_until=null,attempts=greatest(0,attempts-1),error=null,github_usage=${JSON.stringify(usage)}::jsonb where id=${job.id} and status='running' and attempts=${job.attempts}`,
      );
      console.log(
        `[queue] ${job.login} waiting for ${error.resource} until ${error.retryAt.toISOString()}`,
      );
    } else if (
      (isTransientDatabaseError(error) || error instanceof GitHubTransientError ||
        (error instanceof Error &&
          ["TimeoutError", "AbortError", "TypeError"].includes(error.name))) &&
      job.attempts < 3
    ) {
      await db().execute(
        sql`update jobs set status='queued',not_before=now()+interval '30 seconds',lease_until=null,error=null,github_usage=${JSON.stringify(usage)}::jsonb where id=${job.id} and status='running' and attempts=${job.attempts}`,
      );
      console.warn(`[queue] ${job.login} will retry a temporary upstream failure`);
    } else {
      const message =
        error instanceof Error ? error.message : "Unknown scoring error";
      await db().execute(
        sql`update jobs set status='failed',finished_at=now(),lease_until=null,error=${error instanceof GitHubProfileError ? "PUBLIC:" + message : message.slice(0, 1000)},github_usage=${JSON.stringify(usage)}::jsonb where id=${job.id} and status='running' and attempts=${job.attempts}`,
      );
      console.error(`[queue] ${job.login} failed: ${message}`);
    }
  }
}
export async function processRatingQueue(limit = 1) {
  try {
    const [pending] = await db().execute(
      sql`select id from jobs where queue_managed and (status='queued' or (status='running' and lease_until<now())) limit 1`,
    );
    if (!pending) return { processed: 0, logins: [] as string[] };
    await refreshGithubQuota();
    const jobs = [];
    for (let i = 0; i < Math.min(limit, MAX_ACTIVE_RATINGS); i++) {
      const job = await claimNextRating();
      if (!job) break;
      jobs.push(job);
    }
    const completed = await Promise.all(jobs.map(runJob));
    await db().execute(
      sql`delete from github_cache where key in(select key from github_cache where expires_at<now()-interval '1 day' limit 200)`,
    );
    return {
      processed: jobs.length,
      logins: completed.filter((x): x is string => !!x),
    };
  } catch (error) {
    console.error("[queue] dispatch failed", error);
    return { processed: 0, error: "Temporarily unavailable" };
  }
}

import "server-only";
import { sql } from "drizzle-orm";
import { db } from "@/lib/db/client";
import { RequestError } from "@/lib/protection/http";

type Executor = Pick<ReturnType<typeof db>, "execute">;
export type DoneRating = {
  status: "done";
  login: string;
  ratingId: string;
  score: number;
  tier: string;
  cached: boolean;
};
export async function savedRating(
  login: string,
  executor: Executor = db(),
): Promise<(DoneRating & { ratedAt: string }) | null> {
  const [r] = await executor.execute<{
    login: string;
    ratingId: string;
    score: number;
    tier: string;
    ratedAt: string;
  }>(
    sql`select u.display_login as login,r.id as "ratingId",r.score,r.tier,r.created_at::text as "ratedAt" from ratings r join users u on u.login=r.login where r.login=${login.toLowerCase()} order by r.created_at desc,r.id desc limit 1`,
  );
  return r ? { ...r, status: "done", cached: true } : null;
}
export async function enqueueRating(
  input: {
    login: string;
    ip: string;
    email?: string;
    referralVisitId: string | null;
    refresh: boolean;
  },
  database: ReturnType<typeof db> = db(),
) {
  return database.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${"rmg:rating:login:" + input.login},0))`,
    );
    const saved = await savedRating(input.login, tx);
    if (
      saved &&
      (!input.refresh || Date.now() - Date.parse(saved.ratedAt) < 86400000)
    )
      return saved;
    const [active] = await tx.execute<{ id: string }>(
      sql`select id from jobs where login=${input.login} and status in ('queued','running') and ((queue_managed and created_at>now()-interval '24 hours') or (not queue_managed and created_at>now()-interval '10 minutes')) order by created_at limit 1`,
    );
    if (active) return { status: "pending" as const, jobId: active.id };
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${"rmg:rating:ip:" + input.ip},0))`,
    );
    const [count] = await tx.execute<{ n: number }>(
      sql`select count(*)::int as n from jobs where client_ip=${input.ip} and created_at>=now()-interval '1 hour'`,
    );
    if (count.n >= 12)
      throw new RequestError(
        "Too many new ratings from this connection. Please try again in an hour.",
        429,
        "ip_rate_limited",
        3600,
      );
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended('rmg:queue:enqueue',0))`,
    );
    const [size] = await tx.execute<{ n: number }>(
      sql`select count(*)::int as n from jobs where queue_managed and status='queued' and created_at>now()-interval '24 hours'`,
    );
    if (size.n >= 500)
      throw new RequestError(
        "The rating queue is full. Please try again shortly.",
        503,
        "queue_full",
        60,
      );
    const [job] = await tx.execute<{ id: string }>(
      sql`insert into jobs(login,client_ip,status,queue_managed) values(${input.login},${input.ip},'queued',true) returning id`,
    );
    await tx.execute(
      sql`insert into rating_queue(job_id,email,referral_visit_id,force_refresh) values(${job.id},${input.email || null},${input.referralVisitId},${input.refresh})`,
    );
    return { status: "pending" as const, jobId: job.id };
  });
}
export type JobStatus =
  | {
      status: "queued" | "running" | "failed";
      jobId: string;
      login: string;
      position?: number;
      retryAt?: string;
      message: string;
    }
  | DoneRating;
export async function ratingStatus(id: string): Promise<JobStatus | null> {
  const [j] = await db().execute<{
    id: string;
    login: string;
    status: string;
    error: string | null;
    rating_id: string | null;
    not_before: string;
    created_at: string;
  }>(
    sql`select id,login,status,error,rating_id,not_before::text,created_at::text from jobs where id=${id}`,
  );
  if (!j) return null;
  if (j.status === "done" && j.rating_id) {
    const [r] = await db().execute<{
      login: string;
      ratingId: string;
      score: number;
      tier: string;
    }>(
      sql`select u.display_login as login,r.id as "ratingId",r.score,r.tier from ratings r join users u on u.login=r.login where r.id=${j.rating_id}`,
    );
    if (r) return { ...r, status: "done", cached: false };
  }
  if (j.status === "failed")
    return {
      status: "failed",
      jobId: id,
      login: j.login,
      message: publicJobError(j.error),
    };
  if (j.status === "running")
    return {
      status: "running",
      jobId: id,
      login: j.login,
      message: "Reading and scoring your public code…",
    };
  const [position] = await db().execute<{ n: number }>(
    sql`select count(*)::int as n from jobs where queue_managed and status='queued' and created_at<=${j.created_at}::timestamptz`,
  );
  const quota = await db().execute<{
    resource: string;
    remaining: number;
    reset_at: string;
    blocked_until: string | null;
  }>(
    sql`select resource,remaining,reset_at::text,blocked_until::text from github_quota`,
  );
  const times = [Date.parse(j.not_before)];
  for (const q of quota) {
    if (q.blocked_until) times.push(Date.parse(q.blocked_until));
    if (q.remaining < (q.resource === "core" ? 34 : 75))
      times.push(Date.parse(q.reset_at) + 2000);
  }
  const retry = Math.max(...times);
  const waiting = retry > Date.now();
  return {
    status: "queued",
    jobId: id,
    login: j.login,
    position: Math.max(1, position.n),
    ...(waiting ? { retryAt: new Date(retry).toISOString() } : {}),
    message: waiting
      ? "Waiting for GitHub capacity. We’ll start automatically when it’s available."
      : "Your rating is in line and will start automatically.",
  };
}
function publicJobError(error: string | null) {
  if (error?.startsWith("PUBLIC:")) return error.slice(7);
  if (error?.includes("no non-fork repos"))
    return "This profile has no original public repositories to rate.";
  if (error?.includes("expired"))
    return "This request expired. Please submit your username again.";
  return "We couldn’t finish this rating. Please try again shortly.";
}

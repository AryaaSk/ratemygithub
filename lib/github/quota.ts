import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import { sql } from "drizzle-orm";
import { db } from "@/lib/db/client";
import { githubJson, githubRetry, GitHubTransientError } from "./transport";
export { GitHubTransientError } from "./transport";

export class GitHubWaitError extends Error {
  constructor(
    public retryAt: Date,
    public resource: string,
  ) {
    super(
      "GitHub capacity is temporarily unavailable. Your rating will retry automatically.",
    );
  }
}
export class GitHubProfileError extends Error {}
export function githubHeaders() {
  return {
    "User-Agent": "ratemygithub",
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    ...(process.env.GITHUB_TOKEN
      ? { Authorization: `Bearer ${process.env.GITHUB_TOKEN}` }
      : {}),
  };
}
export async function observeQuota(
  resource: string,
  remaining: number,
  reset: Date,
) {
  if (!Number.isFinite(remaining) || !Number.isFinite(reset.getTime())) return;
  await db()
    .execute(sql`insert into github_quota(resource,remaining,reset_at,checked_at) values(${resource},${remaining},${reset.toISOString()},now())
 on conflict(resource) do update set
 remaining=case when excluded.reset_at>github_quota.reset_at then excluded.remaining when excluded.reset_at=github_quota.reset_at then least(github_quota.remaining,excluded.remaining) else github_quota.remaining end,
 reset_at=greatest(github_quota.reset_at,excluded.reset_at),checked_at=now()`);
}
export async function observeHeaders(response: Response, resource = "core") {
  const left = response.headers.get("x-ratelimit-remaining");
  const reset = response.headers.get("x-ratelimit-reset");
  if (left !== null && reset !== null)
    await observeQuota(resource, Number(left), new Date(Number(reset) * 1000));
}
export async function pauseGithub(resource: string, retryAt: Date) {
  await db().execute(
    sql`update github_quota set blocked_until=greatest(coalesce(blocked_until,now()),${retryAt.toISOString()}) where resource=${resource}`,
  );
}
export async function throwForGithub(response: Response, resource = "core") {
  await observeHeaders(response, resource);
  if (response.ok) return;
  const text = (await response.text()).slice(0, 1500);
  if (
    response.status === 429 ||
    (response.status === 403 &&
      (response.headers.get("x-ratelimit-remaining") === "0" ||
        /rate limit|secondary|abuse/i.test(text)))
  ) {
    const seconds = Number(response.headers.get("retry-after"));
    const reset = Number(response.headers.get("x-ratelimit-reset"));
    const retry = new Date(
      response.headers.get("x-ratelimit-remaining") === "0" && reset
        ? Math.max(Date.now() + 60000, reset * 1000 + 2000)
        : Date.now() + Math.max(60, seconds || 60) * 1000,
    );
    await pauseGithub(resource, retry);
    throw new GitHubWaitError(retry, resource);
  }
  if (response.status >= 500)
    throw new GitHubTransientError(
      `GitHub temporarily unavailable (${response.status}).`,
    );
  if (response.status === 404)
    throw new GitHubProfileError("GitHub profile or repository not found.");
  if (response.status === 401)
    throw new Error("GitHub authentication failed on the server.");
  throw new Error(`GitHub request failed (${response.status}).`);
}

/** One shared refresh lease prevents every waiting visitor polling GitHub. */
export async function refreshGithubQuota() {
  if (process.env.AGENT_MODE === "mock") {
    await db().execute(
      sql`update github_quota set remaining=case when checked_at<'2000-01-01' or reset_at<=now() then 100000 else remaining end,reset_at=case when checked_at<'2000-01-01' or reset_at<=now() then now()+interval '1 hour' else reset_at end,checked_at=now()`,
    );
    return;
  }
  const lease = await db()
    .execute(sql`update github_quota set refresh_lease_until=now()+interval '30 seconds'
 where resource='core' and coalesce(blocked_until,'1970-01-01')<=now() and (checked_at<now()-interval '30 seconds' or reset_at<=now()) and coalesce(refresh_lease_until,'1970-01-01')<now() returning resource`);
  if (!lease.length) return;
  try {
    const response = await fetch("https://api.github.com/rate_limit", {
      headers: githubHeaders(),
      cache: "no-store",
      signal: AbortSignal.timeout(12000),
    });
    if (!response.ok)
      throw new Error(`GitHub quota check failed (${response.status}).`);
    const body = await githubJson<{ resources: Record<string, { remaining: number; reset: number }> }>(response, "quota check");
    for (const resource of ["core", "graphql"]) {
      const row = body.resources[resource];
      if (!row) throw new Error("GitHub quota response is incomplete.");
      await observeQuota(resource, row.remaining, new Date(row.reset * 1000));
    }
  } catch (error) {
    await pauseGithub("core", new Date(Date.now() + 60000));
    throw error;
  } finally {
    await db().execute(
      sql`update github_quota set refresh_lease_until=null where resource='core'`,
    );
  }
}

export async function cachedGithub<T>(
  key: string,
  seconds: number,
  load: () => Promise<T>,
): Promise<T> {
  const [hit] = await db().execute<{ body: T }>(
    sql`select body from github_cache where key=${key} and expires_at>now()`,
  );
  if (hit) {
    countGithubCall("cacheHits");
    return hit.body;
  }
  const body = await load();
  const json = JSON.stringify(body);
  if (Buffer.byteLength(json) < 2_000_000)
    await db().execute(
      sql`insert into github_cache(key,body,expires_at) values(${key},${json}::jsonb,now()+${seconds}*interval '1 second') on conflict(key) do update set body=excluded.body,expires_at=excluded.expires_at`,
    );
  return body;
}

export async function graphQuery<T>(
  query: string,
  variables: Record<string, unknown>,
  attempts = 3,
): Promise<T> {
  return githubRetry(async () => {
  countGithubCall("graphql");
  const response = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: { ...githubHeaders(), "content-type": "application/json" },
    body: JSON.stringify({ query, variables }),
    cache: "no-store",
    signal: AbortSignal.timeout(20000),
  });
  await throwForGithub(response, "graphql");
  const body = await githubJson<{
    data?: T & {
      rateLimit?: { remaining: number; resetAt: string; cost: number };
    };
    errors?: Array<{ type?: string; message: string }>;
  }>(response, "GraphQL");
  if (body.data?.rateLimit)
    await observeQuota(
      "graphql",
      body.data.rateLimit.remaining,
      new Date(body.data.rateLimit.resetAt),
    );
  if (
    body.errors?.some(
      (e) => e.type === "RATE_LIMITED" || /rate limit/i.test(e.message),
    )
  ) {
    const retry = new Date(body.data?.rateLimit?.resetAt || Date.now() + 60000);
    await pauseGithub("graphql", retry);
    throw new GitHubWaitError(retry, "graphql");
  }
  if (body.errors?.some((e) => /timeout|timed out|resource limit|something went wrong|temporar/i.test(e.message)))
    throw new GitHubTransientError("GitHub GraphQL could not finish the query. Retrying a smaller request.");
  if (body.errors?.some((e) => e.type === "NOT_FOUND"))
    throw new GitHubProfileError("No such GitHub user or repository.");
  if (!body.data && !body.errors?.length)
    throw new GitHubTransientError("GitHub GraphQL returned no data.");
  if (body.errors?.length || !body.data)
    throw new Error(
      `GitHub GraphQL: ${body.errors?.map((e) => e.message).join("; ") || "empty response"}`,
    );
  return body.data;
  }, attempts);
}

export type GithubUsage = {
  rest: number;
  graphql: number;
  raw: number;
  cacheHits: number;
};
const usageContext = new AsyncLocalStorage<GithubUsage>();
export function countGithubCall(kind: keyof GithubUsage) {
  const usage = usageContext.getStore();
  if (usage) usage[kind]++;
}
export function withGithubUsage<T>(usage: GithubUsage, work: () => Promise<T>) {
  return usageContext.run(usage, work);
}

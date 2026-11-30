/** Read-only GitHub check; cache/quota records go only into the local preview DB. */
import assert from "node:assert/strict";
import { sql } from "drizzle-orm";
import { db } from "../lib/db/client";
import {
  refreshGithubQuota,
  withGithubUsage,
  type GithubUsage,
} from "../lib/github/quota";
import { fetchProfile, fetchCommitBatch } from "../lib/github/profile";
import { fetchEvents, fetchRepoTree, fetchReadme } from "../lib/github/fetcher";
import { pickReposForScoring } from "../lib/github/stats";
async function main() {
  assert.match(
    process.env.DATABASE_URL || "",
    /127\.0\.0\.1:55439\/ratemygithub_preview$/,
  );
  await db().execute(
    sql`update github_quota set checked_at='1970-01-01',refresh_lease_until=null,blocked_until=null`,
  );
  await refreshGithubQuota();
  const quotas = await db().execute(
    sql`select resource,remaining,reset_at from github_quota`,
  );
  console.log("Available quota:", JSON.stringify(quotas));
  const usage: GithubUsage = { rest: 0, graphql: 0, raw: 0, cacheHits: 0 };
  await withGithubUsage(usage, async () => {
    const profile = await fetchProfile("octocat");
    assert.equal(profile.user.type, "User");
    assert.equal(profile.user.login, "octocat");
    assert.ok(profile.repos.length > 0);
    const repos = pickReposForScoring(profile.repos, {
      min: 3,
      max: 12,
      recentDays: 90,
    });
    const commits = await fetchCommitBatch("octocat", repos);
    assert.equal(commits.size, repos.length);
    const core = quotas.find((q) => q.resource === "core");
    if (Number(core?.remaining) < 30) {
      console.log(
        "GraphQL profile and commit batch verified; REST intentionally skipped until quota resets.",
      );
      return;
    }
    await fetchEvents("octocat");
    let readmes = 0;
    for (const r of repos) {
      const tree = await fetchRepoTree(
        "octocat",
        r.name,
        r.head_sha || r.default_branch,
      );
      const readme = await fetchReadme(
        "octocat",
        r.name,
        r.head_sha || r.default_branch,
        tree,
      );
      if (readme) readmes++;
    }
    console.log(
      "Verified",
      repos.length,
      "repositories and",
      readmes,
      "raw READMEs.",
    );
    assert.ok(usage.rest <= repos.length + 1);
  });
  console.log("Actual GitHub requests:", JSON.stringify(usage));
}
main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });

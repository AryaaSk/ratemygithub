import assert from "node:assert/strict";
import test from "node:test";
import { githubJson, githubRetry, GitHubTransientError } from "../lib/github/transport";
import { graphQuery, GitHubProfileError, GitHubWaitError } from "../lib/github/quota";
import { loadGithubProfile, normalizeGithubProfile, PROFILE_IDENTITY_QUERY, PROFILE_REPOSITORIES_QUERY } from "../lib/github/profile";

const owner = {
  __typename: "User", login: "example", avatarUrl: "avatar", name: "Example", bio: null,
  createdAt: "2020-01-01T00:00:00Z", followers: { totalCount: 12 }, following: { totalCount: 3 },
  contributionsCollection: { contributionCalendar: { totalContributions: 10, weeks: [] }, totalCommitContributions: 8, totalPullRequestContributions: 1, totalIssueContributions: 1 },
  repositories: { totalCount: 105, nodes: Array.from({ length: 105 }, (_, i) => ({
    name: `repo${i}`, nameWithOwner: `example/repo${i}`, description: null, isFork: i % 3 === 0,
    isEmpty: i === 4, stargazerCount: 100 - i, forkCount: 2, watchers: { totalCount: 7 },
    primaryLanguage: { name: "TypeScript" }, defaultBranchRef: i === 4 ? null : { name: "main", target: { oid: `sha${i}` } },
    pushedAt: "2026-11-01T00:00:00Z", createdAt: "2020-01-01T00:00:00Z", diskUsage: 100,
    licenseInfo: { spdxId: "MIT" }, hasIssuesEnabled: true,
  })) },
  topLanguages: { nodes: Array.from({ length: 37 }, (_, i) => ({ languages: { edges: [{ size: i + 1, node: { name: i % 2 ? "TypeScript" : "Python" } }] } })) },
};
const expected = () => normalizeGithubProfile({ ...owner, repositories: { ...owner.repositories, nodes: owner.repositories.nodes.slice(0, 100) }, topLanguages: { nodes: owner.topLanguages.nodes.slice(0, 30) } });
function fixtureRequest(failLarge = false) {
  const calls: Array<{ query: string; first: number }> = [];
  const request: typeof graphQuery = async <T>(query: string, vars: Record<string, unknown>): Promise<T> => {
    if (query === PROFILE_IDENTITY_QUERY) return { repositoryOwner: owner } as T;
    const first = Number(vars.first), start = Number(vars.after || 0);
    calls.push({ query, first });
    if (failLarge && first > 12) throw new GitHubTransientError("GitHub temporarily unavailable (502).");
    const all = query === PROFILE_REPOSITORIES_QUERY ? owner.repositories.nodes : owner.topLanguages.nodes;
    return { user: { repositories: { totalCount: all.length, nodes: all.slice(start, start + first), pageInfo: { hasNextPage: start + first < all.length, endCursor: String(start + first) } } } } as T;
  };
  return { request, calls };
}
test("smaller GitHub pages preserve every field and the original 100-repo/30-language samples", async () => {
  const { request, calls } = fixtureRequest();
  assert.deepEqual(await loadGithubProfile("example", request), expected());
  assert.equal(calls.length, 7);
  assert.ok(calls.every(c => c.first <= (c.query === PROFILE_REPOSITORIES_QUERY ? 25 : 10)));
});
test("a GitHub timeout reduces batch size without dropping repositories or changing grading evidence", async () => {
  const { request, calls } = fixtureRequest(true);
  assert.deepEqual(await loadGithubProfile("example", request), expected());
  assert.equal(calls[0].first, 25);
  assert.equal(calls[1].first, 12);
});
test("partial pages are rejected instead of grading incomplete evidence", async () => {
  const request: typeof graphQuery = async <T>(query: string): Promise<T> =>
    (query === PROFILE_IDENTITY_QUERY ? { repositoryOwner: owner } : { user: { repositories: { totalCount: 100, nodes: [], pageInfo: { hasNextPage: false, endCursor: null } } } }) as T;
  await assert.rejects(loadGithubProfile("example", request), GitHubTransientError);
});
test("truncated JSON retries the same read and returns only a complete response", async () => {
  let calls = 0;
  const result = await githubRetry(() => githubJson(new Response(++calls === 1 ? '{"data":' : '{"data":{"ok":true}}'), "GraphQL"), 3, async () => {});
  assert.deepEqual(result, { data: { ok: true } });
  assert.equal(calls, 2);
});
test("repeated truncated JSON remains transient and retries are bounded", async () => {
  let calls = 0;
  await assert.rejects(githubRetry(() => { calls++; return githubJson(new Response('{"data":'), "GraphQL"); }, 3, async () => {}), GitHubTransientError);
  assert.equal(calls, 3);
});
test("rate-limit waits and invalid users are never retried inline", async () => {
  for (const error of [new GitHubWaitError(new Date(Date.now() + 60000), "graphql"), new GitHubProfileError("No such user")]) {
    let calls = 0;
    await assert.rejects(githubRetry(async () => { calls++; throw error; }, 3, async () => {}), e => e === error);
    assert.equal(calls, 1);
  }
});

test("the real GraphQL wrapper retries 502 and truncated JSON before returning data", async (t) => {
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    if (calls === 1) return new Response("Bad Gateway", { status: 502 });
    if (calls === 2) return new Response('{"data":');
    return Response.json({ data: { value: "complete" } });
  });
  assert.deepEqual(await graphQuery("query { value }", {}), { value: "complete" });
  assert.equal(calls, 3);
});
test("GraphQL resource-limit partial results never reach the grader", async (t) => {
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => ++calls === 1
    ? Response.json({ data: { value: "partial" }, errors: [{ message: "Query resource limits exceeded" }] })
    : Response.json({ data: { value: "complete" } }));
  assert.deepEqual(await graphQuery("query { value }", {}), { value: "complete" });
  assert.equal(calls, 2);
});
test("GraphQL NOT_FOUND fails once with a public profile error", async (t) => {
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => { calls++; return Response.json({ errors: [{ type: "NOT_FOUND", message: "Not found" }] }); });
  await assert.rejects(graphQuery("query { value }", {}), GitHubProfileError);
  assert.equal(calls, 1);
});

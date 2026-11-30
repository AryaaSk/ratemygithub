/** Read-only GitHub comparison. No database writes or model calls. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { loadGithubProfile, normalizeGithubProfile } from "../lib/github/profile";
import type { graphQuery } from "../lib/github/quota";
const original = execFileSync("git", ["show", "b562c71:lib/github/profile.ts"], { encoding: "utf8" }).match(/PROFILE_QUERY = `([\s\S]*?)`;/)![1];
const samples = process.argv.slice(2);
async function main() {
  assert.ok(process.env.GITHUB_TOKEN);
  for (const login of samples.length ? samples : ["asrvd", "unjuno", "storycraft", "abasskoyang"]) {
    const durations: number[] = [];
    const request: typeof graphQuery = async <T>(query: string, variables: Record<string, unknown>): Promise<T> => {
      const start = Date.now();
      const response = await fetch("https://api.github.com/graphql", { method: "POST", headers: { Authorization: `Bearer ${process.env.GITHUB_TOKEN}`, "Content-Type": "application/json", "User-Agent": "ratemygithub-parity-check" }, body: JSON.stringify({ query, variables }), signal: AbortSignal.timeout(20000) });
      const body = await response.json();
      assert.equal(response.status, 200, `${login}: HTTP ${response.status}`);
      assert.ok(!body.errors, JSON.stringify(body.errors));
      durations.push(Date.now() - start);
      return body.data as T;
    };
    const profile = await loadGithubProfile(login, request);
    const calls = durations.length, maxPageMs = Math.max(...durations);
    let baseline: { repositoryOwner: Parameters<typeof normalizeGithubProfile>[0] };
    try { baseline = await request(original, { login }); }
    catch (error) {
      console.log(JSON.stringify({ login, newQuerySucceeded: true, repos: profile.repos.length, calls, maxPageMs, baselineFailed: (error as Error).message }));
      continue;
    }
    assert.deepEqual(profile, normalizeGithubProfile(baseline.repositoryOwner));
    console.log(JSON.stringify({ login, evidenceIdentical: true, repos: profile.repos.length, calls, maxPageMs, oldQueryMs: durations.at(-1) }));
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });

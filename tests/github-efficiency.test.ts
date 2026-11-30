import test from "node:test";
import assert from "node:assert/strict";
import { readmePath } from "../lib/github/fetcher";
test("raw README selection follows GitHub folder precedence and ignores binary assets", () => {
  const tree = [
    "README.png",
    "README.md",
    "docs/README.rst",
    ".github/readme.md",
    "src/README.md",
  ].map((path) => ({ path, type: "blob" as const }));
  assert.equal(readmePath(tree), ".github/readme.md");
  assert.equal(
    readmePath(tree.filter((x) => !x.path.startsWith(".github"))),
    "README.md",
  );
  assert.equal(readmePath([{ path: "README.png", type: "blob" }]), null);
  assert.equal(readmePath([{ path: "README", type: "blob" }]), "README");
});

import { normalizeGithubProfile } from "../lib/github/profile";
test("GraphQL mapping preserves REST star/watchers semantics and empty repositories", () => {
  const repo = {
    name: "project",
    nameWithOwner: "test/project",
    description: null,
    isFork: false,
    isEmpty: false,
    stargazerCount: 25,
    forkCount: 3,
    watchers: { totalCount: 2 },
    primaryLanguage: { name: "TypeScript" },
    defaultBranchRef: { name: "main", target: { oid: "abc" } },
    pushedAt: "2026-11-30T00:00:00Z",
    createdAt: "2020-01-01T00:00:00Z",
    diskUsage: 100,
    licenseInfo: { spdxId: "MIT" },
    hasIssuesEnabled: true,
  };
  const profile = normalizeGithubProfile({
    __typename: "User",
    login: "test",
    avatarUrl: "",
    name: "Test",
    bio: null,
    createdAt: "2020-01-01T00:00:00Z",
    followers: { totalCount: 10 },
    following: { totalCount: 2 },
    repositories: {
      totalCount: 2,
      nodes: [
        repo,
        {
          ...repo,
          name: "empty",
          nameWithOwner: "test/empty",
          isEmpty: true,
          defaultBranchRef: null,
        },
      ],
    },
    contributionsCollection: {
      contributionCalendar: { totalContributions: 0, weeks: [] },
      totalCommitContributions: 0,
      totalPullRequestContributions: 0,
      totalIssueContributions: 0,
    },
    topLanguages: { nodes: [] },
  });
  assert.equal(profile.repos.length, 2);
  assert.equal(profile.repos[0].watchers_count, 25);
  assert.equal(profile.repos[0].license?.spdx_id, "MIT");
  assert.equal(profile.repos[1].is_empty, true);
  assert.equal(profile.user.public_repos, 2);
});

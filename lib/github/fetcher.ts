import "server-only";
import {
  cachedGithub,
  githubHeaders,
  throwForGithub,
  GitHubWaitError,
  GitHubTransientError,
  pauseGithub,
  countGithubCall,
} from "./quota";
import { githubJson, githubRetry } from "./transport";
const GH = "https://api.github.com";
async function gh<T>(path: string): Promise<T> {
  return githubRetry(async () => {
  countGithubCall("rest");
  const response = await fetch(`${GH}${path}`, {
    headers: githubHeaders(),
    cache: "no-store",
    signal: AbortSignal.timeout(20000),
  });
  await throwForGithub(response);
  return githubJson<T>(response, "REST");
  });
}
export type GHUser = {
  login: string;
  avatar_url: string | null;
  name: string | null;
  bio: string | null;
  followers: number;
  following: number;
  public_repos: number;
  /** Real GitHub join date. Not to be confused with our DB row's createdAt. */
  created_at: string;
  type: string;
};

export type GHContributionCalendar = {
  totalContributions: number;
  weeks: Array<{
    contributionDays: Array<{ date: string; contributionCount: number }>;
  }>;
};

export type GHContributions = {
  /** Real calendar for the last 52 weeks. */
  calendar: GHContributionCalendar;
  totalCommitContributions: number;
  totalPullRequestContributions: number;
  totalIssueContributions: number;
  /** Repository language byte totals for the top repos the viewer owns. */
  languageBytes: Array<{ language: string; bytes: number }>;
  /** Join date again, sourced from GraphQL — always authoritative. */
  createdAt: string;
};

export type GHRepo = {
  name: string;
  full_name: string;
  description: string | null;
  fork: boolean;
  stargazers_count: number;
  forks_count: number;
  watchers_count: number;
  language: string | null;
  default_branch: string;
  head_sha?: string;
  is_empty?: boolean;
  pushed_at: string;
  created_at: string;
  size: number;
  license: { spdx_id: string | null } | null;
  has_issues: boolean;
};

export type GHEvent = {
  type: string;
  created_at: string;
  repo?: { name: string };
  payload?: {
    commits?: Array<{ message?: string; author?: { name?: string } }>;
    pull_request?: { html_url: string };
    action?: string;
  };
};

export type GHTreeItem = { path: string; type: "blob" | "tree"; size?: number };

export async function fetchEvents(login: string) {
  return cachedGithub(`events:v1:${login.toLowerCase()}`, 300, () =>
    gh<GHEvent[]>(
      `/users/${encodeURIComponent(login)}/events/public?per_page=100`,
    ),
  );
}
export async function fetchRepoTree(login: string, repo: string, ref: string) {
  return cachedGithub(`tree:v1:${login}:${repo}:${ref}`, 3600, async () => {
    const result = await gh<{ tree: GHTreeItem[]; truncated?: boolean }>(
      `/repos/${encodeURIComponent(login)}/${encodeURIComponent(repo)}/git/trees/${encodeURIComponent(ref)}?recursive=1`,
    );
    if (!Array.isArray(result.tree))
      throw new GitHubTransientError("GitHub returned an incomplete repository tree.");
    return result.tree;
  });
}
export function readmePath(tree: GHTreeItem[]): string | null {
  const readmes = tree.filter(
    (f) =>
      f.type === "blob" &&
      /^(?:\.github\/|docs\/)?readme(?:\.(?:md|markdown|mdown|mkdn|rst|txt|textile|rdoc|org|creole|wiki|adoc|asciidoc|mediawiki|pod))?$/i.test(
        f.path,
      ),
  );
  const rank = (path: string) =>
    path.toLowerCase().startsWith(".github/") ? 0 : path.includes("/") ? 2 : 1;
  readmes.sort(
    (a, b) => rank(a.path) - rank(b.path) || a.path.localeCompare(b.path),
  );
  return readmes[0]?.path || null;
}
export async function fetchReadme(
  login: string,
  repo: string,
  ref: string,
  tree: GHTreeItem[],
) {
  const path = readmePath(tree);
  return path ? fetchFile(login, repo, path, ref) : null;
}
export async function fetchFile(
  login: string,
  repo: string,
  path: string,
  ref: string,
): Promise<string | null> {
  return githubRetry(async () => {
  countGithubCall("raw");
  const url = `https://raw.githubusercontent.com/${encodeURIComponent(login)}/${encodeURIComponent(repo)}/${encodeURIComponent(ref)}/${path.split("/").map(encodeURIComponent).join("/")}`;
  const response = await fetch(url, {
    cache: "no-store",
    signal: AbortSignal.timeout(20000),
  });
  if (response.status === 429 || response.status === 403) {
    const retry = new Date(
      Date.now() +
        Math.max(60, Number(response.headers.get("retry-after")) || 60) * 1000,
    );
    await pauseGithub("core", retry);
    throw new GitHubWaitError(retry, "raw");
  }
  if (response.status >= 500)
    throw new GitHubTransientError(
      `GitHub raw files temporarily unavailable (${response.status}).`,
    );
  if (!response.ok) return null;
  return response.text();
  });
}

import "server-only";
import { cachedGithub, graphQuery, GitHubProfileError } from "./quota";
import type {
  GHUser,
  GHRepo,
  GHContributions,
  GHContributionCalendar,
} from "./fetcher";

export type GitHubProfile = {
  user: GHUser;
  repos: GHRepo[];
  contributions: GHContributions;
};
export const PROFILE_QUERY = `query($login:String!){
 repositoryOwner(login:$login){__typename login ... on User {
 avatarUrl name bio createdAt followers{totalCount} following{totalCount}
 repositories(first:100,privacy:PUBLIC,ownerAffiliations:[OWNER],orderBy:{field:PUSHED_AT,direction:DESC}){
 totalCount nodes{name nameWithOwner description isFork isEmpty stargazerCount forkCount watchers{totalCount} primaryLanguage{name} defaultBranchRef{name target{oid}} pushedAt createdAt diskUsage licenseInfo{spdxId} hasIssuesEnabled}}
 contributionsCollection{contributionCalendar{totalContributions weeks{contributionDays{date contributionCount}}} totalCommitContributions totalPullRequestContributions totalIssueContributions}
 topLanguages:repositories(first:30,privacy:PUBLIC,isFork:false,ownerAffiliations:[OWNER],orderBy:{field:STARGAZERS,direction:DESC}){nodes{languages(first:10,orderBy:{field:SIZE,direction:DESC}){edges{size node{name}}}}}
 }} rateLimit{remaining resetAt cost}}`;
type RepoNode = {
  name: string;
  nameWithOwner: string;
  description: string | null;
  isFork: boolean;
  isEmpty: boolean;
  stargazerCount: number;
  forkCount: number;
  watchers: { totalCount: number };
  primaryLanguage: { name: string } | null;
  defaultBranchRef: { name: string; target: { oid: string } } | null;
  pushedAt: string;
  createdAt: string;
  diskUsage: number;
  licenseInfo: { spdxId: string } | null;
  hasIssuesEnabled: boolean;
};
type Owner = {
  __typename: string;
  login: string;
  avatarUrl: string;
  name: string | null;
  bio: string | null;
  createdAt: string;
  followers: { totalCount: number };
  following: { totalCount: number };
  repositories: { totalCount: number; nodes: RepoNode[] };
  contributionsCollection: {
    contributionCalendar: GHContributionCalendar;
    totalCommitContributions: number;
    totalPullRequestContributions: number;
    totalIssueContributions: number;
  };
  topLanguages: {
    nodes: Array<{
      languages: { edges: Array<{ size: number; node: { name: string } }> };
    }>;
  };
};
export async function fetchProfile(login: string): Promise<GitHubProfile> {
  return cachedGithub(`profile:v2:${login.toLowerCase()}`, 300, async () => {
    const data = await graphQuery<{ repositoryOwner: Owner | null }>(
      PROFILE_QUERY,
      { login },
    );
    const u = data.repositoryOwner;
    if (!u) throw new GitHubProfileError("No such GitHub user.");
    if (u.__typename !== "User")
      throw new GitHubProfileError(`${u.login} is not a user account.`);
    return normalizeGithubProfile(u);
  });
}
export function normalizeGithubProfile(u: Owner): GitHubProfile {
  const bytes = new Map<string, number>();
  for (const r of u.topLanguages.nodes)
    for (const e of r.languages.edges)
      bytes.set(e.node.name, (bytes.get(e.node.name) || 0) + e.size);
  return {
    user: {
      login: u.login,
      avatar_url: u.avatarUrl,
      name: u.name,
      bio: u.bio,
      created_at: u.createdAt,
      type: "User",
      followers: u.followers.totalCount,
      following: u.following.totalCount,
      public_repos: u.repositories.totalCount,
    },
    repos: u.repositories.nodes.map((r) => ({
      name: r.name,
      full_name: r.nameWithOwner,
      description: r.description,
      fork: r.isFork,
      stargazers_count: r.stargazerCount,
      forks_count: r.forkCount,
      // REST watchers_count is a legacy alias for stars, not subscribers.
      watchers_count: r.stargazerCount,
      language: r.primaryLanguage?.name || null,
      default_branch: r.defaultBranchRef?.name || "main",
      is_empty: r.isEmpty,
      head_sha: r.defaultBranchRef?.target.oid,
      pushed_at: r.pushedAt,
      created_at: r.createdAt,
      size: r.diskUsage,
      license: r.licenseInfo ? { spdx_id: r.licenseInfo.spdxId } : null,
      has_issues: r.hasIssuesEnabled,
    })),
    contributions: {
      calendar: u.contributionsCollection.contributionCalendar,
      totalCommitContributions:
        u.contributionsCollection.totalCommitContributions,
      totalPullRequestContributions:
        u.contributionsCollection.totalPullRequestContributions,
      totalIssueContributions:
        u.contributionsCollection.totalIssueContributions,
      languageBytes: Array.from(bytes, ([language, bytes]) => ({
        language,
        bytes,
      })).sort((a, b) => b.bytes - a.bytes),
      createdAt: u.createdAt,
    },
  };
}
export type RepoCommits = Array<{ commit: { author?: { date: string } } }>;
export async function fetchCommitBatch(
  login: string,
  repos: GHRepo[],
): Promise<Map<string, RepoCommits>> {
  if (!repos.length) return new Map();
  const variables: Record<string, string> = { login };
  repos.forEach((r, i) => (variables[`repo${i}`] = r.name));
  const fields = repos
    .map(
      (_, i) =>
        `r${i}:repository(owner:$login,name:$repo${i}){defaultBranchRef{target{... on Commit{history(first:30){nodes{authoredDate}}}}}}`,
    )
    .join("\n");
  const key =
    `commits:v1:${login}:` +
    repos.map((r) => `${r.name}:${r.head_sha || r.pushed_at}`).join("|");
  type Data = Record<
    string,
    {
      defaultBranchRef: {
        target: { history?: { nodes: Array<{ authoredDate: string }> } };
      } | null;
    }
  >;
  const data = await cachedGithub<Data>(key, 3600, () =>
    graphQuery<Data>(
      `query($login:String!,${repos.map((_, i) => `$repo${i}:String!`).join(",")}){${fields} rateLimit{remaining resetAt cost}}`,
      variables,
    ),
  );
  return new Map(
    repos.map((r, i) => [
      r.name,
      (data[`r${i}`]?.defaultBranchRef?.target.history?.nodes || []).map(
        (c) => ({ commit: { author: { date: c.authoredDate } } }),
      ),
    ]),
  );
}

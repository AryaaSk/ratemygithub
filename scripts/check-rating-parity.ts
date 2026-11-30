import { execFileSync } from "node:child_process";
/** Compare pre-change and optimized graders using recorded/replayed model outputs.
 * Legacy modules are extracted from the deployed checkpoint into .vercel/quality.
 * No production DB writes. Only the baseline run calls the AI; both read public GitHub data.
 */
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { sql } from "drizzle-orm";
import { db } from "../lib/db/client";
import { OpenAIRankingProvider } from "../lib/agent/openai-provider";
import { runAgent } from "../lib/agent/run";
import { withGithubUsage, type GithubUsage } from "../lib/github/quota";
import { fetchProfile } from "../lib/github/profile";

const login = process.argv[2] || "octocat";
assert.match(
  process.env.DATABASE_URL || "",
  /127\.0\.0\.1:55439\/ratemygithub_preview$/,
);
assert.equal(process.env.AGENT_MODE, "real");
assert.equal(process.env.RANKING_PROVIDER, "openai");
type RecordCall = { input: string; output: unknown };
const recordings = new Map<string, RecordCall>();
let replay = false;
const rawCache = new Map<
  string,
  { body: ArrayBuffer; status: number; headers: Record<string, string> }
>();
const originalFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url =
    typeof input === "string"
      ? input
      : input instanceof URL
        ? input.href
        : input.url;
  if (url.startsWith("https://raw.githubusercontent.com/")) {
    const parts = new URL(url).pathname.split("/");
    const key = [...parts.slice(0, 3), ...parts.slice(4)].join("/");
    const hit = rawCache.get(key);
    if (hit)
      return new Response(hit.body.slice(0), {
        status: hit.status,
        headers: hit.headers,
      });
    const response = await originalFetch(input, init);
    const record = {
      body: await response.arrayBuffer(),
      status: response.status,
      headers: Object.fromEntries(response.headers.entries()),
    };
    rawCache.set(key, record);
    return new Response(record.body.slice(0), {
      status: record.status,
      headers: record.headers,
    });
  }
  return originalFetch(input, init);
};
async function call<T>(
  key: string,
  input: string,
  perform: () => Promise<T>,
): Promise<T> {
  if (!replay) {
    const output = await perform();
    recordings.set(key, { input, output: structuredClone(output) });
    return output;
  }
  const previous = recordings.get(key);
  assert.ok(previous, "Same model call exists: " + key);
  if (input !== previous.input) {
    mkdirSync(".vercel/quality/diffs", { recursive: true });
    const slug = key.replace(/[^a-z0-9]/gi, "-");
    writeFileSync(
      `.vercel/quality/diffs/${login}-${slug}-old.txt`,
      previous.input,
    );
    writeFileSync(`.vercel/quality/diffs/${login}-${slug}-new.txt`, input);
  }
  assert.equal(input, previous.input, "Identical grading evidence: " + key);
  return structuredClone(previous.output) as T;
}
const proto = OpenAIRankingProvider.prototype;
const oldSelect = proto.selectFiles,
  oldScore = proto.scoreRepo,
  oldAggregate = proto.aggregateProfile;
proto.selectFiles = async function (input) {
  return call("selection", input, () => oldSelect.call(this, input));
};
proto.scoreRepo = async function (input) {
  const repo = input.match(/## Repo: ([^\n]+)/)?.[1];
  return call("repo:" + repo, input, () => oldScore.call(this, input));
};
proto.aggregateProfile = async function (input, fallback) {
  return call("aggregation", input, () =>
    oldAggregate.call(this, input, fallback),
  );
};
async function main() {
  mkdirSync(".vercel/quality", { recursive: true });
  const baselineRef = "5b0c36b";
  let legacySource = execFileSync(
    "git",
    ["show", `${baselineRef}:lib/agent/run.ts`],
    { encoding: "utf8" },
  ).replace("@/lib/github/fetcher", "./legacy-fetcher");
  for (const name of [
    "system-prompt",
    "wrap-untrusted",
    "openai-provider",
    "provider-selection",
  ])
    legacySource = legacySource.replace(`"./${name}"`, `"@/lib/agent/${name}"`);
  writeFileSync(".vercel/quality/legacy-run.ts", legacySource);
  writeFileSync(
    ".vercel/quality/legacy-fetcher.ts",
    execFileSync("git", ["show", `${baselineRef}:lib/github/fetcher.ts`], {
      encoding: "utf8",
    }),
  );
  for (const path of [
    "lib/agent/system-prompt.ts",
    "lib/agent/openai-provider.ts",
    "lib/scoring/rubric.ts",
    "lib/scoring/normalize.ts",
    "lib/scoring/schema.ts",
    "lib/github/stats.ts",
  ])
    assert.equal(
      readFileSync(path, "utf8"),
      execFileSync("git", ["show", `${baselineRef}:${path}`], {
        encoding: "utf8",
      }),
      `Scoring logic unchanged: ${path}`,
    );
  const legacyPath = process.cwd() + "/.vercel/quality/legacy-run.ts";
  const { runAgent: legacyRun } = await import(legacyPath);
  const ledgerPath = ".openai-calibration-spend.json";
  let ledger = { estimatedSpendUsd: 0, runs: 0 };
  try {
    ledger = JSON.parse(readFileSync(ledgerPath, "utf8"));
  } catch {}
  assert.ok(
    ledger.estimatedSpendUsd + 1.5 <= 5,
    "Calibration stays within the existing $5 test budget",
  );
  const baseline = await legacyRun(login);
  ledger.estimatedSpendUsd += baseline.diagnostics?.estimatedCostUsd || 0;
  ledger.runs++;
  writeFileSync(ledgerPath, JSON.stringify(ledger, null, 2));
  const usage: GithubUsage = { rest: 0, graphql: 0, raw: 0, cacheHits: 0 };
  await db().execute(
    sql`delete from github_cache where key=${"profile:v2:" + login}`,
  );
  const profile = await fetchProfile(login);
  replay = true;
  const optimized = await withGithubUsage(usage, () =>
    runAgent(login, profile),
  );
  assert.deepEqual(
    optimized.rating,
    baseline.rating,
    "Identical final rating for identical model outputs",
  );
  assert.equal(optimized.heatmapWindowDays, baseline.heatmapWindowDays);
  const summary = {
    login,
    modelCallsCompared: recordings.size,
    oldScore: baseline.rating.overallScore,
    newScore: optimized.rating.overallScore,
    tier: optimized.rating.tier,
    gradeInputsIdentical: true,
    finalRatingIdentical: true,
    baselineAiCost: baseline.diagnostics?.estimatedCostUsd,
    optimizedRequests: usage,
  };
  writeFileSync(
    `.vercel/quality/${login}-result.json`,
    JSON.stringify(summary, null, 2),
  );
  console.log("PARITY_RESULT", JSON.stringify(summary));
}
main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });

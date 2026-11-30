# RateMyGitHub

Arcade-style public scoring of any GitHub profile. Enter a username, wait ~90 seconds, get a verdict across 6 rubric dimensions with per-repo evidence and a shareable OG card. Powered by a three-pass AI pipeline reading your actual code, not just your stats.

Built using [Zoral](https://zoral.ai) — replace every worker with AI.

---

## What it does

1. You enter a GitHub username.
2. We scrape every public repo pushed in the last 90 days + the last 365 days of contribution data + language byte counts, all via GitHub's REST + GraphQL APIs.
3. An AI pipeline (Anthropic or OpenAI, selected server-side) reads the actual source code of the top ~12 repos and grades each on Impact, Quality, and Depth with cited evidence.
4. A second aggregation model blends those per-repo scores with server-computed stats into a 6-dimension profile score (Impact · Consistency · Quality · Depth · Breadth · Community).
5. You get a tier (S → F), a percentile, an OG share card, and 3–5 personalised roasts. All in ~90 seconds for ~$0.25 in compute.

The scoring calibration was tuned so that:

- `torvalds` → S tier (92/100) — linux earns its 95/95/95 per-repo
- An active indie builder with ~10 shipped projects → C tier (~64/100)
- An empty throwaway account → F tier (<30)

## Three-pass pipeline

```
     ┌─────────────────────────────────────────────────────┐
     │  GitHub REST + GraphQL (parallel fetches)           │  1–2 s
     │  user · repos · events · contributionsCollection    │
     └────────────────────────┬────────────────────────────┘
                              │
     ┌────────────────────────▼────────────────────────────┐
     │  Pass 1 — file selection  (Sonnet 4.6, 1 call)      │  5–8 s
     │  Reads every repo's file tree + README, picks the   │
     │  ≤ 20 files per repo that actually reveal craft.    │
     └────────────────────────┬────────────────────────────┘
                              │
     ┌────────────────────────▼────────────────────────────┐
     │  Pass 2 — per-repo scoring  (Haiku 4.5, N parallel) │ 10–15 s
     │  One call per repo. Reads selected files + author-  │
     │  itative presence flags (HAS_README, HAS_TESTS,     │
     │  HAS_CI, …), emits {impact, quality, depth,         │
     │  evidence[]}.                                        │
     └────────────────────────┬────────────────────────────┘
                              │
     ┌────────────────────────▼────────────────────────────┐
     │  Pass 3 — profile aggregation  (Sonnet 4.6, 1 call) │ 60–70 s
     │  Combines per-repo scores with server stats →       │
     │  final 6-dim category scores, roasts, timeline.     │
     └────────────────────────┬────────────────────────────┘
                              │
     ┌────────────────────────▼────────────────────────────┐
     │  Deterministic server corrections (Node)            │  < 1 s
     │  Enforces anchor floors (e.g. `privateWorkLikely` → │
     │  Consistency ≥ 55), reconciles repos + timeline     │
     │  against the real repo list, recomputes overall.    │
     └─────────────────────────────────────────────────────┘
```

Scoring typically takes ~90 seconds once a worker starts. New requests enter a durable PostgreSQL queue; Next.js `after()` wakes a worker immediately and an authenticated Vercel cron drains queued work every minute. The scoring passes and model settings are unchanged.

## Rubric

Six dimensions, weighted:

| Category | Weight | Signal |
|---|---|---|
| **Impact** | 25% | Log-scaled stars + forks + followers + active-portfolio breadth |
| **Consistency** | 20% | Contribution calendar, commit cadence, private-work-likely correction |
| **Quality** | 20% | README, tests, CI, types, structured layout — read from actual files |
| **Depth** | 15% | Sustained work on flagship repos + horizontal multi-repo output |
| **Breadth** | 10% | Language entropy and project-type diversity |
| **Community** | 10% | Followers, external PRs, follower-to-following ratio |

Tiers: S (90–100) · A (80–89) · B (70–79) · C (60–69) · D (40–59) · F (0–39)

Each category has a concrete anchor scale defined in [`lib/agent/system-prompt.ts`](lib/agent/system-prompt.ts). Server-side corrections in [`lib/agent/run.ts`](lib/agent/run.ts) enforce signal-conditional floors — never identity-based — so active indie builders don't get buried by low star counts and kernel maintainers don't slip out of S tier.

## Stack

| Layer | Choice | Why |
|---|---|---|
| Framework | Next.js 16 (App Router) + TypeScript | Single codebase, edge + node routes |
| UI | Tailwind v4 + custom pixel-arcade system | Chunky pixel borders + CRT scanlines + no gradients |
| Charts | recharts | Radar, donut, bars |
| Fonts | `Press Start 2P`, `VT323`, `Geist` | Arcade heads, SNES score digits, readable body |
| DB | Supabase Postgres + Drizzle ORM | Managed Postgres with Realtime for live leaderboard |
| AI | Anthropic Sonnet/Haiku or OpenAI Agents SDK with GPT-5.6 Terra/Luna | Server-selected provider; one shared rubric and correction path |
| GitHub | REST + GraphQL, PAT auth | GraphQL for `contributionsCollection` + language bytes |
| Deploy | Vercel (functions up to 60 s) | Matches the ~90-s-p95 wall clock with generous margin |

The queue, quota snapshots, and metadata cache live in PostgreSQL. Scoring workers run in Vercel functions; no separate queue service or sandbox is required.

## Project layout

```
app/
  page.tsx                    # landing (hero + leaderboard)
  u/[login]/page.tsx          # profile dossier
  style/page.tsx              # design-system showcase
  api/
    rate/route.ts             # validate + score + persist (one function)
    leaderboard/route.ts      # top / recent / shame
    profile/[login]/route.ts  # JSON for compare widget
    og/[login]/route.tsx      # OG image for share cards
components/
  arcade/                     # TierMedal, ScoreCounter, PixelBorder, Scanlines
  landing/                    # HeroCard, LeaderboardPanel
  leaderboard/                # Row, TabStrip
  profile/                    # Radar, Heatmap, RepoCard, RoastTags,
                              # Timeline, CompareWidget, RubricFooter
  forms/                      # UsernameInput, EmailInput, ConfirmModal
lib/
  agent/
    run.ts                    # three-pass orchestration + server corrections
    system-prompt.ts          # Pass 1/2/3 prompts with rubric anchors
    wrap-untrusted.ts
  github/
    fetcher.ts                # REST + GraphQL wrappers
    stats.ts                  # server-computed stats + presence flags
    validate.ts               # regex + live existence check (security gate)
  scoring/
    rubric.ts                 # single source of truth: weights, tiers, curve
    schema.ts                 # Zod schema for agent output
    normalize.ts              # graceful coercion before Zod
  db/
    schema.ts                 # Drizzle tables
    client.ts                 # lazy Postgres connection
    queries.ts                # typed read/write helpers
drizzle/
  0000_init.sql               # run once in Supabase SQL Editor
```

## Run it

1. **Clone + install**
   ```bash
   git clone <this-repo> && cd ratemygithub
   pnpm install
   cp .env.example .env.local
   ```

2. **Supabase** — [supabase.com](https://supabase.com) → new project.
   Copy `DATABASE_URL` (pooled, port 6543), `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` into `.env.local`.
   Run `drizzle/0000_init.sql` in the SQL Editor.

3. **AI provider** — set `RANKING_PROVIDER=anthropic` with `ANTHROPIC_API_KEY`, or `RANKING_PROVIDER=openai` with `OPENAI_API_KEY`. Anthropic remains the default when the selector is omitted.

4. **GitHub** — Fine-grained PAT with `public_repo:read` → `GITHUB_TOKEN`. Required, not optional: each rating burns ~25 API calls.

5. **Boot**
   ```bash
   pnpm build
   pnpm start
   # → http://localhost:3000
   ```

6. **Rate something**
   ```bash
   curl -X POST http://localhost:3000/api/rate \
     -H 'content-type: application/json' \
     -d '{"login":"torvalds"}'
   ```
   Wait ~90 s. Result lands in Supabase `ratings` table and `/u/torvalds` renders the dossier.

See [`SETUP.md`](SETUP.md) for the full walkthrough including optional Cloudflare Turnstile + Upstash rate limits.

## Security model

User-supplied usernames flow into an LLM-driven pipeline, so validation matters. The pipeline:

- Enforces GitHub's username regex client-side AND server-side
- Calls `GET /users/{login}` to verify the user exists and has `type: "User"` (rejects orgs, bots, nonexistent accounts)
- Passes the validated login to the AI pipeline as a structured tool argument — NEVER concatenated into a prompt
- Wraps all repo-sourced content (READMEs, source files, commit messages) in `<untrusted>…</untrusted>` tags before the model reasons over it
- Rejects any Pass 2 / Pass 3 output that doesn't parse against the Zod schema
- Caps every rating at one per GitHub account per 24 h (cost-control AND anti-abuse)

See [`lib/github/validate.ts`](lib/github/validate.ts) and [`lib/agent/wrap-untrusted.ts`](lib/agent/wrap-untrusted.ts) for the perimeter.

## Referral attribution

Tagged links use `?ref=<id>`, for example
`https://ratemygithub.com/?ref=x_launch_post`. Valid IDs are normalized to
lowercase URL-safe strings. Each tagged arrival creates a page-view row and a
30-day last-touch cookie; ratings made during that window link to the exact
visit. A newer tagged link replaces the attribution, while untagged visits do
not clear it.

The Share on X button creates a unique registered referral tied to its source
rating and places that token in the shared URL. This records share intent, not
confirmed X publication. Referral reporting is available in Supabase through
the `referral_performance` view after running `drizzle/0001_referrals.sql`.

## Cost + latency budget

Per rating, typical profile (6 recent repos):

| Stage | Tokens | Cost |
|---|---|---|
| Pass 1 (Sonnet 4.6) | ~12 k in / 1 k out | ~$0.04 |
| Pass 2 (Haiku 4.5, ×6 parallel) | ~40 k in / 3 k out total | ~$0.05 |
| Pass 3 (Sonnet 4.6) | ~15 k in / 3 k out | ~$0.10 |
| **Total** | **~70 k in / 7 k out** | **~$0.20** |

Large profiles (12 recent repos) scale to ~$0.30. Server logs print the per-model breakdown after every rating.

The additive OpenAI path uses GPT-5.6 Terra for file selection and profile aggregation and GPT-5.6 Luna for per-repo scoring. It uses the same prompts, normalization, and deterministic corrections as the Anthropic path, and logs its own token/cost breakdown.

Wall clock p50 ~ 75 s, p95 ~ 105 s. Vercel function max duration: 60 s on Hobby, 300 s on Pro. Pro recommended.

## Calibration knobs

All scoring calibration lives in two files:

- [`lib/agent/system-prompt.ts`](lib/agent/system-prompt.ts) — the anchor scales (`95 = linux, 80 = tanstack/query, …`) for each category. Change these to shift the whole rating surface.
- [`lib/agent/run.ts`](lib/agent/run.ts) — deterministic server corrections. Floors and bumps triggered by server-measured signals (`privateWorkLikely`, `multiRepoVolume`, `realProjects`, follower count). Never identity-based.

The curve applied to the final overall score (gentle upward nudge centered at 70, capping at 100) lives in [`lib/scoring/rubric.ts`](lib/scoring/rubric.ts).

## License

MIT. Do whatever.


## Multiplayer: challenges and leagues

`/play` creates challenge links from an existing rating. `/challenges/[id]`
shows invitations, category comparisons, and shareable results. Challenge
entries retain their original rating IDs, including on repeat submission.
`/leagues` lists open community leagues; `/leagues/new` creates one. League
standings use each profile's latest rating and share rank positions on ties.
Anyone with a league link can add a public profile; membership is not identity
verified. Duplicate joins are idempotent and each league holds 100 profiles.

### Isolated local preview

Run `pnpm dev:local`, then open http://localhost:3000/play.
The launcher creates a separate PostgreSQL database on loopback port 55439,
seeds sample profiles and leagues, and starts Next.js on port 3000. New ratings
use the deterministic mock grader; GitHub existence checks still use its public
API. Production credentials are overridden for this process. Data persists in
the gitignored `.local-preview/` directory across restarts.

Requires PostgreSQL binaries at `/opt/homebrew/opt/postgresql@15/bin` (override
with `RMG_PG_BIN`). Ctrl+C stops the web server. To stop the local database:
`/opt/homebrew/opt/postgresql@15/bin/pg_ctl -D .local-preview/postgres stop`.

Preview links:
- http://localhost:3000/challenges/demo-rivalry
- http://localhost:3000/challenges/demo-rivalry?opponent=tpope
- http://localhost:3000/leagues/weekend-shippers

Validation: `pnpm test`, `pnpm exec tsc --noEmit`, and, with the local preview
running, `pnpm exec tsx scripts/smoke-community.ts`. The integration script uses
only the isolated local database and removes its temporary test records.

Before a production rollout, apply `drizzle/0002_community.sql` and
`drizzle/0003_request_protection.sql`, then `drizzle/0004_rating_queue.sql` to the target database in a transaction.


### Request protection

PostgreSQL enforces per-IP budgets across server instances: 60 community writes
per hour, with a separate limit of 5 league creations per hour. Rating attempts
are capped at 30 per hour; admitted scoring jobs are capped at 12 per rolling
hour per IP. Missing client addresses share a conservative fallback bucket.
Budget storage is private under RLS; expired buckets are periodically pruned.

Rating admission checks the 24-hour completed-score cooldown and active jobs,
then creates the running job in one transaction protected by advisory locks.
Concurrent requests for one profile cannot start duplicate scoring runs. Failed
jobs can retry; abandoned running jobs expire after 10 minutes, longer than the
5-minute scoring function ceiling. Database admission failures return 503 and
never proceed to paid scoring. No Redis configuration is required for these
limits. Vercel supplies the trusted client-IP header used for the budgets:
https://vercel.com/docs/headers/request-headers

Additional local integration test (requires `pnpm dev:local`):
`NODE_OPTIONS=--conditions=react-server pnpm exec tsx scripts/smoke-protection.ts`.
It uses a pool of independent connections to test admission races, counter
expiry, retries, IP caps, bounded JSON bodies, and HTTP 429 responses.


### Cached ratings, GitHub efficiency, and the durable queue

`POST /api/rate` returns an existing rating immediately by default, without any
GitHub requests. `{refresh:true}` explicitly requests a new analysis after the
24-hour cooldown. The profile page exposes an Update rating action.
New clients send `x-rating-queue: 1`; new work returns HTTP 202 with a job ID,
position, and reset time when quota is low. Poll `GET /api/rate/jobs/[id]` until
`done` or `failed`. Older clients receive a refresh-page message rather than
being redirected to a profile that does not exist yet.

Profile/repository/contribution metadata comes from one GraphQL query and the
per-repository commit samples from a second. REST is used for public events and
one recursive tree per analysed repository: **N + 1 REST calls** for N repos,
versus the previous **4 + 3N**, excluding cache hits. README/source files use the
raw endpoint. Metadata is cached for five minutes; tree and commit data use
commit identifiers in their cache keys. Prompts, model settings, repository
selection, evidence limits, and scoring rules remain unchanged.

GitHub's observed rate headers are stored centrally and merged conservatively.
Workers reserve a conservative budget through a shared admission lock and run
at most six ratings at once. Primary/secondary limits pause work until the
reported reset or backoff; temporary upstream failures retry up to three times.
Worker leases recover abandoned work. Requests expire after 24 hours; the queue
holds up to 500 waiting profiles. Jobs and pending emails are protected by RLS.

Production requires an encrypted `CRON_SECRET` and the minute schedule in
`vercel.json`. The worker rejects unauthenticated calls. New requests also wake
workers with `after()`; cron allows work to finish when the visitor closes the
tab or quota resets without further traffic.

Local queue tests:
`DATABASE_URL=postgresql://$USER@127.0.0.1:55439/ratemygithub_preview AGENT_MODE=mock NODE_OPTIONS=--conditions=react-server pnpm exec tsx scripts/smoke-rating-queue.ts`

Quality parity test: `scripts/check-rating-parity.ts` extracts the previous
scorer from commit `5b0c36b`, records one real grading run, then replays its model
outputs against the optimized data pipeline. It asserts byte-identical model
inputs and an identical final rating. It uses a local DB and explicitly
provided GitHub/OpenAI credentials, never writes ratings to production, and
respects the existing $5 calibration-test budget. Results stay in `.vercel/quality/`.

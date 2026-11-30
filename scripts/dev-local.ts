/** Local-only PostgreSQL + sample data. Never reads production credentials. */
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { userInfo } from "node:os";
import postgres from "postgres";
import { MOCK_USERS, MOCK_FILLER } from "../lib/mock";

async function main() {
  const root = process.cwd();
  const local = resolve(root, ".local-preview");
  const cluster = resolve(local, "postgres");
  const pgBin = process.env.RMG_PG_BIN || "/opt/homebrew/opt/postgresql@15/bin";
  const port = 55439;
  mkdirSync(local, { recursive: true });
  if (!existsSync(resolve(cluster, "PG_VERSION"))) {
    execFileSync(
      resolve(pgBin, "initdb"),
      ["-D", cluster, "-A", "trust", "--encoding=UTF8", "--no-locale"],
      { stdio: "pipe" },
    );
  }
  try {
    execFileSync(resolve(pgBin, "pg_ctl"), ["-D", cluster, "status"], {
      stdio: "pipe",
    });
  } catch {
    execFileSync(
      resolve(pgBin, "pg_ctl"),
      [
        "-D",
        cluster,
        "-l",
        resolve(local, "postgres.log"),
        "-o",
        `-p ${port} -h 127.0.0.1 -k /tmp`,
        "start",
      ],
      { stdio: "pipe" },
    );
  }
  const base = `postgresql://${encodeURIComponent(userInfo().username)}@127.0.0.1:${port}`;
  const admin = postgres(`${base}/postgres`, { max: 1 });
  const exists =
    await admin`select 1 from pg_database where datname='ratemygithub_preview'`;
  if (!exists.length)
    await admin.unsafe("create database ratemygithub_preview");
  await admin.end();
  const databaseUrl = `${base}/ratemygithub_preview`;
  const sql = postgres(databaseUrl, { max: 1 });
  const initialized = await sql`select to_regclass('public.users') as name`;
  if (!initialized[0].name) {
    const initial = readFileSync(
      resolve(root, "drizzle/0000_init.sql"),
      "utf8",
    ).replace(/^alter publication.*$/gm, "");
    await sql.unsafe(initial);
    await sql.unsafe(`alter table users add column github_joined_at timestamptz;
      alter table ratings add column category_reasoning jsonb not null default '{}';
      alter table ratings add column heatmap_window_days integer not null default 365;`);
    await sql.unsafe(
      readFileSync(resolve(root, "drizzle/0001_referrals.sql"), "utf8"),
    );
  }
  await sql.unsafe(
    readFileSync(resolve(root, "drizzle/0002_community.sql"), "utf8"),
  );
  await sql.unsafe(
    readFileSync(resolve(root, "drizzle/0003_request_protection.sql"), "utf8"),
  );
  await sql.unsafe(
    readFileSync(resolve(root, "drizzle/0004_rating_queue.sql"), "utf8"),
  );
  const seedProfiles = [
    ...MOCK_USERS,
    ...MOCK_FILLER.filter((p) =>
      ["antfu", "leerob", "tannerlinsley", "gaearon"].includes(p.login),
    ).map((p) => ({
      ...MOCK_USERS[2],
      ...p,
      name: p.login,
      bio: "Sample profile for the local multiplayer preview.",
    })),
  ];
  for (const p of seedProfiles) {
    const login = p.login.toLowerCase();
    await sql`insert into users(login,display_login,avatar_url,name,bio) values(${login},${p.login},${p.avatar},${p.name},${p.bio}) on conflict do nothing`;
    const existing =
      await sql`select id from ratings where login=${login} limit 1`;
    if (!existing.length)
      await sql`insert into ratings(login,score,tier,category_scores,languages,heatmap,repos,roasts,timeline,totals,rubric_version,category_reasoning) values(${login},${p.score},${p.tier},${sql.json(p.categoryScores)},${sql.json(p.languages)},${sql.json(p.heatmap)},${sql.json(p.repos)},${sql.json(p.roasts)},${sql.json(p.timeline)},${sql.json({ repos: p.totalRepos, commits: p.totalCommits, followers: p.followers })},2,${sql.json(p.categoryReasoning || {})})`;
  }
  for (const league of [
    {
      id: "weekend-shippers",
      name: "Weekend Shippers",
      kind: "friends",
      description:
        "Side projects, late nights, and friendly rivalries. Ship something worth bragging about.",
      members: [
        "antfu",
        "leerob",
        "yukikurosawa",
        "tannerlinsley",
        "juniordev22",
      ],
    },
    {
      id: "open-source-arcade",
      name: "Open Source Arcade",
      kind: "community",
      description:
        "For the builders who put their work out in the open. Pull up a chair and join the lineup.",
      members: ["torvalds", "sindresorhus", "tpope", "gaearon"],
    },
    {
      id: "campus-code-club",
      name: "Campus Code Club",
      kind: "college",
      description:
        "From first commit to final project. A little competition for the next generation of builders.",
      members: ["yukikurosawa", "juniordev22"],
    },
  ]) {
    await sql`insert into leagues(id,name,description,kind) values(${league.id},${league.name},${league.description},${league.kind}) on conflict do nothing`;
    for (const login of league.members)
      await sql`insert into league_members(league_id,login) values(${league.id},${login}) on conflict do nothing`;
  }
  const [rating] =
    await sql`select id from ratings where login='yukikurosawa' order by created_at desc limit 1`;
  await sql`insert into challenges(id,rating_id) values('demo-rivalry',${rating.id}) on conflict do nothing`;
  const [rival] =
    await sql`select id from ratings where login='tpope' order by created_at desc limit 1`;
  await sql`insert into challenge_entries(challenge_id,login,rating_id) values('demo-rivalry','tpope',${rival.id}) on conflict do nothing`;
  await sql.end();
  const env = {
    ...process.env,
    DATABASE_URL: databaseUrl,
    AGENT_MODE: "mock",
    RANKING_PROVIDER: "anthropic",
    RMG_LOCAL_PREVIEW: "1",
    CRON_SECRET: "local-preview-queue",
    OPENAI_API_KEY: "",
    ANTHROPIC_API_KEY: "",
    GITHUB_TOKEN: "",
    UPSTASH_REDIS_REST_URL: "",
    UPSTASH_REDIS_REST_TOKEN: "",
    NEXT_PUBLIC_SUPABASE_URL: "",
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "",
    SUPABASE_SERVICE_ROLE_KEY: "",
    NEXT_PUBLIC_TURNSTILE_SITE_KEY: "",
    TURNSTILE_SECRET_KEY: "",
  };
  console.log(
    "Local preview: http://localhost:3000/play\nLocal PostgreSQL only; sample scoring enabled.",
  );
  const child = spawn(
    process.execPath,
    [
      "node_modules/next/dist/bin/next",
      "dev",
      "--hostname",
      "127.0.0.1",
      "--port",
      "3000",
    ],
    { cwd: root, env, stdio: "inherit" },
  );
  for (const signal of ["SIGINT", "SIGTERM"] as const)
    process.on(signal, () => child.kill(signal));
  child.on("exit", (code) => {
    process.exitCode = code ?? 0;
  });
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

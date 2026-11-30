import "server-only";
import { randomBytes } from "node:crypto";
import { sql } from "drizzle-orm";
import { db } from "@/lib/db/client";
import { rankPlayers, type Player, type League } from "./shared";

export class CommunityError extends Error {
  constructor(
    message: string,
    public status = 400,
    public code = "invalid",
  ) {
    super(message);
  }
}
const playerColumns = sql`u.display_login as login, u.avatar_url as avatar, r.score, r.tier,
  r.category_scores as categories, r.created_at::text as "ratedAt"`;

async function latest(
  login: string,
  database: Pick<ReturnType<typeof db>, "execute"> = db(),
) {
  const [r] = await database.execute<{ id: string; login: string }>(sql`
    select id, login from ratings where login=${login} order by created_at desc, id desc limit 1`);
  if (!r)
    throw new CommunityError(
      "This profile hasn’t been rated yet. Rate it once to continue.",
      409,
      "not_rated",
    );
  return r;
}

export async function createChallenge(login: string) {
  const rating = await latest(login);
  // Reuse the invite for this exact score snapshot.
  const [existing] = await db().execute<{ id: string }>(
    sql`select id from challenges where rating_id=${rating.id} limit 1`,
  );
  if (existing) return existing.id;
  const id = randomBytes(9).toString("hex");
  const [created] = await db().execute<{
    id: string;
  }>(sql`insert into challenges(id,rating_id) values(${id},${rating.id})
    on conflict(rating_id) do update set rating_id=excluded.rating_id returning id`);
  return created.id;
}

export async function getChallenge(id: string, opponent?: string) {
  const [row] = await db().execute<Player & { entryCount: number }>(sql`
    select ${playerColumns}, (select count(*)::int from challenge_entries where challenge_id=c.id) as "entryCount" from challenges c join ratings r on r.id=c.rating_id
    join users u on u.login=r.login where c.id=${id}`);
  if (!row) return null;
  const { entryCount, ...challenger } = row;
  const entries = await db().execute<Player>(sql`
    select ${playerColumns} from challenge_entries e join ratings r on r.id=e.rating_id
    join users u on u.login=r.login where e.challenge_id=${id} order by e.created_at desc,e.login limit 12`);
  // A shared result must remain reachable even after it falls off the recent list.
  if (
    opponent &&
    !entries.some((p) => p.login.toLowerCase() === opponent.toLowerCase())
  ) {
    const [selected] = await db()
      .execute<Player>(sql`select ${playerColumns} from challenge_entries e join ratings r on r.id=e.rating_id
      join users u on u.login=r.login where e.challenge_id=${id} and e.login=${opponent.toLowerCase()} limit 1`);
    if (selected) entries.push(selected);
  }
  return { id, challenger, entryCount, entries: Array.from(entries) };
}

export async function acceptChallenge(id: string, login: string) {
  const challenge = await getChallenge(id);
  if (!challenge) throw new CommunityError("Challenge not found.", 404);
  if (challenge.challenger.login.toLowerCase() === login)
    throw new CommunityError(
      "Pick a different profile to take on this challenge.",
    );
  const rating = await latest(login);
  await db()
    .execute(sql`insert into challenge_entries(challenge_id,login,rating_id)
    values(${id},${login},${rating.id}) on conflict(challenge_id,login) do nothing`);
}

export async function listLeagues() {
  return Array.from(
    await db().execute<League>(sql`
    select l.id,l.name,l.description,l.kind,count(m.login)::int as members
    from leagues l left join league_members m on m.league_id=l.id
    group by l.id order by count(m.login) desc,l.created_at desc limit 50`),
  );
}

export async function getLeague(id: string) {
  const [league] = await db().execute<League>(
    sql`select id,name,description,kind from leagues where id=${id}`,
  );
  if (!league) return null;
  const members = await db().execute<Player>(sql`
    select ${playerColumns} from league_members m join users u on u.login=m.login
    join lateral (select * from ratings where login=m.login order by created_at desc,id desc limit 1) r on true
    where m.league_id=${id}`);
  return { ...league, members: rankPlayers(Array.from(members)) };
}

export async function createLeague(input: {
  name: string;
  description: string;
  kind: string;
  login: string;
}) {
  await latest(input.login);
  const slug =
    input.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 40) || "league";
  const id = `${slug}-${randomBytes(4).toString("hex")}`;
  await db().transaction(async (tx) => {
    await tx.execute(
      sql`insert into leagues(id,name,description,kind) values(${id},${input.name},${input.description},${input.kind})`,
    );
    await tx.execute(
      sql`insert into league_members(league_id,login) values(${id},${input.login})`,
    );
  });
  return id;
}

export async function joinLeague(id: string, login: string) {
  await db().transaction(async (tx) => {
    const [league] = await tx.execute(
      sql`select id from leagues where id=${id} for update`,
    );
    if (!league) throw new CommunityError("League not found.", 404);
    const [existing] = await tx.execute(
      sql`select login from league_members where league_id=${id} and login=${login}`,
    );
    if (existing) return;
    const [row] = await tx.execute<{ n: number }>(
      sql`select count(*)::int as n from league_members where league_id=${id}`,
    );
    if (row.n >= 100)
      throw new CommunityError(
        "This league is full (100 profiles).",
        409,
        "full",
      );
    await latest(login, tx);
    await tx.execute(
      sql`insert into league_members(league_id,login) values(${id},${login}) on conflict do nothing`,
    );
  });
}

import { LeagueCrest } from "@/components/community/arcade-art";
import Link from "next/link";
import { notFound } from "next/navigation";
import { LeaderboardRow } from "@/components/leaderboard/row";
import type { Tier } from "@/lib/scoring/rubric";
import { CommunityShell } from "@/components/community/shell";
import { CopyLink, EntryForm } from "@/components/community/forms";
import { getLeague } from "@/lib/community/server";
export const dynamic = "force-dynamic";
type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ joined?: string }>;
};
export async function generateMetadata({ params }: Props) {
  const league = await getLeague((await params).id);
  return {
    title: `${league?.name || "League"} — RateMyGitHub`,
    description: league?.description,
  };
}
export default async function LeaguePage({ params, searchParams }: Props) {
  const { id } = await params;
  const { joined } = await searchParams;
  const league = await getLeague(id);
  if (!league) notFound();
  const selected = league.members.find(
    (p) => p.login.toLowerCase() === joined?.toLowerCase(),
  );
  const average = league.members.length
    ? league.members.reduce((s, p) => s + p.score, 0) / league.members.length
    : 0;
  return (
    <CommunityShell active="leagues">
      <div className="arena-breadcrumb">
        <Link href="/leagues">← All leagues</Link>
      </div>
      <section className="arena-league-banner">
        <div className="arena-league-identity">
          <LeagueCrest seed={league.id} />
          <div className="min-w-0">
            <span className="arena-eyebrow">COMMUNITY LEAGUE</span>
            <h1>{league.name}</h1>
            <p>
              {league.description ||
                "Add your GitHub profile and compare scores with the group."}
            </p>
          </div>
        </div>
        <CopyLink path={`/leagues/${id}`} />
      </section>
      <div className="arena-stat-strip">
        <div>
          <strong>
            {league.members.length}
            <small> / 100</small>
          </strong>
          <span>PROFILES</span>
        </div>
        <div>
          <strong>{average.toFixed(1)}</strong>
          <span>AVERAGE SCORE</span>
        </div>
        <div>
          <strong>{league.members[0]?.score.toFixed(1) || "—"}</strong>
          <span>SCORE TO BEAT</span>
        </div>
      </div>
      {selected && (
        <div className="arena-success" role="status">
          ✓ @{selected.login} is in this league · Rank #{selected.rank}
        </div>
      )}
      <div className="arena-league-layout">
        <section className="arena-panel arena-standings">
          <div className="arena-section-heading">
            <h2>The standings</h2>
            <span>Latest rating per profile</span>
          </div>
          <div className="arena-table-head">
            <span>RANK / DEVELOPER</span>
            <span>SCORE</span>
          </div>
          {league.members.length === 0 && (
            <p className="p-6">No profiles yet. Add the first one.</p>
          )}
          {league.members.map((p) => (
            <div
              className={
                selected?.login === p.login ? "arena-standing-selected" : ""
              }
              key={p.login}
            >
              <LeaderboardRow
                rank={p.rank}
                login={p.login}
                avatar={p.avatar || `https://github.com/${p.login}.png`}
                score={p.score}
                tier={p.tier as Tier}
              />
            </div>
          ))}
        </section>
        <aside>
          <section className="arena-panel arena-join-card">
            <h2>{selected ? "Profile added" : "Join this league"}</h2>
            {selected ? (
              <>
                <p>
                  @{selected.login} is ranked #{selected.rank}. Share the league
                  link to invite your friends.
                </p>
                <CopyLink path={`/leagues/${id}`} primary />
                <details className="arena-optional">
                  <summary>Add another profile</summary>
                  <EntryForm
                    key={selected.login}
                    endpoint={`/api/leagues/${id}`}
                    button="Add profile"
                  />
                </details>
              </>
            ) : league.members.length >= 100 ? (
              <p>This league is full. You can still explore the leaderboard.</p>
            ) : (
              <>
                <p>
                  Enter your username to find your place on the leaderboard.
                </p>
                <EntryForm
                  endpoint={`/api/leagues/${id}`}
                  button="Join league"
                />
                <p className="arena-fine">
                  We’ll use your latest rating. New profiles can get rated here.
                </p>
              </>
            )}
          </section>
          <p className="arena-fine arena-league-note">
            Open to public profiles. Account ownership and group membership
            aren’t verified.
          </p>
        </aside>
      </div>
    </CommunityShell>
  );
}

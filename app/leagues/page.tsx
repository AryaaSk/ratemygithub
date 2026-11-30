import { ArcadeArt, LeagueCrest } from "@/components/community/arcade-art";
import Link from "next/link";
import { CommunityShell } from "@/components/community/shell";
import { listLeagues } from "@/lib/community/server";
export const dynamic = "force-dynamic";
export const metadata = { title: "Community leagues — RateMyGitHub" };
export default async function LeaguesPage() {
  const leagues = await listLeagues();
  return (
    <CommunityShell active="leagues">
      <section className="arena-panel arena-main-card arena-illustrated-panel">
        <div className="arena-title arena-title-illustrated">
          <div>
            <span className="arena-kicker">YOUR GROUP. YOUR HIGH SCORES.</span>
            <h1>Community leagues</h1>
            <p>
              Your group’s own GitHub leaderboard. Join one below or create a
              league and share the link.
            </p>
          </div>
          <ArcadeArt kind="league" />
        </div>
        <Link className="arena-button" href="/leagues/new">
          Create a league →
        </Link>
      </section>
      <div className="arena-section-heading">
        <h2>Find a league</h2>
        <span>
          {leagues.length} {leagues.length === 1 ? "league" : "leagues"}
        </span>
      </div>
      <div className="arena-panel arena-league-list">
        {leagues.length === 0 && (
          <div className="arena-empty-state">
            <h2>No leagues yet</h2>
            <p>Create the first one and invite your group.</p>
          </div>
        )}
        {leagues.map((league) => (
          <Link
            href={`/leagues/${league.id}`}
            className="arena-league-row"
            key={league.id}
          >
            <LeagueCrest seed={league.id} />
            <div>
              <h3>{league.name}</h3>
              {league.description && <p>{league.description}</p>}
            </div>
            <span>
              {league.members}
              <small>{league.members === 1 ? "PROFILE" : "PROFILES"}</small>
            </span>
            <span className="arena-row-arrow" aria-hidden="true">
              →
            </span>
          </Link>
        ))}
      </div>
    </CommunityShell>
  );
}

import { PixelCrown, ArcadeArt } from "@/components/community/arcade-art";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowUpRight } from "lucide-react";
import { TierMedal } from "@/components/arcade/tier-medal";
import type { Tier } from "@/lib/scoring/rubric";
import { CommunityShell } from "@/components/community/shell";
import { CopyLink, EntryForm } from "@/components/community/forms";
import { Avatar } from "@/components/arcade/avatar";
import { getChallenge } from "@/lib/community/server";
import { comparePlayers, type Player } from "@/lib/community/shared";
import { CATEGORIES } from "@/lib/scoring/rubric";
export const dynamic = "force-dynamic";
type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ opponent?: string }>;
};
export async function generateMetadata({ params, searchParams }: Props) {
  const { id } = await params;
  const { opponent } = await searchParams;
  const c = await getChallenge(id, opponent);
  const rival = c?.entries.find(
    (p) => p.login.toLowerCase() === opponent?.toLowerCase(),
  );
  const title = c
    ? rival
      ? `${c.challenger.login} vs ${rival.login} — RateMyGitHub`
      : `Can you beat ${c.challenger.login}’s ${c.challenger.score.toFixed(1)}?`
    : "Challenge not found";
  return {
    title,
    description:
      "Six categories. One friendly rivalry. Take the GitHub challenge.",
    openGraph: {
      images: [
        `/api/challenges/${id}/og${rival ? `?opponent=${encodeURIComponent(rival.login)}` : ""}`,
      ],
    },
    twitter: { card: "summary_large_image" as const },
  };
}
function PlayerCard({
  player,
  side,
  winner,
}: {
  player: Player;
  side: "challenger" | "opponent";
  winner: boolean;
}) {
  return (
    <div
      className={`arena-player arena-player-${side} ${winner ? "arena-player-victor" : ""}`}
    >
      <span className={`arena-tag ${winner ? "arena-winner" : ""}`}>
        {winner ? (
          <>
            <PixelCrown /> WINNER
          </>
        ) : side === "challenger" ? (
          "CHALLENGER"
        ) : (
          "CONTENDER"
        )}
      </span>
      <Avatar
        src={player.avatar || `https://github.com/${player.login}.png`}
        size={64}
      />
      <Link className="arena-player-name" href={`/u/${player.login}`}>
        @{player.login} <ArrowUpRight size={15} />
      </Link>
      <div className="arena-player-score">
        {player.score.toFixed(1)}
        <span>/100</span>
      </div>
      <span className="arena-tier">
        <TierMedal tier={player.tier as Tier} size={24} /> {player.tier} TIER
      </span>
    </div>
  );
}
export default async function ChallengePage({ params, searchParams }: Props) {
  const { id } = await params;
  const { opponent } = await searchParams;
  const c = await getChallenge(id, opponent);
  if (!c) notFound();
  const rival = c.entries.find(
    (p) => p.login.toLowerCase() === opponent?.toLowerCase(),
  );
  const result = rival ? comparePlayers(c.challenger, rival) : null;
  const sharePath = `/challenges/${id}${rival ? `?opponent=${encodeURIComponent(rival.login)}` : ""}`;
  return (
    <CommunityShell active="challenge">
      <div className="arena-breadcrumb">
        <Link href="/play">← Challenges</Link> / Open challenge
      </div>
      <section className="arena-challenge-heading arena-title-illustrated">
        <div>
          <h1>{result ? "Challenge results" : "Beat my GitHub"}</h1>
          <p>
            {result
              ? result.winner
                ? `@${result.winner} wins by ${Math.abs(result.delta).toFixed(1)} points.`
                : "It’s a tie. Both profiles have the same overall score."
              : `Can you beat @${c.challenger.login}’s ${c.challenger.score.toFixed(1)}? Enter your username to compare.`}
          </p>
        </div>
        <ArcadeArt kind={result ? "league" : "duel"} />
      </section>
      {!result && (
        <div className="arena-invite-bar">
          <span>Share this challenge with a friend.</span>
          <CopyLink path={`/challenges/${id}`} label="Copy challenge link" />
        </div>
      )}
      <section
        className={`arena-matchup ${result ? "" : "arena-matchup-invite"}`}
      >
        <PlayerCard
          player={c.challenger}
          side="challenger"
          winner={result?.winner === c.challenger.login}
        />
        <span className="arena-vs" aria-label="versus">
          VS
        </span>
        {rival ? (
          <PlayerCard
            player={rival}
            side="opponent"
            winner={result?.winner === rival.login}
          />
        ) : (
          <div className="arena-player arena-empty-player">
            <span className="arena-tag">YOUR SCORE</span>
            <div
              className="arena-player-score arena-unknown-score"
              aria-hidden="true"
            >
              ?
            </div>
            <EntryForm
              endpoint={`/api/challenges/${id}`}
              button="Compare scores"
              label="Your GitHub username"
            />
            <p className="arena-fine">We’ll use your latest rating.</p>
          </div>
        )}
      </section>
      {result ? (
        <>
          <div className="arena-result-actions">
            <CopyLink path={sharePath} label="Copy result link" primary />
            <EntryForm
              endpoint="/api/challenges"
              initialLogin={rival!.login}
              button="Create my challenge"
              compact
              secondary
            />
          </div>
          <section className="arena-panel arena-breakdown">
            <div className="arena-section-heading">
              <h2>Category breakdown</h2>
              <span>Higher scores win</span>
            </div>
            <div className="arena-comparison-head">
              <span>@{c.challenger.login}</span>
              <span>@{rival!.login}</span>
            </div>
            {result.categories.map((cat) => (
              <div className="arena-category-row" key={cat.key}>
                <strong
                  className={cat.a > cat.b ? "arena-category-winner" : ""}
                >
                  {cat.a}
                </strong>
                <div className="arena-category-bars">
                  <span>
                    {cat.label}
                    {cat.a === cat.b && <small> · TIE</small>}
                  </span>
                  <div className="arena-bar-pair">
                    <div>
                      <i style={{ width: `${cat.a}%` }} />
                    </div>
                    <div>
                      <i style={{ width: `${cat.b}%` }} />
                    </div>
                  </div>
                </div>
                <strong
                  className={cat.b > cat.a ? "arena-category-winner" : ""}
                >
                  {cat.b}
                </strong>
              </div>
            ))}
          </section>
        </>
      ) : (
        <details className="arena-panel arena-target-card">
          <summary>View @{c.challenger.login}’s category scores</summary>
          {CATEGORIES.map((cat) => (
            <div className="arena-target-row" key={cat.key}>
              <span>{cat.label}</span>
              <strong>{c.challenger.categories[cat.key]}</strong>
            </div>
          ))}
        </details>
      )}
      <p className="arena-fine arena-snapshot-note">
        Each challenge keeps the scores used when profiles entered. Later
        ratings won’t change this result.
      </p>
      {result && (
        <section className="arena-panel arena-rematch">
          <div>
            <h2>Try another profile</h2>
          </div>
          <EntryForm
            endpoint={`/api/challenges/${id}`}
            button="Compare scores"
            compact
          />
        </section>
      )}
      {c.entries.length > 0 && (
        <section className="arena-recent">
          <div className="arena-section-heading">
            <h2>Recent challengers</h2>
            <span>
              {c.entryCount} {c.entryCount === 1 ? "profile" : "profiles"}
            </span>
          </div>
          <div className="arena-contenders">
            {c.entries.slice(0, 12).map((p) => (
              <Link
                key={p.login}
                href={`/challenges/${id}?opponent=${encodeURIComponent(p.login)}`}
              >
                <Avatar
                  src={p.avatar || `https://github.com/${p.login}.png`}
                  size={28}
                />
                <span>{p.login}</span>
                <strong>{p.score.toFixed(1)}</strong>
                <ArrowUpRight size={14} />
              </Link>
            ))}
          </div>
        </section>
      )}
    </CommunityShell>
  );
}

import Link from "next/link";
import type { ReactNode } from "react";
export function CommunityShell({
  children,
  active,
}: {
  children: ReactNode;
  active: "play" | "leagues" | "challenge";
}) {
  return (
    <div className="arena-shell">
      <header className="arena-nav">
        <Link href="/" className="arena-brand">
          RateMyGithub.com
        </Link>
        <Link href="/style" className="arena-style-link">
          Style
        </Link>
      </header>
      <nav className="arena-tabs" aria-label="Main navigation">
        <Link href="/">Leaderboard</Link>
        <Link
          aria-current={
            active === "play" || active === "challenge" ? "page" : undefined
          }
          href="/play"
        >
          Challenges
        </Link>
        <Link
          aria-current={active === "leagues" ? "page" : undefined}
          href="/leagues"
        >
          Leagues
        </Link>
      </nav>
      <main>{children}</main>
      <footer className="arena-footer">
        <span>PUBLIC GITHUB PROFILES ONLY</span>
        <Link href="/">← Back to leaderboard</Link>
      </footer>
    </div>
  );
}
export function CommunityPromo() {
  return (
    <div className="arena-promo">
      <div>
        <h2>Play with friends</h2>
        <p>Compare scores or build a group leaderboard.</p>
      </div>
      <div className="flex flex-wrap gap-4">
        <Link className="arena-mini-link" href="/play">
          Challenge a friend →
        </Link>
        <Link className="arena-mini-link" href="/leagues">
          Leagues →
        </Link>
      </div>
    </div>
  );
}

import { ArcadeArt } from "@/components/community/arcade-art";
import Link from "next/link";
import { CommunityShell } from "@/components/community/shell";
import { EntryForm } from "@/components/community/forms";
export const metadata = { title: "Create a league — RateMyGitHub" };
export default function NewLeaguePage() {
  return (
    <CommunityShell active="leagues">
      <div className="arena-breadcrumb">
        <Link href="/leagues">← All leagues</Link>
      </div>
      <section className="arena-panel arena-main-card arena-illustrated-panel">
        <div className="arena-title arena-title-illustrated">
          <div>
            <span className="arena-kicker">YOUR GROUP. YOUR HIGH SCORES.</span>
            <h1>Create a league</h1>
            <p>
              A shared leaderboard for your group. Name it, add your profile,
              then invite your friends.
            </p>
          </div>
          <ArcadeArt kind="league" />
        </div>
        <EntryForm
          endpoint="/api/leagues"
          button="Create league"
          label="Your GitHub username"
          league
        />
        <p className="arena-fine">
          Your profile is added first. Anyone with the link can add a public
          profile, up to 100 total. Account ownership isn’t verified.
        </p>
      </section>
    </CommunityShell>
  );
}

import { ArcadeArt } from "@/components/community/arcade-art";
import Link from "next/link";
import { CommunityShell } from "@/components/community/shell";
import { EntryForm } from "@/components/community/forms";

export const metadata = { title: "Challenge a friend — RateMyGitHub" };
export default function PlayPage() {
  return (
    <CommunityShell active="play">
      <section className="arena-panel arena-main-card arena-illustrated-panel">
        <div className="arena-title arena-title-illustrated">
          <div>
            <span className="arena-kicker">1 VS 1 · FRIENDLY RIVALRY</span>
            <h1>Challenge a friend</h1>
            <p>Share your GitHub score. See if a friend can beat it.</p>
          </div>
          <ArcadeArt kind="duel" />
        </div>
        <EntryForm
          endpoint="/api/challenges"
          button="Create challenge link"
          label="Your GitHub username"
        />
        <p className="arena-fine">
          We’ll use your latest rating. If you don’t have one, you can get rated
          here.
        </p>
      </section>
      <ol className="arena-steps" aria-label="How challenges work">
        <li>
          <span>01</span>
          <div>
            <h2>Create your link</h2>
            <p>Enter your GitHub username.</p>
          </div>
        </li>
        <li>
          <span>02</span>
          <div>
            <h2>Send it to a friend</h2>
            <p>They enter their username too.</p>
          </div>
        </li>
        <li>
          <span>03</span>
          <div>
            <h2>Compare your scores</h2>
            <p>See the winner and six categories.</p>
          </div>
        </li>
      </ol>
      <section className="arena-panel arena-promo">
        <div>
          <h2>Bring the whole group</h2>
          <p>Create a league for your friends, college, or community.</p>
        </div>
        <Link className="arena-button arena-button-light" href="/leagues">
          Explore leagues →
        </Link>
      </section>
    </CommunityShell>
  );
}

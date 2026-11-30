import { ImageResponse } from "next/og";
import { getChallenge } from "@/lib/community/server";
export const runtime = "nodejs";
export async function GET(
  req: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  const opponent = new URL(req.url).searchParams.get("opponent") ?? undefined;
  const challenge = await getChallenge((await ctx.params).id, opponent);
  if (!challenge) return new Response("Not found", { status: 404 });
  const rival = challenge.entries.find(
    (p) => p.login.toLowerCase() === opponent?.toLowerCase(),
  );
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          background: "#f5eedc",
          color: "#1a1a1e",
          fontFamily: "monospace",
          display: "flex",
          flexDirection: "column",
          padding: 55,
          border: "12px solid #1a1a1e",
        }}
      >
        <div
          style={{
            fontSize: 25,
            display: "flex",
            justifyContent: "space-between",
          }}
        >
          <span>RateMyGithub.com</span>
          <span>CHALLENGE ACCEPTED?</span>
        </div>
        <div style={{ fontSize: 58, fontWeight: 800, marginTop: 48 }}>
          {rival ? "LET THE CODE TALK." : "THINK YOU CAN BEAT ME?"}
        </div>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            marginTop: 50,
          }}
        >
          <div style={{ display: "flex", flexDirection: "column", width: 430 }}>
            <span style={{ fontSize: 29 }}>{challenge.challenger.login}</span>
            <span style={{ fontSize: 100, color: "#2e7bff" }}>
              {challenge.challenger.score.toFixed(1)}
            </span>
          </div>
          <span style={{ fontSize: 42 }}>VS</span>
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              width: 430,
              alignItems: "flex-end",
            }}
          >
            <span style={{ fontSize: 29 }}>
              {rival?.login || "YOUR GITHUB"}
            </span>
            <span style={{ fontSize: 100, color: "#ff2e4c" }}>
              {rival?.score.toFixed(1) || "???"}
            </span>
          </div>
        </div>
        <div style={{ fontSize: 24, marginTop: "auto" }}>
          Six categories. One friendly rivalry. Take the challenge →
        </div>
      </div>
    ),
    { width: 1200, height: 630 },
  );
}

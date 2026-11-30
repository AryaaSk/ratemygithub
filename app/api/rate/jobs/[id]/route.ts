import { NextResponse } from "next/server";
import { ratingStatus } from "@/lib/rating/store";
export const dynamic = "force-dynamic";
export async function GET(
  _req: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  const { id } = await ctx.params;
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)
  )
    return NextResponse.json(
      { error: "Invalid rating request." },
      { status: 400 },
    );
  try {
    const state = await ratingStatus(id);
    return state
      ? NextResponse.json(state, { headers: { "Cache-Control": "no-store" } })
      : NextResponse.json(
          { error: "Rating request not found." },
          { status: 404 },
        );
  } catch {
    return NextResponse.json(
      { error: "Status temporarily unavailable." },
      { status: 503 },
    );
  }
}

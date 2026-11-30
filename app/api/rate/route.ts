import { after, NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { loginSchema } from "@/lib/community/shared";
import { consumeBudget } from "@/lib/protection/server";
import {
  readLimitedJson,
  requestIp,
  RequestError,
} from "@/lib/protection/http";
import { verifyTurnstile } from "@/lib/turnstile";
import { resolveActiveReferralVisit } from "@/lib/referrals/server";
import { REFERRAL_COOKIE_NAME } from "@/lib/referrals/shared";
import { savedRating, enqueueRating, ratingStatus } from "@/lib/rating/store";
export const runtime = "nodejs";
export const maxDuration = 300;
const Body = z.object({
  login: loginSchema,
  email: z.string().email().max(254).optional().or(z.literal("")),
  refresh: z.boolean().default(false),
  turnstileToken: z.string().optional(),
});
export async function POST(req: NextRequest) {
  try {
    const parsed = Body.safeParse(await readLimitedJson(req));
    if (!parsed.success)
      throw new RequestError(parsed.error.issues[0].message, 400, "invalid");
    const input = parsed.data;
    // Read-only fast path: no GitHub calls, quota checks, or new scoring jobs.
    const saved = await savedRating(input.login);
    if (
      saved &&
      (!input.refresh || Date.now() - Date.parse(saved.ratedAt) < 86400000)
    )
      return NextResponse.json(saved);
    const ip = requestIp(req);
    await consumeBudget("rating:attempts", ip, 30, 3600);
    const bot = await verifyTurnstile(input.turnstileToken || null, ip);
    if (!bot.ok)
      throw new RequestError(
        "Bot check failed. Please refresh and try again.",
        400,
        "turnstile",
      );
    let referralVisitId: string | null = null;
    try {
      referralVisitId = await resolveActiveReferralVisit(
        req.cookies.get(REFERRAL_COOKIE_NAME)?.value,
      );
    } catch {
      console.warn("[queue] referral attribution unavailable");
    }
    const result = await enqueueRating({
      login: input.login,
      ip,
      email: input.email,
      referralVisitId,
      refresh: input.refresh,
    });
    if (result.status === "done") return NextResponse.json(result);
    after(async () => {
      const { dispatchRatingQueue } = await import("@/lib/rating/dispatch");
      await dispatchRatingQueue(1);
    });
    const state = await ratingStatus(result.jobId);
    if (req.headers.get("x-rating-queue") !== "1")
      return NextResponse.json(
        {
          ...state,
          error:
            "Your rating is queued. Refresh this page and enter your username again to track it.",
          code: "queued",
        },
        { status: 503, headers: { "Retry-After": "5" } },
      );
    return NextResponse.json(state, {
      status: 202,
      headers: { "Cache-Control": "no-store", "Retry-After": "5" },
    });
  } catch (error) {
    if (error instanceof RequestError)
      return NextResponse.json(
        { error: error.message, code: error.code },
        {
          status: error.status,
          headers: error.retryAfter
            ? { "Retry-After": String(error.retryAfter) }
            : {},
        },
      );
    console.error("[queue] submission failed", error);
    return NextResponse.json(
      {
        error:
          "The rating service is temporarily unavailable. Please try again shortly.",
        code: "unavailable",
      },
      { status: 503 },
    );
  }
}

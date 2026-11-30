import { consumeBudget } from "@/lib/protection/server";
import {
  RequestError,
  readLimitedJson,
  requestIp,
} from "@/lib/protection/http";
import { NextResponse } from "next/server";
import { z } from "zod";
import { CommunityError } from "./server";

export async function communityPost<T>(
  req: Request,
  schema: z.ZodType<T>,
  action: (input: T) => Promise<string>,
) {
  try {
    const origin = req.headers.get("origin");
    if (origin && origin !== new URL(req.url).origin)
      throw new CommunityError("Please submit from this site.", 403);
    const client = requestIp(req);
    await consumeBudget("community:write", client, 60, 3600);
    const json = await readLimitedJson(req);
    const parsed = schema.safeParse(json);
    if (!parsed.success)
      throw new CommunityError(
        parsed.error.issues[0]?.message || "Invalid input.",
      );
    if (new URL(req.url).pathname.replace(/\/$/, "") === "/api/leagues") {
      await consumeBudget("community:create-league", client, 5, 3600);
    }
    const path = await action(parsed.data);
    return NextResponse.json({ path });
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
    if (error instanceof CommunityError)
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.status },
      );
    console.error("[community]", error);
    return NextResponse.json(
      { error: "Couldn’t save that. Please try again." },
      { status: 503 },
    );
  }
}

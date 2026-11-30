import { profileInput } from "@/lib/community/shared";
import { joinLeague } from "@/lib/community/server";
import { communityPost } from "@/lib/community/http";
export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  const { id } = await ctx.params;
  return communityPost(req, profileInput, async ({ login }) => {
    await joinLeague(id, login);
    return `/leagues/${encodeURIComponent(id)}?joined=${encodeURIComponent(login)}`;
  });
}

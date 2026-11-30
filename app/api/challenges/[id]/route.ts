import { profileInput } from "@/lib/community/shared";
import { acceptChallenge } from "@/lib/community/server";
import { communityPost } from "@/lib/community/http";
export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  const { id } = await ctx.params;
  return communityPost(req, profileInput, async ({ login }) => {
    await acceptChallenge(id, login);
    return `/challenges/${encodeURIComponent(id)}?opponent=${encodeURIComponent(login)}`;
  });
}

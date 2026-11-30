import { profileInput } from "@/lib/community/shared";
import { createChallenge } from "@/lib/community/server";
import { communityPost } from "@/lib/community/http";
export async function POST(req: Request) {
  return communityPost(
    req,
    profileInput,
    async ({ login }) => `/challenges/${await createChallenge(login)}`,
  );
}

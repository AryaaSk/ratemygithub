import { leagueInput } from "@/lib/community/shared";
import { createLeague } from "@/lib/community/server";
import { communityPost } from "@/lib/community/http";
export async function POST(req: Request) {
  return communityPost(
    req,
    leagueInput,
    async (input) =>
      `/leagues/${await createLeague(input)}?joined=${input.login}`,
  );
}

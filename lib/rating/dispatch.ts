import "server-only";
import { revalidatePath } from "next/cache";
import { processRatingQueue } from "./worker";
export async function dispatchRatingQueue(limit = 1) {
  const result = await processRatingQueue(limit);
  for (const login of result.logins || []) {
    revalidatePath(`/u/${login}`);
    revalidatePath(`/u/${login.toLowerCase()}`);
  }
  if (result.logins?.length) revalidatePath("/");
  return result;
}

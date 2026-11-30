"use client";
import type { JobStatus, DoneRating } from "./store";
export type WaitingRating = Extract<
  JobStatus,
  { status: "queued" | "running" | "failed" }
>;
export async function requestRating(
  input: { login: string; email?: string; refresh?: boolean },
  onStatus: (state: WaitingRating) => void,
): Promise<DoneRating> {
  const response = await fetch("/api/rate", {
    method: "POST",
    headers: { "content-type": "application/json", "x-rating-queue": "1" },
    body: JSON.stringify(input),
  });
  let state = await response.json();
  if (!response.ok)
    throw new Error(
      state.error || "Couldn’t submit your rating. Please try again.",
    );
  let failures = 0;
  while (state.status !== "done") {
    if (state.status === "failed")
      throw new Error(state.message || "Scoring failed. Please try again.");
    if (!state.jobId)
      throw new Error(
        "The server returned an incomplete rating status. Please try again.",
      );
    onStatus(state);
    const retryAt = state.retryAt ? Date.parse(state.retryAt) : 0;
    await new Promise((resolve) =>
      setTimeout(
        resolve,
        state.status === "running"
          ? 3000
          : retryAt > Date.now() + 60000
            ? 15000
            : 5000,
      ),
    );
    try {
      const poll = await fetch(`/api/rate/jobs/${state.jobId}`, {
        cache: "no-store",
      });
      if (!poll.ok) throw new Error("Status temporarily unavailable");
      state = await poll.json();
      failures = 0;
    } catch {
      failures++;
      if (failures >= 5)
        throw new Error(
          "Connection interrupted. Your rating is still queued. Enter your username again to reconnect.",
        );
    }
  }
  return state as DoneRating;
}

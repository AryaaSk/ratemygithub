"use client";
import type { JobStatus, DoneRating } from "./store";
export type WaitingRating = Extract<
  JobStatus,
  { status: "queued" | "running" | "failed" }
>;

const UNAVAILABLE = "The rating service is taking too long to respond. Please try again shortly.";
class ResponseError extends Error {
  constructor(message: string, readonly retryable: boolean) {
    super(message);
  }
}

async function readStatus(response: Response): Promise<JobStatus> {
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    throw new ResponseError(
      typeof body?.error === "string" ? body.error : UNAVAILABLE,
      response.status >= 500 || response.status === 408,
    );
  }
  if (!body || !["done", "queued", "running", "failed"].includes(body.status)) {
    throw new ResponseError(UNAVAILABLE, true);
  }
  if (body.status === "done" && typeof body.login !== "string") {
    throw new ResponseError(UNAVAILABLE, true);
  }
  return body as JobStatus;
}

export async function requestRating(
  input: { login: string; email?: string; refresh?: boolean },
  onStatus: (state: WaitingRating) => void,
): Promise<DoneRating> {
  let state: JobStatus | undefined;
  // Reconnecting uses the same login: the server returns its saved result or
  // existing job, including when a submission succeeded but its response was lost.
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await fetch("/api/rate", {
        method: "POST",
        headers: { "content-type": "application/json", "x-rating-queue": "1" },
        body: JSON.stringify(input),
        signal: AbortSignal.timeout(20_000),
      });
      state = await readStatus(response);
      break;
    } catch (error) {
      if (error instanceof ResponseError && !error.retryable) throw error;
      if (attempt === 1) throw new Error(UNAVAILABLE);
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
  if (!state) throw new Error(UNAVAILABLE);
  let failures = 0;
  while (state.status !== "done") {
    if (state.status === "failed")
      throw new Error(state.message || "Scoring failed. Please try again.");
    if (!state.jobId)
      throw new Error("Couldn’t reconnect to your rating. Please enter your username again.");
    onStatus(state);
    const retryAt = state.retryAt ? Date.parse(state.retryAt) : 0;
    const delay = state.status === "running" ? 3000 : retryAt > Date.now() + 60000 ? 15000 : 5000;
    await new Promise((resolve) => setTimeout(resolve, delay));
    try {
      const poll = await fetch(`/api/rate/jobs/${state.jobId}`, {
        cache: "no-store",
        signal: AbortSignal.timeout(10_000),
      });
      state = await readStatus(poll);
      failures = 0;
    } catch {
      failures++;
      if (failures >= 5)
        throw new Error("Connection interrupted. Your request may still be processing. Enter your username again to reconnect.");
    }
  }
  return state;
}

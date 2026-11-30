"use client";
import type { WaitingRating } from "@/lib/rating/client";
export function QueueNotice({ state }: { state: WaitingRating }) {
  return (
    <div
      className="pixel-border-sm bg-arcade-cream dark:bg-arcade-dark px-4 py-3 space-y-2"
      role="status"
      aria-live="polite"
    >
      <p className="font-pixel text-[10px] uppercase leading-relaxed">
        {state.status === "running"
          ? "Rating your GitHub…"
          : `In the queue${state.position ? ` · #${state.position}` : ""}`}
      </p>
      <p className="text-sm leading-relaxed">{state.message}</p>
      {state.retryAt && (
        <p className="text-xs opacity-70">
          Next capacity check after{" "}
          {new Date(state.retryAt).toLocaleTimeString([], {
            hour: "2-digit",
            minute: "2-digit",
            timeZoneName: "short",
          })}
          .
        </p>
      )}
      <p className="text-xs opacity-60">
        You can close this tab. Your rating will still finish. Enter your
        username again to check it.
      </p>
    </div>
  );
}

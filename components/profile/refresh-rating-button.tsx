"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { PixelButton } from "@/components/arcade/pixel-button";
import { QueueNotice } from "@/components/forms/queue-notice";
import { requestRating, type WaitingRating } from "@/lib/rating/client";
export function RefreshRatingButton({
  login,
  ratedAt,
}: {
  login: string;
  ratedAt: string;
}) {
  const router = useRouter();
  const [checkedAt] = useState(Date.now);
  const canRefresh = checkedAt - Date.parse(ratedAt) >= 86400000;
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<WaitingRating | null>(null);
  const [error, setError] = useState("");
  async function refresh() {
    setBusy(true);
    setError("");
    try {
      await requestRating({ login, refresh: true }, setStatus);
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Please try again.");
    } finally {
      setBusy(false);
      setStatus(null);
    }
  }
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <PixelButton
          size="sm"
          variant="ghost"
          disabled={!canRefresh || busy}
          onClick={refresh}
        >
          {busy ? "Rating requested…" : "Update rating"}
        </PixelButton>
        <span className="text-xs opacity-60">
          {canRefresh
            ? "Run a fresh analysis of your public code."
            : "A fresh analysis is available once every 24 hours."}
        </span>
      </div>
      {status && <QueueNotice state={status} />}{" "}
      {error && (
        <p role="alert" className="text-sm text-arcade-red">
          {error}
        </p>
      )}
    </div>
  );
}

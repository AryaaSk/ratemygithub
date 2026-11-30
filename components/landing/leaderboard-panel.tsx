"use client";

import { useEffect, useRef, useState } from "react";
import { TabStrip, type TabKey } from "@/components/leaderboard/tab-strip";
import { LeaderboardRow } from "@/components/leaderboard/row";
import type { LeaderboardPage } from "@/lib/leaderboard";
import { supabaseBrowser } from "@/lib/supabase-browser";

export function LeaderboardPanel({ initialTop }: { initialTop: LeaderboardPage }) {
  const [view, setView] = useState({ kind: "top" as TabKey, data: initialTop });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [hasUpdates, setHasUpdates] = useState(false);
  const request = useRef<AbortController | null>(null);
  const retry = useRef({ kind: "top" as TabKey, page: 1 });
  const section = useRef<HTMLElement>(null);

  useEffect(() => {
    const sb = supabaseBrowser();
    const channel = sb?.channel("ratings-feed").on(
      "postgres_changes",
      { event: "INSERT", schema: "public", table: "ratings" },
      // Keep the current page stable. A burst of ratings costs no list fetches.
      () => setHasUpdates(true),
    ).subscribe();
    return () => {
      request.current?.abort();
      if (sb && channel) void sb.removeChannel(channel);
    };
  }, []);

  async function load(kind: TabKey, page: number, scroll = true) {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    retry.current = { kind, page };
    setLoading(true);
    setError(false);
    setHasUpdates(false);
    const timeout = setTimeout(() => controller.abort(), 15_000);
    try {
      const response = await fetch(`/api/leaderboard?kind=${kind}&page=${page}`, {
        signal: controller.signal,
      });
      if (!response.ok) throw new Error("Leaderboard unavailable");
      const data: LeaderboardPage = await response.json();
      if (request.current !== controller) return;
      setView({ kind, data });
      if (scroll) section.current?.scrollIntoView({ block: "start" });
    } catch {
      if (request.current === controller) setError(true);
    } finally {
      clearTimeout(timeout);
      if (request.current === controller) setLoading(false);
    }
  }

  const { kind, data } = view;
  const { rows, page, pageSize, total } = data;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const start = (page - 1) * pageSize;
  const buttonClass = "px-3 py-3 font-pixel text-[9px] uppercase tracking-widest hover:text-arcade-red disabled:opacity-30 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-arcade-blue";
  const pagination = (
    <nav aria-label="Leaderboard pages" className="flex items-center justify-between gap-2">
      <button type="button" className={buttonClass} disabled={loading || page <= 1} onClick={() => void load(kind, page - 1)}>
        ← Prev
      </button>
      <span className="font-pixel text-[9px] text-center opacity-60">Page {page} / {pages}</span>
      <button type="button" className={buttonClass} disabled={loading || page >= pages} onClick={() => void load(kind, page + 1)}>
        Next →
      </button>
    </nav>
  );

  return (
    <section ref={section} className="space-y-3 scroll-mt-6" aria-label="GitHub leaderboard">
      <TabStrip value={kind} onChange={(next) => void load(next, next === kind ? page : 1)} />
      <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs opacity-70" aria-live="polite">
        <span>{loading ? "Loading scores…" : total === 0 ? "No rated profiles yet" : kind === "top" ? `Showing ${start + 1}–${start + rows.length} of ${total.toLocaleString()} profiles` : `Lowest ${rows.length} scores · ${total.toLocaleString()} profiles rated`}</span>
        {hasUpdates && !loading && (
          <button type="button" onClick={() => void load(kind, page, false)} className="text-arcade-blue underline underline-offset-4">New ratings · Refresh</button>
        )}
      </div>
      {error && (
        <p role="alert" className="text-sm text-arcade-red">
          Couldn’t load scores. Your current page is still here.{" "}
          <button type="button" className="underline underline-offset-4" onClick={() => void load(retry.current.kind, retry.current.page)}>Try again</button>
        </p>
      )}
      {kind === "top" && pages > 1 && pagination}
      <div aria-busy={loading} className="pixel-border bg-arcade-cream dark:bg-arcade-dark-soft">
        {rows.length === 0 ? (
          <p className="p-6 text-center font-pixel text-[10px] uppercase tracking-widest opacity-50">
            {kind === "shame" ? "No spectators yet." : "No ratings yet. Be first."}
          </p>
        ) : rows.map((row, i) => (
          <LeaderboardRow key={`${kind}-${row.login}`} rank={kind === "shame" ? total - i : start + i + 1}
            login={row.login} avatar={row.avatarUrl ?? `https://github.com/${row.login}.png`}
            score={row.score} tier={row.tier} />
        ))}
      </div>
      {kind === "top" && pages > 1 && pagination}
    </section>
  );
}

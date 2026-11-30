"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { CommunityPromo } from "@/components/community/shell";
import { TabStrip, type TabKey } from "@/components/leaderboard/tab-strip";
import { LeaderboardRow } from "@/components/leaderboard/row";
import { normalizeLeaderboardLogin, type LeaderboardPage } from "@/lib/leaderboard";
import { supabaseBrowser } from "@/lib/supabase-browser";

export function LeaderboardPanel({ initialTop, sidebar }: { initialTop: LeaderboardPage; sidebar?: ReactNode }) {
  const [view, setView] = useState({ kind: "top" as TabKey, data: initialTop });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<{ message: string; retry: boolean } | null>(null);
  const [search, setSearch] = useState("");
  const [hasUpdates, setHasUpdates] = useState(false);
  const request = useRef<AbortController | null>(null);
  const retry = useRef<{ kind: TabKey; page: number; login?: string }>({ kind: "top", page: 1 });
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

  useEffect(() => {
    if (!view.data.match) return;
    const match = section.current?.querySelector<HTMLAnchorElement>('[data-leaderboard-match="true"]');
    match?.focus({ preventScroll: true });
    match?.scrollIntoView({ block: "center" });
  }, [view]);

  async function load(kind: TabKey, page: number, scroll = true, login?: string) {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    retry.current = { kind, page, login };
    setLoading(true);
    setError(null);
    setHasUpdates(false);
    const timeout = setTimeout(() => controller.abort(), 15_000);
    try {
      const params = new URLSearchParams({ kind, page: String(page) });
      if (login) params.set("login", login);
      const response = await fetch(`/api/leaderboard?${params}`, {
        signal: controller.signal,
      });
      if (request.current !== controller) return;
      if (response.status === 404 || response.status === 400) {
        const body = await response.json();
        if (request.current === controller) setError({ message: body.error, retry: false });
        return;
      }
      if (!response.ok) throw new Error("Leaderboard unavailable");
      const data: LeaderboardPage = await response.json();
      if (request.current !== controller) return;
      setView({ kind, data });
      if (scroll && !data.match) section.current?.scrollIntoView({ block: "start" });
    } catch {
      if (request.current === controller) setError({ message: "Couldn’t load scores. Your current page is still here.", retry: true });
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
    <>
    <aside aria-label="Community and profile search" className="min-w-0 space-y-6 lg:col-start-2 lg:row-start-1 lg:row-span-2 xl:col-start-3">
      <CommunityPromo />
      <form onSubmit={(event) => {
        event.preventDefault();
        const login = normalizeLeaderboardLogin(search);
        if (!login) {
          setError({ message: "Enter a GitHub username, for example octocat.", retry: false });
          return;
        }
        void load("top", 1, false, login);
      }} className="space-y-3 pixel-border bg-arcade-cream dark:bg-arcade-dark-soft p-4 sm:p-5" role="search" aria-label="Find a leaderboard profile">
        <label htmlFor="leaderboard-search" className="block font-pixel text-[9px] uppercase tracking-widest">Find a profile</label>
        <div className="flex lg:flex-col pixel-border-sm bg-arcade-cream dark:bg-arcade-dark-soft">
          <input id="leaderboard-search" value={search} onChange={(event) => setSearch(event.target.value)}
            placeholder="GitHub username" maxLength={41} required autoComplete="off" autoCapitalize="none" spellCheck={false}
            aria-describedby="leaderboard-search-hint"
            className="min-w-0 flex-1 bg-transparent px-3 py-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-arcade-blue" />
          <button type="submit" disabled={loading} className="shrink-0 border-l-2 lg:border-l-0 lg:border-t-2 border-arcade-ink dark:border-arcade-cream bg-arcade-blue px-3 sm:px-4 py-3 font-pixel text-[9px] uppercase text-white hover:brightness-110 disabled:opacity-50">Find rank →</button>
        </div>
        <p id="leaderboard-search-hint" className="text-xs opacity-60">Jump to their rank and see who’s above and below.</p>
      </form>
      <div className="hidden lg:block">{sidebar}</div>
    </aside>
    <section ref={section} className="min-w-0 space-y-3 scroll-mt-6 lg:col-start-1 lg:row-start-2 xl:col-start-2" aria-label="GitHub leaderboard">
      <TabStrip value={kind} onChange={(next) => void load(next, next === kind ? page : 1)} />
      <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs opacity-70" aria-live="polite">
        <span>{loading ? "Loading scores…" : total === 0 ? "No rated profiles yet" : kind === "top" ? `Showing ${start + 1}–${start + rows.length} of ${total.toLocaleString()} profiles` : `Lowest ${rows.length} scores · ${total.toLocaleString()} profiles rated`}</span>
        {hasUpdates && !loading && (
          <button type="button" onClick={() => void load(kind, page, false, data.match?.login)} className="text-arcade-blue underline underline-offset-4">New ratings · Refresh</button>
        )}
      </div>
      {error && (
        <p role="alert" className="text-sm text-arcade-red">
          {error.message}{" "}
          {error.retry && <button type="button" className="underline underline-offset-4" onClick={() => void load(retry.current.kind, retry.current.page, true, retry.current.login)}>Try again</button>}
        </p>
      )}
      {data.match && <p role="status" className="text-sm text-arcade-blue">@{data.match.login} is #{data.match.rank.toLocaleString()} · highlighted below. Click any profile to explore.</p>}
      {kind === "top" && pages > 1 && pagination}
      <div aria-busy={loading} className="pixel-border bg-arcade-cream dark:bg-arcade-dark-soft">
        {rows.length === 0 ? (
          <p className="p-6 text-center font-pixel text-[10px] uppercase tracking-widest opacity-50">
            {kind === "shame" ? "No spectators yet." : "No ratings yet. Be first."}
          </p>
        ) : rows.map((row, i) => (
          <LeaderboardRow key={`${kind}-${row.login}`} rank={kind === "shame" ? total - i : start + i + 1}
            highlighted={row.login === data.match?.login}
            login={row.login} avatar={row.avatarUrl ?? `https://github.com/${row.login}.png`}
            score={row.score} tier={row.tier} />
        ))}
      </div>
      {kind === "top" && pages > 1 && pagination}
    </section>
    </>
  );
}

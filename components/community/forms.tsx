"use client";
import { useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Copy, LoaderCircle } from "lucide-react";
import { PixelButton } from "@/components/arcade/pixel-button";
import { leagueInput, loginSchema } from "@/lib/community/shared";

export function CopyLink({
  path,
  label = "Copy invite link",
  primary = false,
}: {
  path: string;
  label?: string;
  primary?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const [fallback, setFallback] = useState("");
  async function copy() {
    const url = new URL(path, window.location.origin).href;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setFallback(url);
    }
  }
  return (
    <div className="arena-copy">
      <PixelButton
        variant={primary ? "primary" : "ghost"}
        className="arena-action"
        onClick={copy}
      >
        {copied ? <Check size={14} /> : <Copy size={14} />}
        {copied ? "Copied!" : label}
      </PixelButton>
      <span className="sr-only" role="status">
        {copied ? "Link copied to clipboard" : ""}
      </span>
      {fallback && (
        <>
          <p className="arena-fine">Copy this link to share:</p>
          <input
            className="arena-input"
            readOnly
            aria-label="Share link"
            value={fallback}
            onFocus={(e) => e.target.select()}
          />
        </>
      )}
    </div>
  );
}

type EntryProps = {
  endpoint: string;
  button: string;
  initialLogin?: string;
  league?: boolean;
  compact?: boolean;
  label?: string;
  secondary?: boolean;
};
export function EntryForm({
  endpoint,
  button,
  initialLogin = "",
  league = false,
  compact = false,
  label = "GitHub username",
  secondary = false,
}: EntryProps) {
  const router = useRouter();
  const id = useId();
  const pending = useRef(false);
  const [login, setLogin] = useState(initialLogin);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [phase, setPhase] = useState<"rating" | "saving" | null>(null);
  const [error, setError] = useState("");
  const [needsRating, setNeedsRating] = useState(false);
  const busy = phase !== null;
  const activeLogin = compact && initialLogin ? initialLogin : login;
  async function submit() {
    if (pending.current) return;
    const parsed = loginSchema.safeParse(activeLogin);
    if (!parsed.success) {
      setError(parsed.error.issues[0].message);
      return;
    }
    const payload = {
      login: parsed.data,
      ...(league ? { name, description, kind: "community" } : {}),
    };
    if (league) {
      const checked = leagueInput.safeParse(payload);
      if (!checked.success) {
        setError(checked.error.issues[0].message);
        return;
      }
    }
    pending.current = true;
    setPhase(needsRating ? "rating" : "saving");
    setError("");
    try {
      if (needsRating) {
        const response = await fetch("/api/rate", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ login: parsed.data }),
        });
        const data = await response
          .json()
          .catch(() => ({
            error:
              "The server couldn’t complete this request. Please try again.",
          }));
        if (!response.ok && data.code !== "cooldown")
          throw new Error(
            data.error || "Couldn’t rate this profile. Try again.",
          );
        setPhase("saving");
      }
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await response
        .json()
        .catch(() => ({
          error: "The server couldn’t complete this request. Please try again.",
        }));
      if (!response.ok) {
        if (data.code === "not_rated") {
          setNeedsRating(true);
          return;
        }
        throw new Error(data.error || "Couldn’t save that. Please try again.");
      }
      setNeedsRating(false);
      router.push(data.path);
      router.refresh();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Couldn’t connect. Please try again.",
      );
    } finally {
      pending.current = false;
      setPhase(null);
    }
  }
  return (
    <form
      className="arena-form"
      aria-busy={busy}
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      {league && (
        <div>
          <label htmlFor={`${id}-name`}>League name</label>
          <input
            id={`${id}-name`}
            className="arena-input"
            required
            minLength={3}
            maxLength={60}
            placeholder="e.g. Weekend Shippers"
            value={name}
            disabled={busy}
            onChange={(e) => {
              setName(e.target.value);
              setError("");
            }}
          />
        </div>
      )}
      {(!compact || !initialLogin) && (
        <div>
          <label htmlFor={`${id}-login`}>{label}</label>
          <div className="arena-username">
            <span aria-hidden="true">github.com/</span>
            <input
              id={`${id}-login`}
              aria-describedby={
                error || needsRating ? `${id}-message` : undefined
              }
              required
              maxLength={39}
              autoCapitalize="none"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              placeholder="octocat"
              value={login}
              disabled={busy}
              onChange={(e) => {
                setLogin(e.target.value.trim());
                setNeedsRating(false);
                setError("");
              }}
            />
          </div>
        </div>
      )}
      {league && (
        <details className="arena-optional">
          <summary>
            Add a description <span>(optional)</span>
          </summary>
          <label className="sr-only" htmlFor={`${id}-description`}>
            League description
          </label>
          <textarea
            id={`${id}-description`}
            className="arena-input"
            rows={2}
            maxLength={240}
            placeholder="What brings your group together?"
            value={description}
            disabled={busy}
            onChange={(e) => setDescription(e.target.value)}
          />
        </details>
      )}
      {error ? (
        <p id={`${id}-message`} role="alert" className="arena-error">
          {error}
        </p>
      ) : needsRating && !busy ? (
        <p id={`${id}-message`} role="status" className="arena-info-box">
          No rating yet for <strong>@{login}</strong>. Get rated once, then
          we’ll continue here.
        </p>
      ) : null}
      <PixelButton
        className="arena-action"
        variant={secondary && !needsRating ? "ghost" : "primary"}
        type="submit"
        disabled={busy || !activeLogin.trim()}
      >
        {busy && <LoaderCircle className="animate-spin" size={14} />}
        {phase === "rating"
          ? "Rating profile…"
          : phase === "saving"
            ? "Loading…"
            : needsRating
              ? "Rate profile & continue →"
              : `${button} →`}
      </PixelButton>
      {phase === "rating" && (
        <p className="arena-fine" role="status">
          This usually takes 1–2 minutes. Your result will open automatically.
        </p>
      )}
    </form>
  );
}

import "server-only";
import postgres from "postgres";
import { waitUntil } from "@vercel/functions";

export class DatabaseTimeoutError extends Error {
  readonly code = "DATABASE_TIMEOUT";
  constructor() {
    super("Database request timed out. Please retry shortly.");
    this.name = "DatabaseTimeoutError";
  }
}

export function isTransientDatabaseError(error: unknown): boolean {
  const codes = new Set(["DATABASE_TIMEOUT", "CONNECT_TIMEOUT", "CONNECTION_CLOSED", "CONNECTION_ENDED", "CONNECTION_DESTROYED", "ECONNRESET", "ETIMEDOUT", "57P01", "57P02", "57P03", "53300"]);
  let cause: unknown = error;
  for (let depth = 0; depth < 5 && cause instanceof Error; depth++) {
    if ("code" in cause && codes.has(String(cause.code))) return true;
    cause = cause.cause;
  }
  return false;
}

/** Bound connection acquisition, queries and transactions. Never replay writes:
 * a lost response can mean that a write committed, so callers must reconnect
 * through the existing idempotent admission path. */
export function createResilientClient(
  url: string,
  onTimeout: () => void,
  timeoutMs = 15_000,
) {
  const pool = postgres(url, {
    prepare: false,
    max: 4,
    connect_timeout: 8,
    idle_timeout: 5,
    max_lifetime: 300,
  });
  let broken = false;
  const activeCancels = new Set<() => void>();

  function keepAliveForIdleCleanup() {
    if (process.env.VERCEL && process.env.VERCEL_REGION) {
      // Postgres.js is not supported by attachDatabasePool. Keep this request
      // alive through the driver's idle timeout, using Vercel's lifecycle API.
      waitUntil(new Promise<void>((resolve) => setTimeout(resolve, 5100)));
    }
  }

  async function bounded<T>(work: PromiseLike<T>, cancel?: () => void): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      if (broken) throw new DatabaseTimeoutError();
      if (cancel) activeCancels.add(cancel);
      return await Promise.race([
        Promise.resolve(work),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            if (!broken) {
              broken = true;
              onTimeout();
              for (const cancelQuery of activeCancels) {
                try { cancelQuery(); } catch { /* Socket destruction still follows. */ }
              }
              // Destroy sockets and reject pending work, rather than leaving
              // timed-out queries occupying a connection in the background.
              void pool.end({ timeout: 0 }).catch(() => {});
            }
            reject(new DatabaseTimeoutError());
          }, timeoutMs);
        }),
      ]);
    } finally {
      clearTimeout(timer);
      if (cancel) activeCancels.delete(cancel);
      keepAliveForIdleCleanup();
    }
  }

  // Drizzle uses unsafe().values() for mapped rows and unsafe() for raw SQL.
  // Preserve the lazy query and its chainable methods; bound it when consumed.
  function guardQuery<T extends object & PromiseLike<unknown>>(query: T): T {
    let result: Promise<unknown> | undefined;
    const proxy: T = new Proxy(query, {
      get(target, property, receiver) {
        if (property === "then" || property === "catch" || property === "finally") {
          return (...args: unknown[]) => {
            result ??= bounded(target, () => {
              const cancel = Reflect.get(target, "cancel");
              if (typeof cancel === "function") cancel.call(target);
            });
            const method = Reflect.get(result, property) as (...args: unknown[]) => unknown;
            return method.apply(result, args);
          };
        }
        const value = Reflect.get(target, property, receiver);
        if (typeof value !== "function") return value;
        return (...args: unknown[]) => {
          const next = value.apply(target, args);
          return next === target ? proxy : next;
        };
      },
    });
    return proxy;
  }

  function guardClient<T extends object>(client: T): T {
    return new Proxy(client, {
      get(target, property, receiver) {
        const value = Reflect.get(target, property, receiver);
        if (typeof value !== "function") return value;
        if (property === "unsafe") {
          return (...args: unknown[]) => guardQuery(value.apply(target, args));
        }
        if (property === "begin" || property === "savepoint") {
          return (...args: unknown[]) => bounded(value.apply(target, args.map((arg) =>
            typeof arg === "function" ? (tx: object) => arg(guardClient(tx)) : arg,
          )));
        }
        return value.bind(target);
      },
    });
  }
  return guardClient(pool);
}

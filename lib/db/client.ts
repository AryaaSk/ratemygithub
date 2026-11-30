import "server-only";
import { drizzle } from "drizzle-orm/postgres-js";
import { createResilientClient } from "./resilient-client";
import * as schema from "./schema";

const connectionString = process.env.DATABASE_URL;

// We lazy-init so that builds and local dev don't blow up when env is missing —
// only the routes that actually touch the DB will throw.
let _db: ReturnType<typeof drizzle<typeof schema>> | null = null;

export function db() {
  if (_db) return _db;
  if (!connectionString) {
    throw new Error(
      "DATABASE_URL not set — see Appendix A.1 of the plan for Supabase setup.",
    );
  }
  const client = createResilientClient(connectionString, () => {
    console.error("[db] request deadline exceeded; replacing stalled pool");
    _db = null;
  });
  _db = drizzle(client, { schema });
  return _db;
}

export { schema };

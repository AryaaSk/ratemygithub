/** Transient upstream failures are safe to retry; invalid users and rate limits
 * have separate error types and must not be retried by this helper. */
export class GitHubTransientError extends Error {}

export async function githubRetry<T>(
  work: () => Promise<T>,
  attempts = 3,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise(resolve => setTimeout(resolve, ms)),
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try { return await work(); }
    catch (error) {
      const transient = error instanceof GitHubTransientError ||
        (error instanceof Error && ["TimeoutError", "AbortError", "TypeError"].includes(error.name));
      if (!transient || attempt + 1 >= attempts) throw error;
      await sleep(500 * 2 ** attempt + Math.floor(Math.random() * 250));
    }
  }
}

export async function githubJson<T>(response: Response, context: string): Promise<T> {
  try {
    const value: unknown = await response.json();
    if (value === null || typeof value !== "object") throw new SyntaxError("Missing JSON object");
    return value as T;
  } catch (error) {
    throw new GitHubTransientError(`GitHub ${context} returned an incomplete or unreadable JSON response.`, { cause: error });
  }
}

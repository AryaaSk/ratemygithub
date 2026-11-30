import assert from "node:assert/strict";
import { test } from "node:test";
import { requestRating } from "../lib/rating/client";

const done = { status: "done", login: "parasunc", ratingId: "saved", score: 49.4, tier: "D", cached: true };
test("a plain-text gateway error reconnects to the saved rating", async (t) => {
  let calls = 0;
  t.mock.method(globalThis, "fetch", async (_url: RequestInfo | URL, options?: RequestInit) => {
    assert.ok(options?.signal);
    assert.equal(JSON.parse(String(options.body)).login, "parasunc");
    return ++calls === 1 ? new Response("An error occurred", { status: 504 }) : Response.json(done);
  });
  assert.deepEqual(await requestRating({ login: "parasunc" }, () => {}), done);
  assert.equal(calls, 2);
});
test("persistent non-JSON failures show a useful error, never JSON/browser syntax errors", async (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response("<html>Unavailable</html>", { status: 503 }));
  await assert.rejects(requestRating({ login: "parasunc" }, () => {}), /taking too long.*try again shortly/);
});
test("admission errors preserve the server message without repeated submissions", async (t) => {
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    return Response.json({ error: "Too many ratings. Please try again later." }, { status: 429 });
  });
  await assert.rejects(requestRating({ login: "parasunc" }, () => {}), /Too many ratings/);
  assert.equal(calls, 1);
});
test("network errors reconnect without leaking browser error wording", async (t) => {
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    if (++calls === 1) throw new TypeError("The string did not match the expected pattern");
    return Response.json(done);
  });
  assert.deepEqual(await requestRating({ login: "parasunc" }, () => {}), done);
});

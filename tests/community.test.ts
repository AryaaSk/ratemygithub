import test from "node:test";
import assert from "node:assert/strict";
import {
  comparePlayers,
  rankPlayers,
  loginSchema,
  leagueInput,
  type Player,
} from "../lib/community/shared";
const player = (login: string, score: number): Player => ({
  login,
  score,
  tier: "B",
  avatar: null,
  ratedAt: "2026-11-30",
  categories: {
    impact: 70,
    quality: 80,
    depth: 60,
    consistency: 70,
    breadth: 50,
    community: 40,
  },
});
test("comparison resolves ties and decimal gaps without floating point artifacts", () => {
  assert.equal(
    comparePlayers(player("a", 78.1), player("b", 78.1)).winner,
    null,
  );
  const result = comparePlayers(player("a", 78.1), player("b", 76.8));
  assert.equal(result.delta, 1.3);
  assert.equal(result.winner, "a");
  assert.equal(result.categories.length, 6);
});
test("league ranks share positions for tied scores and preserve input order", () => {
  const input = [player("z", 70), player("b", 80), player("a", 80)];
  assert.deepEqual(
    rankPlayers(input).map((p) => [p.login, p.rank]),
    [
      ["a", 1],
      ["b", 1],
      ["z", 3],
    ],
  );
  assert.equal(input[0].login, "z");
});
test("usernames normalize case and reject URLs or invalid handles", () => {
  assert.equal(loginSchema.parse("  TPoPe  "), "tpope");
  for (const input of [
    "https://github.com/tpope",
    "-bob",
    "bob-",
    "bob--smith",
    "a".repeat(40),
    "",
  ])
    assert.equal(loginSchema.safeParse(input).success, false);
});
test("league fields enforce bounds and do not accept arbitrary kinds", () => {
  assert.equal(
    leagueInput.safeParse({ name: " X ", login: "tpope", kind: "friends" })
      .success,
    false,
  );
  assert.equal(
    leagueInput.safeParse({ name: "Builders", login: "tpope", kind: "admin" })
      .success,
    false,
  );
  const result = leagueInput.parse({
    name: " Builders ",
    login: "TPOPE",
    kind: "community",
  });
  assert.equal(result.name, "Builders");
  assert.equal(result.description, "");
});

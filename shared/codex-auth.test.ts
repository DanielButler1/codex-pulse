import assert from "node:assert/strict";
import test from "node:test";
import { selectLeaderboardUserId } from "../src/main/services/codex-auth.ts";

test("leaderboard user ID does not depend on the order of token claims", () => {
  const claims = { chatgpt_account_user_id: "user-1__account-1", chatgpt_user_id: "user-1", user_id: "user-1" };
  const reordered = { user_id: "user-1", poid: "org", chatgpt_account_user_id: "user-1__account-1", chatgpt_user_id: "user-1" };
  assert.equal(selectLeaderboardUserId(claims), "user-1__account-1");
  assert.equal(selectLeaderboardUserId(reordered), "user-1__account-1");
});

test("leaderboard user ID falls back to older claims", () => {
  assert.equal(selectLeaderboardUserId({ user_id: "user-2", chatgpt_user_id: "user-2b" }), "user-2b");
  assert.equal(selectLeaderboardUserId({ user_id: "user-3" }), "user-3");
  assert.equal(selectLeaderboardUserId(null), null);
});

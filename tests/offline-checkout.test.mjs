// Offline checkout harness for .shipsite/plan/offline-checkout.json.
// The plan is {"offlineOnly":true,"plans":[],"reject":["missing_price","unknown_plan","wrong_interval"]}: with an empty
// price plan the approved mapping is exercised against a mock provider with
// no network, and only the rejection cases can pass. Nothing here ships
// provider identifiers or credentials, and no hosted checkout is claimed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PRICES, priceFor } from "../backend/pay.mjs";

const plan = JSON.parse(readFileSync(new URL("../.shipsite/plan/offline-checkout.json", import.meta.url), "utf8"));

function mockProvider() {
  const requests = [];
  return {
    requests,
    async createCheckoutSession(input) { requests.push(input); return { id: "cs_test_mock_1", url: "https://mock.invalid/checkout" }; },
  };
}

test("plan file is offline-only with an empty price list: rejection tests only", () => {
  assert.equal(plan.offlineOnly, true);
  assert.deepEqual(plan.reject, ["missing_price", "unknown_plan", "wrong_interval"]);
  assert.deepEqual(plan.plans, [], "no hosted checkout may be claimed with an empty plan list");
});

test("unknown plan is rejected before any provider request", async () => {
  const provider = mockProvider();
  await assert.rejects(
    () => priceFor({ plan: "enterprise", period: "month" }, provider),
    /unknown_plan|unknown plan/i,
  );
  assert.equal(provider.requests.length, 0, "the mock provider must see no request for an unknown plan");
});

test("wrong period is rejected before any provider request", async () => {
  const provider = mockProvider();
  await assert.rejects(
    () => priceFor({ plan: "pro", period: "week" }, provider),
    /wrong_interval|wrong period|wrong_interval/i,
  );
  assert.equal(provider.requests.length, 0);
});

test("missing price (empty plan list) is rejected before any provider request", async () => {
  const provider = mockProvider();
  await assert.rejects(
    () => priceFor({ plan: "pro", period: "month" }, provider),
    /missing_price|missing price/i,
  );
  assert.equal(provider.requests.length, 0);
});

test("approved pricing contract amounts still map per plan and period", () => {
  assert.deepEqual(PRICES, { pro: 599, "pro-annual": 5990, team: 999, "team-annual": 9990 });
});

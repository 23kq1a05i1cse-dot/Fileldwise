import assert from "node:assert/strict";
import test from "node:test";

import { weatherFreshnessLabel } from "./weatherUtils.js";

test("weather freshness labels distinguish stale cached data from live data", () => {
  assert.equal(
    weatherFreshnessLabel({
      cache_status: "stale",
      cached_at: "2026-12-17T04:00:00Z",
    }).startsWith("Cached after provider rate limit · updated "),
    true
  );
  assert.equal(
    weatherFreshnessLabel({ cache_status: "live", cached_at: "2026-12-17T04:00:00Z" }),
    "Live weather"
  );
});

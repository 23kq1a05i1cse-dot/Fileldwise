import assert from "node:assert/strict";
import test from "node:test";

import { weatherDescription, weatherFreshnessLabel } from "./weatherUtils.js";

test("weather condition text and freshness labels use provider values", () => {
  assert.equal(weatherDescription("Sunny"), "Sunny");
  assert.equal(weatherDescription(null), "Condition unavailable");
  assert.equal(
    weatherFreshnessLabel({
      cache_status: "stale",
      cached_at: "2026-12-17T04:00:00Z",
    }).startsWith("Cached weather (provider unavailable) · updated "),
    true
  );
  assert.equal(
    weatherFreshnessLabel({ cache_status: "live", cached_at: "2026-12-17T04:00:00Z" }),
    "Live weather"
  );
});

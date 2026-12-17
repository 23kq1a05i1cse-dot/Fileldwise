import assert from "node:assert/strict";
import test from "node:test";

import { API_TIMEOUT_MS, getNetworkRetryDelay } from "./apiRetry.js";

test("API timeout allows a Render service to wake after idle", () => {
  assert.equal(API_TIMEOUT_MS, 70_000);
});

test("network retries are limited to idempotent requests", () => {
  assert.equal(
    getNetworkRetryDelay({ code: "ERR_NETWORK", config: { method: "get" } }),
    5_000
  );
  assert.equal(
    getNetworkRetryDelay({ code: "ERR_NETWORK", config: { method: "post" } }),
    null
  );
});

test("network retries stop after the bounded backoff schedule", () => {
  assert.equal(
    getNetworkRetryDelay({
      code: "ERR_NETWORK",
      config: { method: "get", __networkRetryCount: 4 },
    }),
    20_000
  );
  assert.equal(
    getNetworkRetryDelay({
      code: "ERR_NETWORK",
      config: { method: "get", __networkRetryCount: 5 },
    }),
    null
  );
});

test("HTTP errors and request timeouts are not retried as network failures", () => {
  assert.equal(
    getNetworkRetryDelay({ code: "ECONNABORTED", config: { method: "get" } }),
    null
  );
  assert.equal(
    getNetworkRetryDelay({
      response: { status: 503 },
      config: { method: "get" },
    }),
    null
  );
});

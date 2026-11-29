import assert from "node:assert/strict";
import test from "node:test";
import {
  createRateLimiter,
  createSessionToken,
  verifyPinConstantTime,
  verifySessionToken,
} from "./securityCore.mjs";

test("verifyPinConstantTime accepts matching PIN and rejects wrong or empty PIN", () => {
  assert.equal(verifyPinConstantTime("2026", "2026"), true);
  assert.equal(verifyPinConstantTime("2025", "2026"), false);
  assert.equal(verifyPinConstantTime("20260", "2026"), false);
  assert.equal(verifyPinConstantTime("", "2026"), false);
});

test("createSessionToken and verifySessionToken validate HMAC and expiration", () => {
  const secret = "super-secret-hmac-key";
  const token = createSessionToken(secret, 120);
  assert.equal(verifySessionToken(token, secret), true);
  assert.equal(verifySessionToken(token, "wrong-secret"), false);

  const tampered = token.slice(0, -1) + (token.endsWith("A") ? "B" : "A");
  assert.equal(verifySessionToken(tampered, secret), false);

  const expired = createSessionToken(secret, -10);
  assert.equal(verifySessionToken(expired, secret), false);
});

test("createRateLimiter enforces sliding window limit per IP", () => {
  const limit = createRateLimiter(2, 60_000);
  const t0 = 1_000_000;
  assert.equal(limit("1.2.3.4", t0).ok, true);
  assert.equal(limit("1.2.3.4", t0 + 1000).ok, true);
  const blocked = limit("1.2.3.4", t0 + 2000);
  assert.equal(blocked.ok, false);
  assert.ok(blocked.retryAfterSec >= 58);

  // Different IP is independent
  assert.equal(limit("5.6.7.8", t0 + 2000).ok, true);

  // After window passes, IP is allowed again
  assert.equal(limit("1.2.3.4", t0 + 61_000).ok, true);
});

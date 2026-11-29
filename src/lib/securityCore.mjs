import crypto from "node:crypto";

export const COOKIE_NAME = "spiz_session";

function sha256(value) {
  return crypto.createHash("sha256").update(String(value)).digest();
}

export function verifyPinConstantTime(candidate, expectedPin) {
  if (!expectedPin || !candidate) return false;
  const a = sha256(candidate);
  const b = sha256(expectedPin);
  return crypto.timingSafeEqual(a, b);
}

export function createSessionToken(secret, ttlSeconds = 60 * 60 * 24 * 30) {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const payload = Buffer.from(JSON.stringify({ exp })).toString("base64url");
  const sig = crypto.createHmac("sha256", secret).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

export function verifySessionToken(token, secret) {
  if (!token || !secret || typeof token !== "string") return false;
  const dot = token.indexOf(".");
  if (dot <= 0) return false;
  const payload = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expectedSig = crypto.createHmac("sha256", secret).update(payload).digest("base64url");
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return false;
  }
  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    return typeof parsed.exp === "number" && parsed.exp > Math.floor(Date.now() / 1000);
  } catch {
    return false;
  }
}

export function createRateLimiter(limitPerHour = 15, windowMs = 60 * 60 * 1000) {
  const hits = new Map();
  return function check(ip, now = Date.now()) {
    const key = ip || "unknown";
    const cutoff = now - windowMs;
    const recent = (hits.get(key) || []).filter((ts) => ts > cutoff);
    if (recent.length >= limitPerHour) {
      hits.set(key, recent);
      return {
        ok: false,
        remaining: 0,
        retryAfterSec: Math.max(1, Math.ceil((recent[0] + windowMs - now) / 1000)),
      };
    }
    recent.push(now);
    hits.set(key, recent);
    return { ok: true, remaining: limitPerHour - recent.length, retryAfterSec: 0 };
  };
}

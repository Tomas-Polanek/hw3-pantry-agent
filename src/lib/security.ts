import crypto from "node:crypto";
import { NextRequest } from "next/server";
import {
  COOKIE_NAME,
  createRateLimiter,
  createSessionToken,
  verifyPinConstantTime,
  verifySessionToken,
} from "./securityCore.mjs";

export { COOKIE_NAME, createSessionToken, verifyPinConstantTime, verifySessionToken };

const globalForRate = globalThis as unknown as {
  __spizRateLimiter?: (ip: string, now?: number) => {
    ok: boolean;
    remaining: number;
    retryAfterSec: number;
  };
};

const rateLimiter =
  globalForRate.__spizRateLimiter ?? createRateLimiter(15, 60 * 60 * 1000);
globalForRate.__spizRateLimiter = rateLimiter;

export function getAccessPin(): string {
  return (process.env.APP_ACCESS_PIN ?? "").trim();
}

export function isPinRequired(): boolean {
  return getAccessPin().length > 0;
}

export function getAppSecret(): string {
  const explicit = (process.env.APP_SECRET ?? "").trim();
  if (explicit) return explicit;
  const fallbackSeed = getAccessPin() || process.env.GEMINI_API_KEY || "spiz-local-dev-secret";
  return crypto.createHash("sha256").update(`spiz:${fallbackSeed}`).digest("hex");
}

export function isAllowByok(): boolean {
  return (process.env.ALLOW_BYOK ?? "").trim().toLowerCase() === "true";
}

export function getClientIp(req: NextRequest): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0].trim();
  return req.headers.get("x-real-ip")?.trim() || "127.0.0.1";
}

export function checkAgentRateLimit(req: NextRequest) {
  return rateLimiter(getClientIp(req));
}

export function isRequestAuthenticated(req: NextRequest): boolean {
  if (!isPinRequired()) return true;
  const token = req.cookies.get(COOKIE_NAME)?.value;
  return verifySessionToken(token, getAppSecret());
}

export function authorizeRequest(
  req: NextRequest,
  options: { allowByokKey?: boolean } = {}
): { ok: true; byokKey?: string } | { ok: false; status: number; error: string } {
  if (isRequestAuthenticated(req)) {
    return { ok: true };
  }
  if (options.allowByokKey && isAllowByok()) {
    const key = req.headers.get("x-gemini-api-key")?.trim();
    if (key && key.length >= 20) {
      return { ok: true, byokKey: key };
    }
  }
  return {
    ok: false,
    status: 401,
    error: "Aplikace je uzamčena. Zadej přístupový PIN.",
  };
}

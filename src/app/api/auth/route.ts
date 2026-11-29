import { NextRequest, NextResponse } from "next/server";
import {
  COOKIE_NAME,
  createSessionToken,
  getAccessPin,
  getAppSecret,
  isAllowByok,
  isPinRequired,
  isRequestAuthenticated,
  verifyPinConstantTime,
} from "@/lib/security";

export async function GET(req: NextRequest) {
  return NextResponse.json({
    pinRequired: isPinRequired(),
    authenticated: isRequestAuthenticated(req),
    hasServerGeminiKey: Boolean(process.env.GEMINI_API_KEY?.trim()),
    allowByok: isAllowByok(),
  });
}

export async function POST(req: NextRequest) {
  if (!isPinRequired()) {
    return NextResponse.json({ ok: true, authenticated: true });
  }
  const body = (await req.json().catch(() => ({}))) as { pin?: string };
  const pin = String(body.pin ?? "");
  if (!verifyPinConstantTime(pin, getAccessPin())) {
    return NextResponse.json(
      { ok: false, error: "Neplatný přístupový PIN." },
      { status: 401 }
    );
  }
  const token = createSessionToken(getAppSecret());
  const res = NextResponse.json({ ok: true, authenticated: true });
  res.cookies.set(COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "strict",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
  });
  return res;
}

export async function DELETE() {
  const res = NextResponse.json({ ok: true, authenticated: false });
  res.cookies.set(COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "strict",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 0,
  });
  return res;
}

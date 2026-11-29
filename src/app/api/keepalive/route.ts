import { NextResponse } from "next/server";

export async function GET() {
  return NextResponse.json({
    ok: true,
    service: "spiz-pantry-agent",
    version: "0.3.0",
    ts: new Date().toISOString(),
  });
}

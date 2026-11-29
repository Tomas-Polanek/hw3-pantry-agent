import { NextRequest, NextResponse } from "next/server";
import { runWebAgent } from "@/lib/geminiAgent";
import { authorizeRequest, checkAgentRateLimit } from "@/lib/security";
import { loadWebState, saveWebState } from "@/lib/storage";
import type { AppState } from "@/lib/types";

export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const auth = authorizeRequest(req, { allowByokKey: true });
  if (!auth.ok) {
    return NextResponse.json({ ok: false, error: auth.error }, { status: auth.status });
  }

  const rate = checkAgentRateLimit(req);
  if (!rate.ok) {
    return NextResponse.json(
      {
        ok: false,
        error: `Příliš mnoho požadavků na AI plánovač. Zkus to znovu za ${rate.retryAfterSec} s.`,
      },
      { status: 429 }
    );
  }

  const apiKey = auth.byokKey || process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return NextResponse.json(
      { ok: false, error: "Na serveru není nastavený GEMINI_API_KEY." },
      { status: 500 }
    );
  }

  const body = (await req.json().catch(() => ({}))) as {
    dinnersCount?: number;
    diets?: string[];
    note?: string;
    simulateWeek?: boolean;
    clientState?: Partial<AppState>;
  };

  const state = loadWebState(body.clientState);
  const dinnersCount = Math.max(1, Math.min(7, Number(body.dinnersCount ?? 5)));
  const diets = Array.isArray(body.diets) ? body.diets.map(String) : [];
  const note = String(body.note ?? "").slice(0, 300);
  const simulateWeek = Boolean(body.simulateWeek);

  try {
    const out = await runWebAgent({
      dinnersCount,
      diets,
      note,
      simulateWeek,
      inventory: state.inventory,
      customRecipes: state.customRecipes,
      apiKey,
    });

    const nextState = saveWebState({
      ...state,
      inventory: out.updatedInventory,
      shoppingList: out.shoppingList,
      lastPlan: out.mealPlan,
      lastTrace: out.trace,
      lastChecks: out.checks,
    });

    return NextResponse.json({
      ok: true,
      state: nextState,
      rateRemaining: rate.remaining,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Chyba při plánování.";
    return NextResponse.json({ ok: false, error: message }, { status: 502 });
  }
}

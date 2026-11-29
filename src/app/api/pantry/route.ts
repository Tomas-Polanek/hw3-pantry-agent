import { NextRequest, NextResponse } from "next/server";
import { extractMcpToolPayload, withMcpPantrySession } from "@/lib/mcpPantry";
import { authorizeRequest } from "@/lib/security";
import {
  createInitialState,
  loadBuiltInRecipes,
  loadWebState,
  mirrorShoppingListToOutput,
  saveWebState,
} from "@/lib/storage";
import type { AppState, Ingredient, Recipe, ShoppingItem, Unit } from "@/lib/types";

export async function GET(req: NextRequest) {
  const auth = authorizeRequest(req);
  if (!auth.ok) {
    return NextResponse.json({ ok: false, error: auth.error }, { status: auth.status });
  }

  const state = loadWebState();
  const { result: listPayload } = await withMcpPantrySession(state.inventory, async (client) => {
    const res = await client.callTool({ name: "list_inventory", arguments: {} });
    return extractMcpToolPayload(res);
  });

  return NextResponse.json({
    ok: true,
    state,
    builtInRecipes: loadBuiltInRecipes(),
    mcpItems: listPayload.items ?? [],
  });
}

function mergeShoppingList(existing: ShoppingItem[], incoming: Ingredient[]): ShoppingItem[] {
  const next = existing.map((item) => ({ ...item }));
  for (const raw of incoming) {
    const name = String(raw.name ?? "").trim().toLowerCase();
    const qty = Number(raw.quantity ?? 0);
    const unit = String(raw.unit ?? "pcs") as Unit;
    if (!name || !Number.isFinite(qty) || qty <= 0 || !["g", "ml", "pcs"].includes(unit)) {
      continue;
    }
    const idx = next.findIndex((x) => !x.checked && x.name === name && x.unit === unit);
    if (idx >= 0) {
      next[idx].quantity = Math.round((next[idx].quantity + qty) * 100) / 100;
    } else {
      next.push({ name, quantity: Math.round(qty * 100) / 100, unit, checked: false });
    }
  }
  return next;
}

export async function POST(req: NextRequest) {
  const auth = authorizeRequest(req);
  if (!auth.ok) {
    return NextResponse.json({ ok: false, error: auth.error }, { status: auth.status });
  }

  const body = (await req.json().catch(() => ({}))) as {
    action?: string;
    name?: string;
    quantity?: number;
    unit?: Unit;
    items?: Ingredient[];
    ingredients?: Ingredient[];
    index?: number;
    recipe?: Recipe;
    clientState?: Partial<AppState>;
  };

  let state = loadWebState(body.clientState);
  let mcpPayload: Record<string, unknown> = { ok: true };

  switch (body.action) {
    case "add": {
      const { result, inventory } = await withMcpPantrySession(state.inventory, async (client) =>
        extractMcpToolPayload(
          await client.callTool({
            name: "add_item",
            arguments: {
              name: String(body.name ?? ""),
              quantity: Number(body.quantity ?? 0),
              unit: String(body.unit ?? "g"),
            },
          })
        )
      );
      mcpPayload = result;
      if (!result.ok) {
        return NextResponse.json({ ok: false, error: result.error, result }, { status: 400 });
      }
      state = saveWebState({ ...state, inventory });
      break;
    }

    case "deduct": {
      const { result, inventory } = await withMcpPantrySession(state.inventory, async (client) =>
        extractMcpToolPayload(
          await client.callTool({
            name: "deduct_item",
            arguments: {
              name: String(body.name ?? ""),
              quantity: Number(body.quantity ?? 0),
              unit: String(body.unit ?? "g"),
            },
          })
        )
      );
      mcpPayload = result;
      if (!result.ok) {
        return NextResponse.json({ ok: false, error: result.error, result }, { status: 400 });
      }
      state = saveWebState({ ...state, inventory });
      break;
    }

    case "check": {
      const { result } = await withMcpPantrySession(state.inventory, async (client) =>
        extractMcpToolPayload(
          await client.callTool({
            name: "check_quantity",
            arguments: { name: String(body.name ?? "") },
          })
        )
      );
      return NextResponse.json({ ok: true, result });
    }

    case "reset": {
      const fresh = createInitialState();
      state = saveWebState({
        ...fresh,
        customRecipes: state.customRecipes,
      });
      mirrorShoppingListToOutput(state.shoppingList);
      break;
    }

    case "cook_recipe": {
      const ingredients = Array.isArray(body.ingredients) ? body.ingredients : [];
      if (ingredients.length === 0) {
        return NextResponse.json(
          { ok: false, error: "Recept neobsahuje žádné suroviny." },
          { status: 400 }
        );
      }
      const warnings: string[] = [];
      const deducted: string[] = [];
      const { inventory } = await withMcpPantrySession(state.inventory, async (client) => {
        for (const ing of ingredients) {
          const chk = extractMcpToolPayload(
            await client.callTool({ name: "check_quantity", arguments: { name: ing.name } })
          );
          const have = Number(chk.quantity ?? 0);
          if (!chk.in_stock || have <= 0 || chk.unit !== ing.unit) {
            warnings.push(`${ing.name}: není skladem v ${ing.unit}`);
            continue;
          }
          const toDeduct = Math.min(have, ing.quantity);
          const res = extractMcpToolPayload(
            await client.callTool({
              name: "deduct_item",
              arguments: { name: ing.name, quantity: toDeduct, unit: ing.unit },
            })
          );
          if (res.ok) {
            deducted.push(`${ing.name} (-${toDeduct} ${ing.unit})`);
            if (toDeduct < ing.quantity) {
              warnings.push(`${ing.name}: odečteno jen ${toDeduct} z ${ing.quantity} ${ing.unit}`);
            }
          } else {
            warnings.push(`${ing.name}: ${String(res.error ?? "chyba")}`);
          }
        }
        return true;
      });
      state = saveWebState({ ...state, inventory });
      mcpPayload = { ok: true, deducted, warnings };
      break;
    }

    case "restock_bought": {
      const bought = state.shoppingList.filter((i) => i.checked);
      if (bought.length === 0) {
        return NextResponse.json(
          { ok: false, error: "Nejprve odškrtni položky, které jsi koupil." },
          { status: 400 }
        );
      }
      const errors: string[] = [];
      const { inventory } = await withMcpPantrySession(state.inventory, async (client) => {
        for (const item of bought) {
          const res = extractMcpToolPayload(
            await client.callTool({
              name: "add_item",
              arguments: { name: item.name, quantity: item.quantity, unit: item.unit },
            })
          );
          if (!res.ok) errors.push(`${item.name}: ${String(res.error ?? "chyba")}`);
        }
        return true;
      });
      const remaining = state.shoppingList.filter((i) => !i.checked);
      state = saveWebState({ ...state, inventory, shoppingList: remaining });
      mirrorShoppingListToOutput(remaining);
      mcpPayload = { ok: errors.length === 0, errors, restockedCount: bought.length };
      break;
    }

    case "toggle_shopping": {
      const idx = Number(body.index);
      if (!Number.isInteger(idx) || idx < 0 || idx >= state.shoppingList.length) {
        return NextResponse.json({ ok: false, error: "Neplatný index položky." }, { status: 400 });
      }
      const nextList = state.shoppingList.map((item, i) =>
        i === idx ? { ...item, checked: !item.checked } : item
      );
      state = saveWebState({ ...state, shoppingList: nextList });
      mirrorShoppingListToOutput(nextList);
      break;
    }

    case "add_shopping": {
      const name = String(body.name ?? "").trim().toLowerCase();
      const qty = Number(body.quantity ?? 0);
      const unit = String(body.unit ?? "pcs") as Unit;
      if (!name || !Number.isFinite(qty) || qty <= 0 || !["g", "ml", "pcs"].includes(unit)) {
        return NextResponse.json(
          { ok: false, error: "Zadej název, kladné množství a platnou jednotku." },
          { status: 400 }
        );
      }
      const nextList = mergeShoppingList(state.shoppingList, [{ name, quantity: qty, unit }]);
      state = saveWebState({ ...state, shoppingList: nextList });
      mirrorShoppingListToOutput(nextList);
      break;
    }

    case "add_shopping_batch": {
      const incoming = Array.isArray(body.items) ? body.items : [];
      if (incoming.length === 0) {
        return NextResponse.json(
          { ok: false, error: "Seznam položek k přidání je prázdný." },
          { status: 400 }
        );
      }
      const nextList = mergeShoppingList(state.shoppingList, incoming);
      state = saveWebState({ ...state, shoppingList: nextList });
      mirrorShoppingListToOutput(nextList);
      mcpPayload = { ok: true, addedCount: incoming.length };
      break;
    }

    case "clear_shopping": {
      state = saveWebState({ ...state, shoppingList: [] });
      mirrorShoppingListToOutput([]);
      break;
    }

    case "add_recipe": {
      const r = body.recipe;
      if (!r || !r.name?.trim() || !Array.isArray(r.ingredients) || r.ingredients.length === 0) {
        return NextResponse.json(
          { ok: false, error: "Vyplň název receptu a alespoň jednu surovinu." },
          { status: 400 }
        );
      }
      const cleanRecipe: Recipe = {
        name: r.name.trim(),
        tags: Array.isArray(r.tags) ? r.tags : [],
        keywords: Array.isArray(r.keywords) ? r.keywords : [],
        ingredients: r.ingredients.map((i) => ({
          name: i.name.trim().toLowerCase(),
          quantity: Number(i.quantity),
          unit: i.unit,
        })),
        steps: Array.isArray(r.steps) && r.steps.length > 0 ? r.steps : ["Připravit podle chuti."],
      };
      state = saveWebState({
        ...state,
        customRecipes: [...state.customRecipes, cleanRecipe],
      });
      break;
    }

    default:
      return NextResponse.json({ ok: false, error: "Neznámá akce." }, { status: 400 });
  }

  return NextResponse.json({
    ok: true,
    state,
    builtInRecipes: loadBuiltInRecipes(),
    result: mcpPayload,
  });
}

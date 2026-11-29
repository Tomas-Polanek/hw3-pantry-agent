import fs from "node:fs";
import path from "node:path";
import type { AppState, InventoryMap, Recipe, ShoppingItem } from "./types";

const ROOT = process.cwd();
const DATA_DIR = path.join(ROOT, "data");
const INITIAL_INVENTORY_CS = path.join(DATA_DIR, "initial_inventory_cs.json");
const RECIPES_CS = path.join(DATA_DIR, "recipes_cs.json");
const WEB_STATE_FILE = path.join(DATA_DIR, "web_state.json");
const OUTPUT_DIR = path.join(ROOT, "output");

export function isVercelRuntime(): boolean {
  return process.env.VERCEL === "1";
}

export function loadSeedInventory(): InventoryMap {
  try {
    const raw = fs.readFileSync(INITIAL_INVENTORY_CS, "utf8");
    return JSON.parse(raw) as InventoryMap;
  } catch {
    return {};
  }
}

export function loadBuiltInRecipes(): Recipe[] {
  try {
    const raw = fs.readFileSync(RECIPES_CS, "utf8");
    return JSON.parse(raw) as Recipe[];
  } catch {
    return [];
  }
}

export function createInitialState(): AppState {
  return {
    inventory: loadSeedInventory(),
    customRecipes: [],
    shoppingList: [],
    lastPlan: null,
    lastTrace: [],
    lastChecks: null,
    updatedAt: new Date().toISOString(),
  };
}

export function loadWebState(clientFallback?: Partial<AppState> | null): AppState {
  if (isVercelRuntime()) {
    const base = createInitialState();
    return {
      inventory: clientFallback?.inventory ?? base.inventory,
      customRecipes: clientFallback?.customRecipes ?? base.customRecipes,
      shoppingList: clientFallback?.shoppingList ?? base.shoppingList,
      lastPlan: clientFallback?.lastPlan ?? null,
      lastTrace: clientFallback?.lastTrace ?? [],
      lastChecks: clientFallback?.lastChecks ?? null,
      updatedAt: new Date().toISOString(),
    };
  }
  if (fs.existsSync(WEB_STATE_FILE)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(WEB_STATE_FILE, "utf8")) as Partial<AppState>;
      const base = createInitialState();
      return {
        inventory: parsed.inventory ?? base.inventory,
        customRecipes: Array.isArray(parsed.customRecipes) ? parsed.customRecipes : [],
        shoppingList: Array.isArray(parsed.shoppingList) ? parsed.shoppingList : [],
        lastPlan: parsed.lastPlan ?? null,
        lastTrace: Array.isArray(parsed.lastTrace) ? parsed.lastTrace : [],
        lastChecks: parsed.lastChecks ?? null,
        updatedAt: parsed.updatedAt ?? new Date().toISOString(),
      };
    } catch {
      // fall through to recreate seed state
    }
  }
  const initial = createInitialState();
  saveWebState(initial);
  return initial;
}

export function saveWebState(state: AppState): AppState {
  const next: AppState = {
    ...state,
    updatedAt: new Date().toISOString(),
  };
  if (!isVercelRuntime()) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(WEB_STATE_FILE, JSON.stringify(next, null, 2), "utf8");
  }
  return next;
}

export function mirrorShoppingListToOutput(
  items: ShoppingItem[],
  title = "Nákupní seznam"
): string | null {
  if (isVercelRuntime()) return null;
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  const mdPath = path.join(OUTPUT_DIR, "shopping_list.md");
  const lines = [
    `# ${title}`,
    "",
    `_Vygenerováno ${new Date().toLocaleString("cs-CZ")}_`,
    "",
  ];
  if (items.length > 0) {
    for (const item of items) {
      const mark = item.checked ? "x" : " ";
      lines.push(`- [${mark}] ${item.name} — ${item.quantity} ${item.unit}`);
    }
  } else {
    lines.push("Není třeba nic dokupovat — spíž má všechno.");
  }
  fs.writeFileSync(mdPath, lines.join("\n") + "\n", "utf8");
  fs.writeFileSync(
    path.join(OUTPUT_DIR, "shopping_list.json"),
    JSON.stringify(items, null, 2),
    "utf8"
  );
  return "output/shopping_list.md";
}

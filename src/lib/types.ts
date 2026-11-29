export type Unit = "g" | "ml" | "pcs";

export const ALLOWED_UNITS: Unit[] = ["g", "ml", "pcs"];

export const DIET_OPTIONS = [
  { id: "vegetarian", label: "Vegetariánské" },
  { id: "vegan", label: "Veganské" },
  { id: "gluten-free", label: "Bez lepku" },
  { id: "dairy-free", label: "Bez laktózy" },
  { id: "pescatarian", label: "Pescatariánské" },
] as const;

export interface InventoryEntry {
  quantity: number;
  unit: Unit;
}

export type InventoryMap = Record<string, InventoryEntry>;

export interface InventoryItem {
  name: string;
  quantity: number;
  unit: Unit;
}

export interface Ingredient {
  name: string;
  quantity: number;
  unit: Unit;
}

export interface Recipe {
  name: string;
  tags: string[];
  keywords: string[];
  ingredients: Ingredient[];
  steps: string[];
}

export interface PlannedDinner {
  day: number;
  recipe_name: string;
  ingredients: Ingredient[];
  steps: string[];
}

export interface MealPlan {
  request: string;
  dietary_constraints: string[];
  dinners: PlannedDinner[];
  shopping_list: Ingredient[];
  updated_inventory: Ingredient[];
  notes: string;
}

export interface ShoppingItem extends Ingredient {
  checked?: boolean;
}

export interface TraceEvent {
  ts: string;
  elapsed_s: number;
  event: string;
  step?: number | string;
  model?: string;
  from_model?: string;
  reason?: string;
  name?: string;
  source?: string;
  ok?: boolean;
  args?: Record<string, unknown>;
  result?: unknown;
  text?: string;
  function_calls?: Array<{ name: string; args: Record<string, unknown> }>;
  error?: string;
  [key: string]: unknown;
}

export interface VerificationChecks {
  dinner_count_ok: boolean;
  unique_recipes_ok: boolean;
  inventory_matches_mcp: boolean;
  shopping_list_file?: boolean;
}

export interface AppState {
  inventory: InventoryMap;
  customRecipes: Recipe[];
  shoppingList: ShoppingItem[];
  lastPlan: MealPlan | null;
  lastTrace: TraceEvent[];
  lastChecks: VerificationChecks | null;
  updatedAt: string;
}

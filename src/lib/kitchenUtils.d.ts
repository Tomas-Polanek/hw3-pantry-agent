import type { Ingredient, InventoryMap, Unit } from "./types";

export interface CategoryInfo {
  id: string;
  label: string;
  emoji: string;
}

export const CATEGORIES: Array<CategoryInfo & { matchers: string[] }>;

export function categorizeIngredient(name: string): CategoryInfo;
export function isLowStock(quantity: number, unit: Unit): boolean;
export function scaleQuantity(
  baseQty: number,
  servings: number,
  baseServings?: number,
  unit?: Unit
): number;

export interface EvaluatedIngredient {
  name: string;
  requiredQty: number;
  haveQty: number;
  missingQty: number;
  unit: Unit;
  ok: boolean;
}

export interface RecipeStockEvaluation {
  readyCount: number;
  totalCount: number;
  allInStock: boolean;
  items: EvaluatedIngredient[];
  missingItems: Ingredient[];
}

export function evaluateRecipeStock(
  ingredients: Ingredient[],
  inventoryMap: InventoryMap,
  servings?: number
): RecipeStockEvaluation;

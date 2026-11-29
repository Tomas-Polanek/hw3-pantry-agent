import assert from "node:assert/strict";
import test from "node:test";
import {
  categorizeIngredient,
  evaluateRecipeStock,
  isLowStock,
  scaleQuantity,
} from "./kitchenUtils.mjs";

test("categorizeIngredient groups Czech ingredients accurately", () => {
  assert.equal(categorizeIngredient("Vejce").id, "dairy");
  assert.equal(categorizeIngredient("brambory").id, "produce");
  assert.equal(categorizeIngredient("Kuřecí prsa").id, "protein");
  assert.equal(categorizeIngredient("rýže basmati").id, "grains");
  assert.equal(categorizeIngredient("olivový olej").id, "other");
});

test("isLowStock detects low quantities per unit", () => {
  assert.equal(isLowStock(2, "pcs"), true);
  assert.equal(isLowStock(3, "pcs"), false);
  assert.equal(isLowStock(150, "g"), true);
  assert.equal(isLowStock(200, "g"), false);
  assert.equal(isLowStock(200, "ml"), true);
  assert.equal(isLowStock(250, "ml"), false);
});

test("scaleQuantity scales from 2 servings cleanly", () => {
  assert.equal(scaleQuantity(400, 4, 2, "g"), 800);
  assert.equal(scaleQuantity(5, 1, 2, "pcs"), 2.5);
  assert.equal(scaleQuantity(30, 3, 2, "ml"), 45);
});

test("evaluateRecipeStock computes readiness and missing items", () => {
  const ingredients = [
    { name: "brambory", quantity: 500, unit: "g" },
    { name: "vejce", quantity: 4, unit: "pcs" },
    { name: "špenát", quantity: 150, unit: "g" },
  ];
  const inventory = {
    brambory: { quantity: 1000, unit: "g" },
    vejce: { quantity: 2, unit: "pcs" },
  };
  const res = evaluateRecipeStock(ingredients, inventory, 2);
  assert.equal(res.readyCount, 1);
  assert.equal(res.totalCount, 3);
  assert.equal(res.allInStock, false);
  assert.deepEqual(res.missingItems, [
    { name: "vejce", quantity: 2, unit: "pcs" },
    { name: "špenát", quantity: 150, unit: "g" },
  ]);

  const res4 = evaluateRecipeStock(ingredients, inventory, 4);
  assert.equal(res4.items[0].requiredQty, 1000);
  assert.equal(res4.items[0].ok, true);
  assert.equal(res4.items[1].missingQty, 6);
});

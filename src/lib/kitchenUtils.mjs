export const CATEGORIES = [
  {
    id: "dairy",
    label: "Mléčné a vejce",
    emoji: "🥛",
    matchers: ["mléko", "vejce", "sýr", "čedar", "tvaroh", "máslo", "smetana", "jogurt", "parmazán"],
  },
  {
    id: "produce",
    label: "Zelenina a bylinky",
    emoji: "🥦",
    matchers: [
      "brambor",
      "cibule",
      "česnek",
      "rajčat",
      "špenát",
      "paprika",
      "brokolice",
      "žampion",
      "citron",
      "mrkev",
      "bazalka",
      "pažitka",
      "avokád",
    ],
  },
  {
    id: "protein",
    label: "Maso, ryby a tofu",
    emoji: "🥩",
    matchers: ["kuřec", "losos", "hověz", "tofu", "šunka", "tuňák", "krůt"],
  },
  {
    id: "grains",
    label: "Přílohy a luštěniny",
    emoji: "🍝",
    matchers: ["rýže", "těstovin", "čočk", "cizrn", "fazol", "mouk", "tortill", "pečiv", "oves"],
  },
  {
    id: "other",
    label: "Oleje a ostatní",
    emoji: "🧂",
    matchers: [],
  },
];

export function categorizeIngredient(name) {
  const norm = String(name ?? "").trim().toLowerCase();
  for (const cat of CATEGORIES) {
    if (cat.matchers.some((m) => norm.includes(m))) {
      return { id: cat.id, label: cat.label, emoji: cat.emoji };
    }
  }
  const fallback = CATEGORIES[CATEGORIES.length - 1];
  return { id: fallback.id, label: fallback.label, emoji: fallback.emoji };
}

export function isLowStock(quantity, unit) {
  const qty = Number(quantity ?? 0);
  if (unit === "pcs") return qty <= 2;
  if (unit === "g") return qty <= 150;
  if (unit === "ml") return qty <= 200;
  return false;
}

export function scaleQuantity(baseQty, servings, baseServings = 2, unit = "g") {
  const raw = (Number(baseQty) * Number(servings)) / Number(baseServings);
  if (unit === "pcs") {
    return Math.max(0.5, Math.round(raw * 2) / 2);
  }
  if (raw >= 100) {
    return Math.round(raw / 5) * 5;
  }
  return Math.max(1, Math.round(raw));
}

export function evaluateRecipeStock(ingredients, inventoryMap, servings = 2) {
  const inv = inventoryMap || {};
  const items = [];
  const missingItems = [];

  for (const ing of ingredients || []) {
    const key = String(ing.name ?? "").trim().toLowerCase();
    const requiredQty = scaleQuantity(ing.quantity, servings, 2, ing.unit);
    const entry = inv[key];
    const sameUnit = Boolean(entry && entry.unit === ing.unit);
    const haveQty = sameUnit ? Math.round(Number(entry.quantity) * 100) / 100 : 0;
    const missingQty = Math.max(0, Math.round((requiredQty - haveQty) * 100) / 100);
    const ok = missingQty === 0;
    items.push({
      name: key,
      requiredQty,
      haveQty,
      missingQty,
      unit: ing.unit,
      ok,
    });
    if (!ok) {
      missingItems.push({ name: key, quantity: missingQty, unit: ing.unit });
    }
  }

  const readyCount = items.filter((i) => i.ok).length;
  return {
    readyCount,
    totalCount: items.length,
    allInStock: items.length > 0 && readyCount === items.length,
    items,
    missingItems,
  };
}

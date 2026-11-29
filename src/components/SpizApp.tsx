"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  BookOpen,
  Check,
  ChefHat,
  ChevronDown,
  ChevronUp,
  Cpu,
  Lock,
  Minus,
  Moon,
  Package,
  Plus,
  Share2,
  ShoppingCart,
  Sparkles,
  Sun,
  Trash2,
  Unlock,
} from "lucide-react";
import { BottomSheet } from "@/components/BottomSheet";
import { CookingModal } from "@/components/CookingModal";
import { TechPanel, type AuthStatus, type ThemeMode } from "@/components/TechPanel";
import {
  CATEGORIES,
  categorizeIngredient,
  evaluateRecipeStock,
  isLowStock,
} from "@/lib/kitchenUtils.mjs";
import {
  DIET_OPTIONS,
  type AppState,
  type Ingredient,
  type Recipe,
  type Unit,
} from "@/lib/types";

type TabId = "planner" | "pantry" | "shopping" | "recipes" | "tech";

const STORAGE_KEY = "spiz_state_v1";
const THEME_KEY = "spiz_theme_v1";

const STAPLE_PRESETS: Array<{ name: string; quantity: number; unit: Unit }> = [
  { name: "vejce", quantity: 10, unit: "pcs" },
  { name: "mléko", quantity: 1000, unit: "ml" },
  { name: "máslo", quantity: 250, unit: "g" },
  { name: "brambory", quantity: 1000, unit: "g" },
  { name: "kuřecí prsa", quantity: 500, unit: "g" },
  { name: "těstoviny", quantity: 500, unit: "g" },
  { name: "rýže basmati", quantity: 500, unit: "g" },
  { name: "krájená rajčata", quantity: 400, unit: "g" },
];

const PLANNER_PRESETS = [
  { label: "⚡ Rychlovka do 25 min", text: "rychlá jídla do 25 minut" },
  { label: "🏠 Co nejvíc ze spíže", text: "využij co nejvíce surovin, které už jsou ve spíži" },
  { label: "💪 Víc bílkovin", text: "jídla bohatá na bílkoviny" },
  { label: "🍲 Česká klasika", text: "domácí a česká klasika" },
];

function unitLabel(u: Unit): string {
  return u === "pcs" ? "ks" : u;
}

function stepSizeFor(u: Unit): number {
  return u === "pcs" ? 1 : 100;
}

interface CookingTarget {
  title: string;
  day?: number;
  ingredients: Ingredient[];
  steps: string[];
}

export function SpizApp() {
  const [tab, setTab] = useState<TabId>("planner");
  const [theme, setTheme] = useState<ThemeMode>("system");
  const [auth, setAuth] = useState<AuthStatus>({
    pinRequired: false,
    authenticated: true,
    hasServerGeminiKey: true,
    allowByok: false,
  });
  const [pinInput, setPinInput] = useState("");
  const [byokKey, setByokKey] = useState("");

  const [state, setState] = useState<AppState | null>(null);
  const [builtInRecipes, setBuiltInRecipes] = useState<Recipe[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  // Planner state
  const [dinnersCount, setDinnersCount] = useState(3);
  const [servings, setServings] = useState(2);
  const [selectedDiets, setSelectedDiets] = useState<string[]>(["vegetarian"]);
  const [note, setNote] = useState("");
  const [simulateWeek, setSimulateWeek] = useState(false);
  const [expandedDay, setExpandedDay] = useState<number | null>(1);

  // Pantry state + bottom sheet
  const [pantryQuery, setPantryQuery] = useState("");
  const [pantryFilter, setPantryFilter] = useState<string>("all");
  const [pantrySheetOpen, setPantrySheetOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [newQty, setNewQty] = useState("200");
  const [newUnit, setNewUnit] = useState<Unit>("g");

  // Shopping state + bottom sheet
  const [shopSheetOpen, setShopSheetOpen] = useState(false);
  const [showBasketItems, setShowBasketItems] = useState(false);
  const [shopName, setShopName] = useState("");
  const [shopQty, setShopQty] = useState("1");
  const [shopUnit, setShopUnit] = useState<Unit>("pcs");

  // Recipes state + bottom sheet
  const [recipeOnlyReady, setRecipeOnlyReady] = useState(false);
  const [recipeDietFilter, setRecipeDietFilter] = useState<string>("all");
  const [recipeSheetOpen, setRecipeSheetOpen] = useState(false);
  const [recName, setRecName] = useState("");
  const [recTags, setRecTags] = useState<string[]>(["vegetarian"]);
  const [recIngText, setRecIngText] = useState("brambory:500:g\nvejce:4:pcs");
  const [recStepsText, setRecStepsText] = useState(
    "Nakrájej suroviny.\nUpeč nebo orestuj dozlatova."
  );

  // Cooking modal target
  const [cookingTarget, setCookingTarget] = useState<CookingTarget | null>(null);

  function notify(kind: "ok" | "err", text: string) {
    setToast({ kind, text });
  }

  function applyTheme(mode: ThemeMode) {
    setTheme(mode);
    try {
      localStorage.setItem(THEME_KEY, mode);
    } catch {
      // ignore
    }
    if (mode === "system") {
      document.documentElement.removeAttribute("data-theme");
    } else {
      document.documentElement.setAttribute("data-theme", mode);
    }
  }

  function cycleThemeQuick() {
    const next: ThemeMode = theme === "system" ? "dark" : theme === "dark" ? "light" : "system";
    applyTheme(next);
  }

  async function refreshAll() {
    setLoading(true);
    try {
      const authRes = await fetch("/api/auth");
      const authJson = (await authRes.json()) as AuthStatus;
      setAuth(authJson);

      if (!authJson.pinRequired || authJson.authenticated) {
        const res = await fetch("/api/pantry");
        const data = await res.json();
        if (data.ok && data.state) {
          setState(data.state);
          setBuiltInRecipes(data.builtInRecipes ?? []);
          try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(data.state));
          } catch {
            // ignore
          }
        }
      }
    } catch {
      try {
        const cached = localStorage.getItem(STORAGE_KEY);
        if (cached) setState(JSON.parse(cached));
      } catch {
        // ignore
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    try {
      const savedTheme = (localStorage.getItem(THEME_KEY) as ThemeMode | null) ?? "system";
      applyTheme(savedTheme);
    } catch {
      // ignore
    }
    void refreshAll();
  }, []);

  useEffect(() => {
    if (!state) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // ignore
    }
  }, [state]);

  async function handlePinSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await fetch("/api/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin: pinInput }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify("err", data.error || "Neplatný PIN.");
        return;
      }
      setPinInput("");
      notify("ok", "Aplikace odemčena.");
      await refreshAll();
    } finally {
      setBusy(false);
    }
  }

  async function handleLock() {
    await fetch("/api/auth", { method: "DELETE" });
    setAuth((prev) => ({ ...prev, authenticated: false }));
  }

  async function pantryAction(payload: Record<string, unknown>, successMsg?: string) {
    setBusy(true);
    try {
      const res = await fetch("/api/pantry", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...payload, clientState: state }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        notify("err", data.error || "Operace se nezdařila.");
        return null;
      }
      setState(data.state);
      if (data.builtInRecipes) setBuiltInRecipes(data.builtInRecipes);
      if (successMsg) notify("ok", successMsg);
      return data;
    } catch {
      notify("err", "Nepodařilo se spojit se serverem.");
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function handleRunAgent(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setToast(null);
    try {
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (byokKey.trim()) headers["x-gemini-api-key"] = byokKey.trim();

      const res = await fetch("/api/agent/plan", {
        method: "POST",
        headers,
        body: JSON.stringify({
          dinnersCount,
          diets: selectedDiets,
          note: servings !== 2 ? `${note ? `${note}; ` : ""}počet porcí: ${servings}` : note,
          simulateWeek,
          clientState: state,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        notify("err", data.error || "Agent nevrátil jídelníček.");
        return;
      }
      setState(data.state);
      setExpandedDay(1);
      notify(
        "ok",
        `Jídelníček na ${data.state.lastPlan?.dinners?.length ?? dinnersCount} večeří je připravený.`
      );
    } catch {
      notify("err", "Chyba při komunikaci s AI plánovačem.");
    } finally {
      setBusy(false);
    }
  }

  const inventoryMap = state?.inventory ?? {};

  const pantryDecorated = useMemo(() => {
    const q = pantryQuery.trim().toLowerCase();
    return Object.entries(inventoryMap)
      .map(([name, entry]) => {
        const cat = categorizeIngredient(name);
        const low = isLowStock(entry.quantity, entry.unit);
        return { name, ...entry, category: cat, low };
      })
      .filter((item) => {
        if (q && !item.name.includes(q)) return false;
        if (pantryFilter === "low") return item.low;
        if (pantryFilter !== "all" && item.category.id !== pantryFilter) return false;
        return true;
      })
      .sort((a, b) => a.name.localeCompare(b.name, "cs"));
  }, [inventoryMap, pantryQuery, pantryFilter]);

  const lowStockCount = useMemo(
    () =>
      Object.values(inventoryMap).filter((entry) => isLowStock(entry.quantity, entry.unit)).length,
    [inventoryMap]
  );

  const shoppingListWithIdx = useMemo(
    () => (state?.shoppingList ?? []).map((item, originalIndex) => ({ ...item, originalIndex })),
    [state?.shoppingList]
  );
  const uncheckedShopping = useMemo(
    () => shoppingListWithIdx.filter((i) => !i.checked),
    [shoppingListWithIdx]
  );
  const checkedShopping = useMemo(
    () => shoppingListWithIdx.filter((i) => i.checked),
    [shoppingListWithIdx]
  );
  const totalShopping = shoppingListWithIdx.length;
  const checkedCount = checkedShopping.length;
  const shoppingProgressPct =
    totalShopping > 0 ? Math.round((checkedCount / totalShopping) * 100) : 0;

  const allRecipes = useMemo(() => {
    const list = [...(state?.customRecipes ?? []), ...builtInRecipes];
    return list
      .map((r) => ({
        recipe: r,
        stock: evaluateRecipeStock(r.ingredients, inventoryMap, servings),
      }))
      .filter(({ recipe, stock }) => {
        if (recipeDietFilter !== "all") {
          const tags = new Set(recipe.tags);
          if (recipeDietFilter === "pescatarian" && tags.has("vegetarian")) {
            tags.add("pescatarian");
          }
          if (!tags.has(recipeDietFilter)) return false;
        }
        if (recipeOnlyReady && !stock.allInStock) return false;
        return true;
      })
      .sort((a, b) => Number(b.stock.allInStock) - Number(a.stock.allInStock));
  }, [state?.customRecipes, builtInRecipes, inventoryMap, servings, recipeDietFilter, recipeOnlyReady]);

  async function shareOrCopyShoppingList() {
    const txt = shoppingListWithIdx
      .map((i) => `${i.checked ? "✓" : "•"} ${i.name} — ${i.quantity} ${unitLabel(i.unit)}`)
      .join("\n");
    if (typeof navigator !== "undefined" && navigator.share) {
      try {
        await navigator.share({ title: "Nákupní seznam — Spíž AI", text: txt });
        return;
      } catch {
        // fallback to clipboard
      }
    }
    await navigator.clipboard?.writeText(txt);
    notify("ok", "Nákupní seznam zkopírován do schránky.");
  }

  if (auth.pinRequired && !auth.authenticated) {
    return (
      <div className="main-area" style={{ maxWidth: 460, paddingTop: 72 }}>
        <div className="bg-ambient" />
        <div className="glass-card stack" style={{ position: "relative", zIndex: 1 }}>
          <div className="row">
            <div className="brand-badge">
              <Lock size={18} />
            </div>
            <div>
              <h2 style={{ margin: 0, fontSize: 20 }}>Spíž AI je uzamčena</h2>
              <p style={{ margin: 0, fontSize: 13, color: "var(--text-secondary)" }}>
                Zadej přístupový PIN pro odemčení spíže a AI plánovače.
              </p>
            </div>
          </div>
          {toast && (
            <div
              className="toast"
              style={{ borderColor: toast.kind === "err" ? "var(--danger)" : "var(--success)" }}
            >
              {toast.text}
            </div>
          )}
          <form onSubmit={handlePinSubmit} className="stack">
            <div>
              <label className="field-label">Přístupový PIN</label>
              <input
                type="password"
                className="input"
                value={pinInput}
                onChange={(e) => setPinInput(e.target.value)}
                placeholder="Zadej PIN…"
                autoFocus
              />
            </div>
            <button type="submit" className="btn btn-primary" disabled={busy || !pinInput}>
              <Unlock size={16} /> Odemknout aplikaci
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="bg-ambient" />

      {/* Mobilní horní lišta s rychlým přístupem k Technickému panelu */}
      <header className="mobile-topbar">
        <div className="row" style={{ gap: 10 }}>
          <div className="brand-badge" style={{ width: 32, height: 32, borderRadius: 10 }}>
            <ChefHat size={17} />
          </div>
          <div>
            <strong style={{ fontSize: 15 }}>Spíž AI</strong>
            <div style={{ fontSize: 11, color: "var(--text-secondary)" }}>
              {Object.keys(inventoryMap).length} surovin · {uncheckedShopping.length} k nákupu
            </div>
          </div>
        </div>
        <div className="row" style={{ gap: 6 }}>
          <button
            type="button"
            className="btn btn-sm"
            aria-label="Přepnout motiv"
            onClick={cycleThemeQuick}
          >
            {theme === "dark" ? <Moon size={15} /> : <Sun size={15} />}
          </button>
          <button
            type="button"
            className={`btn btn-sm ${tab === "tech" ? "btn-primary" : ""}`}
            onClick={() => setTab(tab === "tech" ? "planner" : "tech")}
          >
            <Cpu size={15} />
            <span>Technické</span>
          </button>
        </div>
      </header>

      <div className="app-shell">
        <aside className="sidebar">
          <div className="brand">
            <div className="brand-badge">
              <ChefHat size={20} />
            </div>
            <div>
              <h1>Spíž AI</h1>
              <p>Domácí zásoby &amp; jídelníček</p>
            </div>
          </div>

          <nav className="nav-list">
            <button
              type="button"
              className={`nav-btn ${tab === "planner" ? "active" : ""}`}
              onClick={() => setTab("planner")}
            >
              <span className="nav-left">
                <Sparkles size={17} /> Jídelníček
              </span>
              {state?.lastPlan && <span className="pill-count">{state.lastPlan.dinners.length}</span>}
            </button>
            <button
              type="button"
              className={`nav-btn ${tab === "pantry" ? "active" : ""}`}
              onClick={() => setTab("pantry")}
            >
              <span className="nav-left">
                <Package size={17} /> Spíž
              </span>
              <span className="pill-count">{Object.keys(inventoryMap).length}</span>
            </button>
            <button
              type="button"
              className={`nav-btn ${tab === "shopping" ? "active" : ""}`}
              onClick={() => setTab("shopping")}
            >
              <span className="nav-left">
                <ShoppingCart size={17} /> Nákup
              </span>
              <span className="pill-count">{uncheckedShopping.length}</span>
            </button>
            <button
              type="button"
              className={`nav-btn ${tab === "recipes" ? "active" : ""}`}
              onClick={() => setTab("recipes")}
            >
              <span className="nav-left">
                <BookOpen size={17} /> Recepty
              </span>
              <span className="pill-count">{allRecipes.length}</span>
            </button>
          </nav>

          {/* Oddělená technická / MCP komponenta vlevo dole */}
          <button
            type="button"
            className={`sidebar-tech-card ${tab === "tech" ? "active" : ""}`}
            onClick={() => setTab("tech")}
          >
            <span className="nav-left">
              <Cpu size={16} /> Technické &amp; MCP
            </span>
            <span className="row" style={{ gap: 6 }}>
              <span className="status-dot" title="Server připraven" />
              <span style={{ fontSize: 11, color: "var(--text-secondary)" }}>v0.3.0</span>
            </span>
          </button>

          <div className="sidebar-footer">
            <div className="row" style={{ justifyContent: "space-between" }}>
              <span>Gemini API</span>
              <span className={`badge ${auth.hasServerGeminiKey ? "ok" : "warn"}`}>
                {auth.hasServerGeminiKey ? "Server OK" : "Chybí"}
              </span>
            </div>
            <div className="row" style={{ justifyContent: "space-between" }}>
              <span>Režim</span>
              <span>{simulateWeek ? "Simulace HW3" : "Domácí"}</span>
            </div>
          </div>
        </aside>

        <main className="main-area">
          {toast && (
            <div
              className="toast"
              style={{
                marginBottom: 16,
                borderColor: toast.kind === "err" ? "var(--danger)" : "var(--success)",
              }}
            >
              {toast.text}
            </div>
          )}

          {loading && !state ? (
            <div className="glass-card">Načítám domácí spíž…</div>
          ) : (
            <>
              {/* -------------------- TAB 1: PLANNER -------------------- */}
              {tab === "planner" && (
                <div className="stack">
                  <div className="page-header">
                    <div>
                      <h2>Jídelníček na míru</h2>
                      <p>
                        Vyber počet večerů a diety — AI poskládá menu ze zásob a dopíše jen chybějící nákup.
                      </p>
                    </div>
                  </div>

                  <form onSubmit={handleRunAgent} className="glass-card stack">
                    <div className="grid-2">
                      <div>
                        <label className="field-label">Počet večeří ({dinnersCount})</label>
                        <div className="row">
                          {[1, 2, 3, 4, 5, 6, 7].map((num) => (
                            <button
                              key={num}
                              type="button"
                              className={`chip ${dinnersCount === num ? "selected" : ""}`}
                              onClick={() => setDinnersCount(num)}
                            >
                              {num}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div>
                        <label className="field-label">Počet porcí ({servings})</label>
                        <div className="row">
                          {[1, 2, 3, 4, 5, 6].map((num) => (
                            <button
                              key={num}
                              type="button"
                              className={`chip ${servings === num ? "selected" : ""}`}
                              onClick={() => setServings(num)}
                            >
                              {num}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>

                    <div>
                      <label className="field-label">Dietní preference</label>
                      <div className="quick-chips-scroll">
                        {DIET_OPTIONS.map((d) => {
                          const active = selectedDiets.includes(d.id);
                          return (
                            <button
                              key={d.id}
                              type="button"
                              className={`chip ${active ? "selected" : ""}`}
                              onClick={() =>
                                setSelectedDiets((prev) =>
                                  active ? prev.filter((x) => x !== d.id) : [...prev, d.id]
                                )
                              }
                            >
                              {active && <Check size={13} />} {d.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div>
                      <label className="field-label">Rychlé předvolby &amp; poznámka</label>
                      <div className="quick-chips-scroll" style={{ marginBottom: 8 }}>
                        {PLANNER_PRESETS.map((p) => (
                          <button
                            key={p.label}
                            type="button"
                            className={`chip ${note === p.text ? "selected" : ""}`}
                            onClick={() => setNote(note === p.text ? "" : p.text)}
                          >
                            {p.label}
                          </button>
                        ))}
                      </div>
                      <input
                        className="input"
                        value={note}
                        onChange={(e) => setNote(e.target.value)}
                        placeholder="Vlastní přání, např. využít brambory a vejce…"
                        maxLength={300}
                      />
                    </div>

                    <div className="row" style={{ justifyContent: "space-between" }}>
                      <span style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                        {simulateWeek
                          ? "Aktivní testovací režim: simuluje nákup i odpočet týdne."
                          : "Zásoby se odečtou až po kliknutí na tlačítko Vařit / Uvařeno."}
                      </span>
                      <button type="submit" className="btn btn-primary" disabled={busy}>
                        <Sparkles size={16} />
                        {busy ? "Plánuji menu…" : "Navrhnout jídelníček"}
                      </button>
                    </div>
                  </form>

                  {state?.lastPlan && (
                    <div className="glass-card stack">
                      <div className="row" style={{ justifyContent: "space-between" }}>
                        <div>
                          <h3 style={{ margin: 0 }}>
                            Tvoje menu ({state.lastPlan.dinners.length} večeří)
                          </h3>
                          <p style={{ margin: "4px 0 0", fontSize: 13, color: "var(--text-secondary)" }}>
                            {state.lastPlan.notes}
                          </p>
                        </div>
                        {uncheckedShopping.length > 0 && (
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => setTab("shopping")}
                          >
                            <ShoppingCart size={14} /> K nákupu: {uncheckedShopping.length}
                          </button>
                        )}
                      </div>

                      <div className="stack">
                        {state.lastPlan.dinners.map((d) => {
                          const open = expandedDay === d.day;
                          const stock = evaluateRecipeStock(d.ingredients, inventoryMap, servings);
                          return (
                            <div key={`${d.day}-${d.recipe_name}`} className="dinner-card">
                              <div className="row" style={{ justifyContent: "space-between" }}>
                                <button
                                  type="button"
                                  onClick={() => setExpandedDay(open ? null : d.day)}
                                  style={{
                                    background: "none",
                                    border: "none",
                                    color: "var(--text)",
                                    fontSize: 16,
                                    fontWeight: 700,
                                    cursor: "pointer",
                                    padding: 0,
                                    textAlign: "left",
                                  }}
                                >
                                  Den {d.day}: {d.recipe_name}
                                </button>
                                <span className={`badge ${stock.allInStock ? "ok" : "warn"}`}>
                                  {stock.allInStock
                                    ? `Vše doma (${stock.readyCount}/${stock.totalCount})`
                                    : `Chybí ${stock.missingItems.length} surovin`}
                                </span>
                              </div>

                              <div className="row">
                                {stock.items.map((ing) => (
                                  <span
                                    key={ing.name}
                                    className={`badge ${ing.ok ? "ok" : "warn"}`}
                                  >
                                    {ing.name}: {ing.requiredQty} {unitLabel(ing.unit)}
                                  </span>
                                ))}
                              </div>

                              {open && (
                                <ol style={{ margin: "4px 0 0", paddingLeft: 20, fontSize: 14 }}>
                                  {d.steps.map((s, idx) => (
                                    <li key={idx} style={{ marginBottom: 4 }}>
                                      {s}
                                    </li>
                                  ))}
                                </ol>
                              )}

                              <div className="row" style={{ justifyContent: "flex-end", gap: 8 }}>
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  onClick={() =>
                                    setCookingTarget({
                                      title: d.recipe_name,
                                      day: d.day,
                                      ingredients: d.ingredients,
                                      steps: d.steps,
                                    })
                                  }
                                >
                                  <ChefHat size={14} /> Vařit krok za krokem
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-sm btn-success"
                                  disabled={busy}
                                  onClick={() =>
                                    void pantryAction(
                                      {
                                        action: "cook_recipe",
                                        ingredients: stock.items.map((i) => ({
                                          name: i.name,
                                          quantity: i.requiredQty,
                                          unit: i.unit,
                                        })),
                                      },
                                      `Suroviny pro „${d.recipe_name}“ odečteny ze spíže.`
                                    )
                                  }
                                >
                                  <Check size={14} /> Uvařeno
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* -------------------- TAB 2: PANTRY -------------------- */}
              {tab === "pantry" && (
                <div className="stack">
                  <div className="page-header">
                    <div>
                      <h2>Domácí spíž</h2>
                      <p>
                        {Object.keys(inventoryMap).length} položek skladem
                        {lowStockCount > 0 ? ` · ${lowStockCount} dochází` : ""}.
                      </p>
                    </div>
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={() => setPantrySheetOpen(true)}
                    >
                      <Plus size={16} /> Přidat surovinu
                    </button>
                  </div>

                  <div className="glass-card stack">
                    <input
                      className="input"
                      value={pantryQuery}
                      onChange={(e) => setPantryQuery(e.target.value)}
                      placeholder="Hledat ve spíži…"
                    />
                    <div className="quick-chips-scroll">
                      <button
                        type="button"
                        className={`chip ${pantryFilter === "all" ? "selected" : ""}`}
                        onClick={() => setPantryFilter("all")}
                      >
                        Vše ({Object.keys(inventoryMap).length})
                      </button>
                      <button
                        type="button"
                        className={`chip ${pantryFilter === "low" ? "selected" : ""}`}
                        onClick={() => setPantryFilter("low")}
                      >
                        ⚠️ Dochází ({lowStockCount})
                      </button>
                      {CATEGORIES.map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          className={`chip ${pantryFilter === c.id ? "selected" : ""}`}
                          onClick={() => setPantryFilter(c.id)}
                        >
                          {c.emoji} {c.label}
                        </button>
                      ))}
                    </div>

                    {pantryDecorated.length === 0 ? (
                      <p style={{ color: "var(--text-secondary)", margin: 0 }}>
                        Žádná položka neodpovídá filtru.
                      </p>
                    ) : (
                      <div className="stack" style={{ gap: 8 }}>
                        {pantryDecorated.map((item) => {
                          const step = stepSizeFor(item.unit);
                          return (
                            <div key={item.name} className="pantry-row">
                              <div>
                                <div className="row" style={{ gap: 6 }}>
                                  <span aria-hidden="true">{item.category.emoji}</span>
                                  <strong style={{ textTransform: "capitalize" }}>{item.name}</strong>
                                  {item.low && <span className="badge warn">Dochází</span>}
                                </div>
                                <div style={{ fontSize: 13, color: "var(--text-secondary)" }}>
                                  {item.quantity} {unitLabel(item.unit)}
                                </div>
                              </div>
                              <div className="row" style={{ gap: 6 }}>
                                {item.low && (
                                  <button
                                    type="button"
                                    className="btn btn-sm"
                                    disabled={busy}
                                    onClick={() =>
                                      void pantryAction(
                                        {
                                          action: "add_shopping",
                                          name: item.name,
                                          quantity: item.unit === "pcs" ? 4 : 500,
                                          unit: item.unit,
                                        },
                                        `„${item.name}“ přidáno na nákup.`
                                      )
                                    }
                                  >
                                    + Na nákup
                                  </button>
                                )}
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  disabled={busy}
                                  aria-label={`Odečíst ${item.name}`}
                                  onClick={() =>
                                    void pantryAction({
                                      action: "deduct",
                                      name: item.name,
                                      quantity: Math.min(step, item.quantity),
                                      unit: item.unit,
                                    })
                                  }
                                >
                                  <Minus size={14} />
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  disabled={busy}
                                  aria-label={`Přidat ${item.name}`}
                                  onClick={() =>
                                    void pantryAction({
                                      action: "add",
                                      name: item.name,
                                      quantity: step,
                                      unit: item.unit,
                                    })
                                  }
                                >
                                  <Plus size={14} />
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-sm btn-danger"
                                  disabled={busy}
                                  aria-label={`Smazat ${item.name}`}
                                  onClick={() =>
                                    void pantryAction({
                                      action: "deduct",
                                      name: item.name,
                                      quantity: item.quantity,
                                      unit: item.unit,
                                    })
                                  }
                                >
                                  <Trash2 size={14} />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* -------------------- TAB 3: SHOPPING LIST -------------------- */}
              {tab === "shopping" && (
                <div className="stack">
                  <div className="page-header">
                    <div>
                      <h2>Nákupní seznam</h2>
                      <p>Odškrtávej v obchodě jedním klepnutím a po návratu vše naskladni do spíže.</p>
                    </div>
                    <div className="row">
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={totalShopping === 0}
                        onClick={() => void shareOrCopyShoppingList()}
                      >
                        <Share2 size={14} /> Sdílet
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-danger"
                        disabled={busy || totalShopping === 0}
                        onClick={() =>
                          void pantryAction({ action: "clear_shopping" }, "Nákupní seznam vyčištěn.")
                        }
                      >
                        <Trash2 size={14} /> Vyčistit
                      </button>
                    </div>
                  </div>

                  {totalShopping > 0 && (
                    <div className="glass-card stack" style={{ gap: 10 }}>
                      <div className="row" style={{ justifyContent: "space-between" }}>
                        <strong style={{ fontSize: 14 }}>
                          V košíku {checkedCount} z {totalShopping} položek
                        </strong>
                        <span className="badge ok">{shoppingProgressPct} %</span>
                      </div>
                      <div className="progress-track">
                        <div
                          className="progress-fill"
                          style={{ width: `${shoppingProgressPct}%` }}
                        />
                      </div>
                    </div>
                  )}

                  <div className="glass-card stack" style={{ gap: 10 }}>
                    <div className="row" style={{ justifyContent: "space-between" }}>
                      <h3 style={{ margin: 0, fontSize: 16 }}>
                        Zbývá koupit ({uncheckedShopping.length})
                      </h3>
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        onClick={() => setShopSheetOpen(true)}
                      >
                        <Plus size={14} /> Přidat položku
                      </button>
                    </div>

                    {totalShopping === 0 ? (
                      <p style={{ color: "var(--text-secondary)", margin: 0 }}>
                        Nákupní seznam je prázdný. Spusť AI plánovač nebo přidej položku ručně.
                      </p>
                    ) : uncheckedShopping.length === 0 ? (
                      <p style={{ color: "var(--success)", margin: 0, fontWeight: 600 }}>
                        Všechno máš v košíku! Klikni dole na „Naskladnit koupené“.
                      </p>
                    ) : (
                      <div className="stack" style={{ gap: 8 }}>
                        {uncheckedShopping.map((item) => (
                          <button
                            key={`${item.name}-${item.originalIndex}`}
                            type="button"
                            className="pantry-row"
                            style={{ cursor: "pointer", textAlign: "left" }}
                            onClick={() =>
                              void pantryAction({
                                action: "toggle_shopping",
                                index: item.originalIndex,
                              })
                            }
                          >
                            <div className="row">
                              <span
                                className="badge"
                                style={{ width: 26, height: 26, justifyContent: "center", padding: 0 }}
                              />
                              <span style={{ fontWeight: 600, textTransform: "capitalize" }}>
                                {item.name}
                              </span>
                            </div>
                            <strong>
                              {item.quantity} {unitLabel(item.unit)}
                            </strong>
                          </button>
                        ))}
                      </div>
                    )}

                    {checkedShopping.length > 0 && (
                      <div style={{ paddingTop: 8, borderTop: "1px solid var(--border)" }}>
                        <button
                          type="button"
                          className="btn btn-sm"
                          style={{ width: "100%", justifyContent: "space-between" }}
                          onClick={() => setShowBasketItems((v) => !v)}
                        >
                          <span>V košíku ({checkedShopping.length})</span>
                          {showBasketItems ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                        </button>
                        {showBasketItems && (
                          <div className="stack" style={{ gap: 8, marginTop: 10 }}>
                            {checkedShopping.map((item) => (
                              <button
                                key={`${item.name}-${item.originalIndex}`}
                                type="button"
                                className="pantry-row"
                                style={{ cursor: "pointer", textAlign: "left", opacity: 0.65 }}
                                onClick={() =>
                                  void pantryAction({
                                    action: "toggle_shopping",
                                    index: item.originalIndex,
                                  })
                                }
                              >
                                <div className="row">
                                  <span
                                    className="badge ok"
                                    style={{
                                      width: 26,
                                      height: 26,
                                      justifyContent: "center",
                                      padding: 0,
                                    }}
                                  >
                                    <Check size={14} />
                                  </span>
                                  <span
                                    style={{
                                      fontWeight: 600,
                                      textDecoration: "line-through",
                                      textTransform: "capitalize",
                                    }}
                                  >
                                    {item.name}
                                  </span>
                                </div>
                                <strong>
                                  {item.quantity} {unitLabel(item.unit)}
                                </strong>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {checkedCount > 0 && (
                    <div className="sticky-cart-bar">
                      <span style={{ fontSize: 13, fontWeight: 600 }}>
                        Koupeno {checkedCount} položek
                      </span>
                      <button
                        type="button"
                        className="btn btn-success"
                        disabled={busy}
                        onClick={() =>
                          void pantryAction(
                            { action: "restock_bought" },
                            `Naskladněno ${checkedCount} položek do spíže.`
                          )
                        }
                      >
                        <Check size={16} /> Naskladnit koupené ({checkedCount})
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* -------------------- TAB 4: RECIPES -------------------- */}
              {tab === "recipes" && (
                <div className="stack">
                  <div className="page-header">
                    <div>
                      <h2>Recepty &amp; Kuchařka</h2>
                      <p>U každého receptu hned vidíš, kolik surovin máš doma (pro {servings} porce).</p>
                    </div>
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={() => setRecipeSheetOpen(true)}
                    >
                      <Plus size={16} /> Vlastní recept
                    </button>
                  </div>

                  <div className="glass-card stack" style={{ gap: 12 }}>
                    <div className="row" style={{ justifyContent: "space-between" }}>
                      <button
                        type="button"
                        className={`chip ${recipeOnlyReady ? "selected" : ""}`}
                        onClick={() => setRecipeOnlyReady((v) => !v)}
                      >
                        {recipeOnlyReady && <Check size={13} />} 🟢 Uvařím hned ze spíže
                      </button>
                      <div className="row" style={{ gap: 6 }}>
                        <span style={{ fontSize: 12, color: "var(--text-secondary)" }}>Porce:</span>
                        {[1, 2, 3, 4].map((n) => (
                          <button
                            key={n}
                            type="button"
                            className={`chip ${servings === n ? "selected" : ""}`}
                            onClick={() => setServings(n)}
                          >
                            {n}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="quick-chips-scroll">
                      <button
                        type="button"
                        className={`chip ${recipeDietFilter === "all" ? "selected" : ""}`}
                        onClick={() => setRecipeDietFilter("all")}
                      >
                        Všechny recepty
                      </button>
                      {DIET_OPTIONS.map((d) => (
                        <button
                          key={d.id}
                          type="button"
                          className={`chip ${recipeDietFilter === d.id ? "selected" : ""}`}
                          onClick={() => setRecipeDietFilter(d.id)}
                        >
                          {d.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {allRecipes.length === 0 ? (
                    <div className="glass-card">
                      Žádný recept nesplňuje vybraný filtr (zkus vypnout „Uvařím hned ze spíže“).
                    </div>
                  ) : (
                    <div className="grid-2">
                      {allRecipes.map(({ recipe, stock }) => (
                        <div key={recipe.name} className="glass-card stack" style={{ gap: 12 }}>
                          <div className="row" style={{ justifyContent: "space-between" }}>
                            <strong style={{ fontSize: 17 }}>{recipe.name}</strong>
                            <span className={`badge ${stock.allInStock ? "ok" : "warn"}`}>
                              {stock.allInStock
                                ? `Vše doma (${stock.readyCount}/${stock.totalCount})`
                                : `Máš ${stock.readyCount}/${stock.totalCount}`}
                            </span>
                          </div>

                          <div className="row">
                            {recipe.tags.length > 0 ? (
                              recipe.tags.map((t) => (
                                <span key={t} className="badge">
                                  {t}
                                </span>
                              ))
                            ) : (
                              <span className="badge">klasika</span>
                            )}
                          </div>

                          <div className="row">
                            {stock.items.map((ing) => (
                              <span key={ing.name} className={`badge ${ing.ok ? "ok" : "warn"}`}>
                                {ing.name}: {ing.requiredQty} {unitLabel(ing.unit)}
                              </span>
                            ))}
                          </div>

                          <div className="row" style={{ marginTop: "auto", justifyContent: "space-between" }}>
                            {!stock.allInStock ? (
                              <button
                                type="button"
                                className="btn btn-sm"
                                disabled={busy}
                                onClick={() =>
                                  void pantryAction(
                                    { action: "add_shopping_batch", items: stock.missingItems },
                                    `Chybějící suroviny (${stock.missingItems.length}) přidány na nákup.`
                                  )
                                }
                              >
                                <ShoppingCart size={13} /> Chybějící na nákup
                              </button>
                            ) : (
                              <span />
                            )}
                            <button
                              type="button"
                              className="btn btn-sm btn-primary"
                              onClick={() =>
                                setCookingTarget({
                                  title: recipe.name,
                                  ingredients: recipe.ingredients,
                                  steps: recipe.steps,
                                })
                              }
                            >
                              <ChefHat size={14} /> Vařit
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* -------------------- TAB 5: SEPARATE TECH PANEL -------------------- */}
              {tab === "tech" && (
                <TechPanel
                  auth={auth}
                  theme={theme}
                  onChangeTheme={applyTheme}
                  onLock={handleLock}
                  byokKey={byokKey}
                  onChangeByokKey={setByokKey}
                  simulateWeek={simulateWeek}
                  onChangeSimulateWeek={setSimulateWeek}
                  lastTrace={state?.lastTrace ?? []}
                  lastChecks={state?.lastChecks ?? null}
                  busy={busy}
                  onResetInventory={() =>
                    void pantryAction({ action: "reset" }, "Spíž obnovena na výchozí zásoby.")
                  }
                  onNotify={notify}
                />
              )}
            </>
          )}
        </main>
      </div>

      {/* Bottom Sheet: Přidat surovinu do spíže */}
      <BottomSheet
        open={pantrySheetOpen}
        title="Přidat do spíže"
        subtitle="Klepni na rychlou položku nebo zadej vlastní surovinu."
        onClose={() => setPantrySheetOpen(false)}
      >
        <div>
          <span className="field-label">Rychlé doplnění</span>
          <div className="quick-chips-scroll">
            {STAPLE_PRESETS.map((p) => (
              <button
                key={p.name}
                type="button"
                className="chip"
                disabled={busy}
                onClick={() =>
                  void pantryAction(
                    { action: "add", name: p.name, quantity: p.quantity, unit: p.unit },
                    `Přidáno: ${p.name} (${p.quantity} ${unitLabel(p.unit)})`
                  )
                }
              >
                + {p.name} ({p.quantity} {unitLabel(p.unit)})
              </button>
            ))}
          </div>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void pantryAction(
              { action: "add", name: newName, quantity: Number(newQty), unit: newUnit },
              `Přidáno: ${newName}`
            ).then((res) => {
              if (res) {
                setNewName("");
                setPantrySheetOpen(false);
              }
            });
          }}
          className="stack"
        >
          <div>
            <label className="field-label">Název suroviny</label>
            <input
              className="input"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="např. rajčata, ovesné vločky…"
              required
            />
          </div>
          <div className="grid-2">
            <div>
              <label className="field-label">Množství</label>
              <input
                type="number"
                step="any"
                min="0.1"
                className="input"
                value={newQty}
                onChange={(e) => setNewQty(e.target.value)}
                required
              />
            </div>
            <div>
              <label className="field-label">Jednotka</label>
              <select
                className="select"
                value={newUnit}
                onChange={(e) => setNewUnit(e.target.value as Unit)}
              >
                <option value="g">g (gramy)</option>
                <option value="ml">ml (mililitry)</option>
                <option value="pcs">ks (kusy)</option>
              </select>
            </div>
          </div>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            <Plus size={16} /> Uložit do spíže
          </button>
        </form>
      </BottomSheet>

      {/* Bottom Sheet: Přidat na nákupní seznam */}
      <BottomSheet
        open={shopSheetOpen}
        title="Přidat na nákup"
        subtitle="Pokud už položka v seznamu je, množství se automaticky sečte."
        onClose={() => setShopSheetOpen(false)}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void pantryAction(
              { action: "add_shopping", name: shopName, quantity: Number(shopQty), unit: shopUnit },
              `Přidáno na nákup: ${shopName}`
            ).then((res) => {
              if (res) {
                setShopName("");
                setShopSheetOpen(false);
              }
            });
          }}
          className="stack"
        >
          <div>
            <label className="field-label">Položka</label>
            <input
              className="input"
              value={shopName}
              onChange={(e) => setShopName(e.target.value)}
              placeholder="např. kokosové mléko…"
              required
            />
          </div>
          <div className="grid-2">
            <div>
              <label className="field-label">Množství</label>
              <input
                type="number"
                step="any"
                min="0.1"
                className="input"
                value={shopQty}
                onChange={(e) => setShopQty(e.target.value)}
                required
              />
            </div>
            <div>
              <label className="field-label">Jednotka</label>
              <select
                className="select"
                value={shopUnit}
                onChange={(e) => setShopUnit(e.target.value as Unit)}
              >
                <option value="pcs">ks</option>
                <option value="g">g</option>
                <option value="ml">ml</option>
              </select>
            </div>
          </div>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            <Plus size={16} /> Přidat na seznam
          </button>
        </form>
      </BottomSheet>

      {/* Bottom Sheet: Přidat vlastní recept */}
      <BottomSheet
        open={recipeSheetOpen}
        title="Nový vlastní recept"
        subtitle="AI plánovač s ním bude automaticky počítat při sestavování menu."
        onClose={() => setRecipeSheetOpen(false)}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const parsedIngredients: Ingredient[] = recIngText
              .split("\n")
              .map((line) => line.trim())
              .filter(Boolean)
              .map((line) => {
                const [n, q, u] = line.split(":").map((s) => s.trim());
                return {
                  name: n,
                  quantity: Number(q || 1),
                  unit: (["g", "ml", "pcs"].includes(u) ? u : "pcs") as Unit,
                };
              });
            const steps = recStepsText
              .split("\n")
              .map((s) => s.trim())
              .filter(Boolean);
            void pantryAction(
              {
                action: "add_recipe",
                recipe: {
                  name: recName,
                  tags: recTags,
                  keywords: [],
                  ingredients: parsedIngredients,
                  steps,
                },
              },
              `Vlastní recept „${recName}“ uložen.`
            ).then((res) => {
              if (res) {
                setRecName("");
                setRecipeSheetOpen(false);
              }
            });
          }}
          className="stack"
        >
          <div>
            <label className="field-label">Název receptu</label>
            <input
              className="input"
              value={recName}
              onChange={(e) => setRecName(e.target.value)}
              placeholder="Např. Bramborák s česnekem"
              required
            />
          </div>
          <div>
            <label className="field-label">Dietní štítky</label>
            <div className="row">
              {DIET_OPTIONS.map((d) => {
                const active = recTags.includes(d.id);
                return (
                  <button
                    key={d.id}
                    type="button"
                    className={`chip ${active ? "selected" : ""}`}
                    onClick={() =>
                      setRecTags((prev) =>
                        active ? prev.filter((x) => x !== d.id) : [...prev, d.id]
                      )
                    }
                  >
                    {d.label}
                  </button>
                );
              })}
            </div>
          </div>
          <div>
            <label className="field-label">Suroviny pro 2 porce (název:množství:g|ml|pcs)</label>
            <textarea
              rows={3}
              className="textarea"
              value={recIngText}
              onChange={(e) => setRecIngText(e.target.value)}
            />
          </div>
          <div>
            <label className="field-label">Postup (co řádek, to krok)</label>
            <textarea
              rows={3}
              className="textarea"
              value={recStepsText}
              onChange={(e) => setRecStepsText(e.target.value)}
            />
          </div>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            <Plus size={16} /> Uložit recept
          </button>
        </form>
      </BottomSheet>

      {/* Kuchyňský režim vaření krok za krokem */}
      {cookingTarget && (
        <CookingModal
          title={cookingTarget.title}
          day={cookingTarget.day}
          ingredients={cookingTarget.ingredients}
          steps={cookingTarget.steps}
          inventory={inventoryMap}
          initialServings={servings}
          busy={busy}
          onClose={() => setCookingTarget(null)}
          onCookComplete={async (scaled) => {
            const res = await pantryAction(
              { action: "cook_recipe", ingredients: scaled },
              `„${cookingTarget.title}“ dovařeno — suroviny odečteny ze spíže.`
            );
            if (res) setCookingTarget(null);
          }}
        />
      )}

      {/* Mobilní spodní navigace — pouze 4 čisté kuchyňské záložky pro palec */}
      <nav className="mobile-tabbar">
        <button
          type="button"
          className={`tabbar-btn ${tab === "planner" ? "active" : ""}`}
          onClick={() => setTab("planner")}
        >
          <Sparkles size={18} />
          <span>Jídelníček</span>
        </button>
        <button
          type="button"
          className={`tabbar-btn ${tab === "pantry" ? "active" : ""}`}
          onClick={() => setTab("pantry")}
        >
          <Package size={18} />
          <span>Spíž</span>
        </button>
        <button
          type="button"
          className={`tabbar-btn ${tab === "shopping" ? "active" : ""}`}
          onClick={() => setTab("shopping")}
        >
          <ShoppingCart size={18} />
          {uncheckedShopping.length > 0 && (
            <span className="tabbar-badge">{uncheckedShopping.length}</span>
          )}
          <span>Nákup</span>
        </button>
        <button
          type="button"
          className={`tabbar-btn ${tab === "recipes" ? "active" : ""}`}
          onClick={() => setTab("recipes")}
        >
          <BookOpen size={18} />
          <span>Recepty</span>
        </button>
      </nav>
    </>
  );
}

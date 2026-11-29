"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  BookOpen,
  Check,
  ChefHat,
  Copy,
  Lock,
  Minus,
  Package,
  Plus,
  RefreshCw,
  ShieldCheck,
  ShoppingCart,
  Sparkles,
  Trash2,
  Unlock,
} from "lucide-react";
import {
  DIET_OPTIONS,
  type AppState,
  type Ingredient,
  type Recipe,
  type Unit,
} from "@/lib/types";

type TabId = "planner" | "pantry" | "shopping" | "recipes";
type ThemeMode = "system" | "light" | "dark";

const STORAGE_KEY = "spiz_state_v1";
const THEME_KEY = "spiz_theme_v1";

function unitLabel(u: Unit): string {
  return u === "pcs" ? "ks" : u;
}

function stepSizeFor(u: Unit): number {
  if (u === "pcs") return 1;
  return 100;
}

interface AuthStatus {
  pinRequired: boolean;
  authenticated: boolean;
  hasServerGeminiKey: boolean;
  allowByok: boolean;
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

  // Planner form
  const [dinnersCount, setDinnersCount] = useState(3);
  const [selectedDiets, setSelectedDiets] = useState<string[]>(["vegetarian"]);
  const [note, setNote] = useState("");
  const [simulateWeek, setSimulateWeek] = useState(false);
  const [showTrace, setShowTrace] = useState(true);
  const [expandedDay, setExpandedDay] = useState<number | null>(1);

  // Pantry filter + add form
  const [pantryQuery, setPantryQuery] = useState("");
  const [newName, setNewName] = useState("");
  const [newQty, setNewQty] = useState("200");
  const [newUnit, setNewUnit] = useState<Unit>("g");

  // Shopping manual add
  const [shopName, setShopName] = useState("");
  const [shopQty, setShopQty] = useState("1");
  const [shopUnit, setShopUnit] = useState<Unit>("pcs");

  // Custom recipe form
  const [recName, setRecName] = useState("");
  const [recTags, setRecTags] = useState<string[]>(["vegetarian"]);
  const [recIngText, setRecIngText] = useState("brambory:500:g\nvejce:4:pcs");
  const [recStepsText, setRecStepsText] = useState("Nakrájej suroviny.\nUpeč nebo orestuj dozlatova.");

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
          note,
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
        `Plán na ${data.state.lastPlan?.dinners?.length ?? dinnersCount} večeří je hotový (${data.state.shoppingList?.length ?? 0} položek k nákupu).`
      );
    } catch {
      notify("err", "Chyba při komunikaci s AI plánovačem.");
    } finally {
      setBusy(false);
    }
  }

  const inventoryItems = useMemo(() => {
    const inv = state?.inventory ?? {};
    const q = pantryQuery.trim().toLowerCase();
    return Object.entries(inv)
      .filter(([name]) => !q || name.includes(q))
      .sort(([a], [b]) => a.localeCompare(b, "cs"))
      .map(([name, entry]) => ({ name, ...entry }));
  }, [state?.inventory, pantryQuery]);

  const shoppingItems = state?.shoppingList ?? [];
  const allRecipes = useMemo(
    () => [...(state?.customRecipes ?? []), ...builtInRecipes],
    [state?.customRecipes, builtInRecipes]
  );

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
            <div className="toast" style={{ borderColor: toast.kind === "err" ? "var(--danger)" : "var(--success)" }}>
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
                placeholder="Zadej PIN..."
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
      <div className="app-shell">
        <aside className="sidebar">
          <div className="brand">
            <div className="brand-badge">
              <ChefHat size={20} />
            </div>
            <div>
              <h1>Spíž AI</h1>
              <p>MCP zásoby &amp; jídelníček</p>
            </div>
          </div>

          <nav className="nav-list">
            <button
              type="button"
              className={`nav-btn ${tab === "planner" ? "active" : ""}`}
              onClick={() => setTab("planner")}
            >
              <span className="nav-left">
                <Sparkles size={17} /> Plánovač AI
              </span>
              {state?.lastPlan && <span className="pill-count">{state.lastPlan.dinners.length}</span>}
            </button>
            <button
              type="button"
              className={`nav-btn ${tab === "pantry" ? "active" : ""}`}
              onClick={() => setTab("pantry")}
            >
              <span className="nav-left">
                <Package size={17} /> Spíž (MCP)
              </span>
              <span className="pill-count">{Object.keys(state?.inventory ?? {}).length}</span>
            </button>
            <button
              type="button"
              className={`nav-btn ${tab === "shopping" ? "active" : ""}`}
              onClick={() => setTab("shopping")}
            >
              <span className="nav-left">
                <ShoppingCart size={17} /> Nákupní seznam
              </span>
              <span className="pill-count">{shoppingItems.length}</span>
            </button>
            <button
              type="button"
              className={`nav-btn ${tab === "recipes" ? "active" : ""}`}
              onClick={() => setTab("recipes")}
            >
              <span className="nav-left">
                <BookOpen size={17} /> Recepty &amp; API
              </span>
              <span className="pill-count">{allRecipes.length}</span>
            </button>
          </nav>

          <div className="sidebar-footer">
            <div className="row" style={{ justifyContent: "space-between" }}>
              <span>Verze</span>
              <strong>v0.2.0</strong>
            </div>
            <div className="row" style={{ justifyContent: "space-between" }}>
              <span>Gemini klíč</span>
              <span className={`badge ${auth.hasServerGeminiKey ? "ok" : "warn"}`}>
                {auth.hasServerGeminiKey ? "Server OK" : "Chybí"}
              </span>
            </div>
            <div className="row" style={{ justifyContent: "space-between" }}>
              <span>PIN zámek</span>
              <span className={`badge ${auth.pinRequired ? "ok" : "warn"}`}>
                {auth.pinRequired ? "Aktivní" : "Vypnutý (local)"}
              </span>
            </div>
            {auth.pinRequired && (
              <button type="button" className="btn btn-sm" onClick={handleLock}>
                <Lock size={13} /> Zamknout
              </button>
            )}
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
            <div className="glass-card">Načítám MCP spíž…</div>
          ) : (
            <>
              {/* -------------------- TAB 1: PLANNER -------------------- */}
              {tab === "planner" && (
                <div className="stack">
                  <div className="page-header">
                    <div>
                      <h2>AI Plánovač večeří</h2>
                      <p>
                        Agent komunikuje přes skutečný MCP protokol s tvojí spíží a napíše nákup jen na chybějící suroviny.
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
                        <label className="field-label">Režim práce se spíží</label>
                        <div className="row">
                          <button
                            type="button"
                            className={`chip ${!simulateWeek ? "selected" : ""}`}
                            onClick={() => setSimulateWeek(false)}
                          >
                            Reálný provoz (jen seznam)
                          </button>
                          <button
                            type="button"
                            className={`chip ${simulateWeek ? "selected" : ""}`}
                            onClick={() => setSimulateWeek(true)}
                          >
                            Simulovat týden (HW3)
                          </button>
                        </div>
                      </div>
                    </div>

                    <div>
                      <label className="field-label">Dietní omezení</label>
                      <div className="row">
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
                      <label className="field-label">Poznámka / preference pro agenta (volitelné)</label>
                      <input
                        className="input"
                        value={note}
                        onChange={(e) => setNote(e.target.value)}
                        placeholder="Např. rychlá jídla do 30 minut, využít hlavně brambory a vejce…"
                        maxLength={300}
                      />
                    </div>

                    <div className="row" style={{ justifyContent: "space-between" }}>
                      <span style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                        {simulateWeek
                          ? "Agent nakoupí chybějící věci (add_item) a odečte všechny uvařené suroviny (deduct_item)."
                          : "Spíž zůstane beze změny; po uvaření jídla klikni na tlačítko Uvařeno."}
                      </span>
                      <button type="submit" className="btn btn-primary" disabled={busy}>
                        <Sparkles size={16} />
                        {busy ? "Agent plánuje přes MCP…" : "Naplánovat večeře"}
                      </button>
                    </div>
                  </form>

                  {state?.lastPlan && (
                    <div className="glass-card stack">
                      <div className="row" style={{ justifyContent: "space-between" }}>
                        <div>
                          <h3 style={{ margin: 0 }}>Navržené menu ({state.lastPlan.dinners.length} jídel)</h3>
                          <p style={{ margin: "4px 0 0", fontSize: 13, color: "var(--text-secondary)" }}>
                            {state.lastPlan.notes}
                          </p>
                        </div>
                        {state.lastChecks && (
                          <div className="row">
                            <span className={`badge ${state.lastChecks.dinner_count_ok ? "ok" : "err"}`}>
                              Počet OK
                            </span>
                            <span className={`badge ${state.lastChecks.inventory_matches_mcp ? "ok" : "err"}`}>
                              MCP shoda OK
                            </span>
                          </div>
                        )}
                      </div>

                      <div className="stack">
                        {state.lastPlan.dinners.map((d) => {
                          const open = expandedDay === d.day;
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
                                <button
                                  type="button"
                                  className="btn btn-sm btn-success"
                                  disabled={busy}
                                  onClick={() =>
                                    void pantryAction(
                                      { action: "cook_recipe", ingredients: d.ingredients },
                                      `Suroviny pro „${d.recipe_name}“ odečteny ze spíže.`
                                    )
                                  }
                                >
                                  <Check size={14} /> Uvařeno (odečíst ze spíže)
                                </button>
                              </div>

                              <div className="row">
                                {d.ingredients.map((ing) => (
                                  <span key={ing.name} className="badge">
                                    {ing.name}: {ing.quantity} {unitLabel(ing.unit)}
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
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {state && state.lastTrace.length > 0 && (
                    <div className="glass-card stack">
                      <div className="row" style={{ justifyContent: "space-between" }}>
                        <h3 style={{ margin: 0 }}>Záznam agentní smyčky &amp; MCP volání ({state.lastTrace.length} událostí)</h3>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => setShowTrace((v) => !v)}
                        >
                          {showTrace ? "Skrýt detail" : "Zobrazit detail"}
                        </button>
                      </div>
                      {showTrace && (
                        <div className="trace-list">
                          {state.lastTrace.map((ev, i) => (
                            <div key={i} className="trace-item">
                              <div className="row" style={{ justifyContent: "space-between" }}>
                                <strong>
                                  [{ev.elapsed_s.toFixed(2)}s] {ev.event}
                                  {ev.name ? ` · ${ev.name}` : ""}
                                  {ev.source ? ` (${ev.source})` : ""}
                                </strong>
                                {typeof ev.ok === "boolean" && (
                                  <span className={`badge ${ev.ok ? "ok" : "err"}`}>
                                    {ev.ok ? "OK" : "CHYBA"}
                                  </span>
                                )}
                              </div>
                              {ev.function_calls && ev.function_calls.length > 0 && (
                                <div style={{ color: "var(--accent)", marginTop: 4 }}>
                                  Volání:{" "}
                                  {ev.function_calls
                                    .map((c) => `${c.name}(${JSON.stringify(c.args)})`)
                                    .join(" | ")}
                                </div>
                              )}
                              {ev.text && <div style={{ marginTop: 4 }}>{ev.text}</div>}
                              {ev.result !== undefined && (
                                <div style={{ color: "var(--text-secondary)", marginTop: 4 }}>
                                  {JSON.stringify(ev.result).slice(0, 260)}
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* -------------------- TAB 2: PANTRY -------------------- */}
              {tab === "pantry" && (
                <div className="stack">
                  <div className="page-header">
                    <div>
                      <h2>Domácí spíž (MCP server)</h2>
                      <p>Každá úprava volá MCP nástroje add_item / deduct_item / list_inventory.</p>
                    </div>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={busy}
                      onClick={() =>
                        void pantryAction({ action: "reset" }, "Spíž obnovena na výchozí zásoby.")
                      }
                    >
                      <RefreshCw size={14} /> Obnovit výchozí spíž
                    </button>
                  </div>

                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void pantryAction(
                        {
                          action: "add",
                          name: newName,
                          quantity: Number(newQty),
                          unit: newUnit,
                        },
                        `Přidáno: ${newName}`
                      ).then((res) => {
                        if (res) setNewName("");
                      });
                    }}
                    className="glass-card"
                  >
                    <div className="grid-3">
                      <div>
                        <label className="field-label">Surovina</label>
                        <input
                          className="input"
                          value={newName}
                          onChange={(e) => setNewName(e.target.value)}
                          placeholder="např. rajčata, mouka…"
                          required
                        />
                      </div>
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
                        <div className="row" style={{ flexWrap: "nowrap" }}>
                          <select
                            className="select"
                            value={newUnit}
                            onChange={(e) => setNewUnit(e.target.value as Unit)}
                          >
                            <option value="g">g (gramy)</option>
                            <option value="ml">ml (mililitry)</option>
                            <option value="pcs">ks (kusy)</option>
                          </select>
                          <button type="submit" className="btn btn-primary" disabled={busy}>
                            <Plus size={16} /> Přidat
                          </button>
                        </div>
                      </div>
                    </div>
                  </form>

                  <div className="glass-card stack">
                    <input
                      className="input"
                      value={pantryQuery}
                      onChange={(e) => setPantryQuery(e.target.value)}
                      placeholder="Hledat surovinu ve spíži…"
                    />
                    {inventoryItems.length === 0 ? (
                      <p style={{ color: "var(--text-secondary)", margin: 0 }}>
                        Spíž je prázdná nebo nic neodpovídá filtru.
                      </p>
                    ) : (
                      <div className="stack" style={{ gap: 8 }}>
                        {inventoryItems.map((item) => {
                          const step = stepSizeFor(item.unit);
                          return (
                            <div key={item.name} className="pantry-row">
                              <div>
                                <strong style={{ textTransform: "capitalize" }}>{item.name}</strong>
                                <div style={{ fontSize: 13, color: "var(--text-secondary)" }}>
                                  {item.quantity} {unitLabel(item.unit)}
                                </div>
                              </div>
                              <div className="row">
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  disabled={busy}
                                  title={`Odečíst ${step} ${unitLabel(item.unit)}`}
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
                                  title={`Přidat ${step} ${unitLabel(item.unit)}`}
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
                                  title="Odebrat ze spíže"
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
                      <p>Odškrtni v obchodě koupené položky a jedním kliknutím je naskladni do spíže.</p>
                    </div>
                    <div className="row">
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={shoppingItems.length === 0}
                        onClick={() => {
                          const txt = shoppingItems
                            .map((i) => `- [${i.checked ? "x" : " "}] ${i.name} (${i.quantity} ${unitLabel(i.unit)})`)
                            .join("\n");
                          void navigator.clipboard?.writeText(txt);
                          notify("ok", "Nákupní seznam zkopírován do schránky.");
                        }}
                      >
                        <Copy size={14} /> Kopírovat
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-success"
                        disabled={busy || !shoppingItems.some((i) => i.checked)}
                        onClick={() =>
                          void pantryAction(
                            { action: "restock_bought" },
                            "Koupené položky naskladněny přes MCP add_item."
                          )
                        }
                      >
                        <Check size={14} /> Naskladnit koupené
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-danger"
                        disabled={busy || shoppingItems.length === 0}
                        onClick={() =>
                          void pantryAction({ action: "clear_shopping" }, "Nákupní seznam vymazán.")
                        }
                      >
                        <Trash2 size={14} /> Vyčistit
                      </button>
                    </div>
                  </div>

                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void pantryAction({
                        action: "add_shopping",
                        name: shopName,
                        quantity: Number(shopQty),
                        unit: shopUnit,
                      }).then((res) => {
                        if (res) setShopName("");
                      });
                    }}
                    className="glass-card"
                  >
                    <div className="grid-3">
                      <div>
                        <label className="field-label">Přidat na nákup</label>
                        <input
                          className="input"
                          value={shopName}
                          onChange={(e) => setShopName(e.target.value)}
                          placeholder="např. kokosové mléko…"
                          required
                        />
                      </div>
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
                        <div className="row" style={{ flexWrap: "nowrap" }}>
                          <select
                            className="select"
                            value={shopUnit}
                            onChange={(e) => setShopUnit(e.target.value as Unit)}
                          >
                            <option value="pcs">ks</option>
                            <option value="g">g</option>
                            <option value="ml">ml</option>
                          </select>
                          <button type="submit" className="btn btn-primary" disabled={busy}>
                            <Plus size={16} /> Přidat
                          </button>
                        </div>
                      </div>
                    </div>
                  </form>

                  <div className="glass-card stack" style={{ gap: 8 }}>
                    {shoppingItems.length === 0 ? (
                      <p style={{ color: "var(--text-secondary)", margin: 0 }}>
                        Nákupní seznam je prázdný. Spusť AI Plánovač nebo přidej položku ručně.
                      </p>
                    ) : (
                      shoppingItems.map((item, idx) => (
                        <button
                          key={`${item.name}-${idx}`}
                          type="button"
                          className="pantry-row"
                          style={{
                            cursor: "pointer",
                            textAlign: "left",
                            opacity: item.checked ? 0.6 : 1,
                          }}
                          onClick={() => void pantryAction({ action: "toggle_shopping", index: idx })}
                        >
                          <div className="row">
                            <span
                              className={`badge ${item.checked ? "ok" : ""}`}
                              style={{ width: 24, height: 24, justifyContent: "center", padding: 0 }}
                            >
                              {item.checked ? <Check size={14} /> : ""}
                            </span>
                            <span
                              style={{
                                fontWeight: 600,
                                textDecoration: item.checked ? "line-through" : "none",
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
                      ))
                    )}
                  </div>
                </div>
              )}

              {/* -------------------- TAB 4: RECIPES & SECURITY -------------------- */}
              {tab === "recipes" && (
                <div className="stack">
                  <div className="page-header">
                    <div>
                      <h2>Recepty &amp; Zabezpečení</h2>
                      <p>Přidávej vlastní recepty a zkontroluj zabezpečení API klíče pro nasazení na Vercel.</p>
                    </div>
                  </div>

                  <div className="glass-card stack">
                    <div className="row" style={{ justifyContent: "space-between" }}>
                      <div className="row">
                        <ShieldCheck size={20} color="var(--success)" />
                        <h3 style={{ margin: 0 }}>Zabezpečení API klíče &amp; Nastavení</h3>
                      </div>
                      <div className="row">
                        {(["system", "light", "dark"] as ThemeMode[]).map((m) => (
                          <button
                            key={m}
                            type="button"
                            className={`chip ${theme === m ? "selected" : ""}`}
                            onClick={() => applyTheme(m)}
                          >
                            {m === "system" ? "Systém" : m === "light" ? "Světlý" : "Tmavý"}
                          </button>
                        ))}
                      </div>
                    </div>

                    <ul style={{ margin: 0, paddingLeft: 20, fontSize: 14, color: "var(--text-secondary)" }}>
                      <li>
                        <strong>GEMINI_API_KEY pouze na serveru:</strong> klíč se nikdy neposílá do prohlížeče (žádný{" "}
                        <code>NEXT_PUBLIC_</code> prefix).
                      </li>
                      <li>
                        <strong>Přístupový PIN (APP_ACCESS_PIN):</strong> pro nasazení na Vercel zapni proměnnou{" "}
                        <code>APP_ACCESS_PIN</code> + <code>APP_SECRET</code> — aplikace se zamkne za podepsanou{" "}
                        <code>HttpOnly; SameSite=Strict</code> cookie.
                      </li>
                      <li>
                        <strong>Rate-limit &amp; limity vstupu:</strong> max 15 AI plánů za hodinu na IP, omezení na 1–7 večeří a max 22 kroků smyčky.
                      </li>
                    </ul>

                    {auth.allowByok && (
                      <div>
                        <label className="field-label">Vlastní Gemini klíč (BYOK hlavička, nepovinné)</label>
                        <input
                          type="password"
                          className="input"
                          value={byokKey}
                          onChange={(e) => setByokKey(e.target.value)}
                          placeholder="AIza..."
                        />
                      </div>
                    )}
                  </div>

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
                        if (res) setRecName("");
                      });
                    }}
                    className="glass-card stack"
                  >
                    <h3 style={{ margin: 0 }}>Přidat vlastní recept</h3>
                    <div className="grid-2">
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
                    </div>
                    <div className="grid-2">
                      <div>
                        <label className="field-label">Suroviny (formát název:množství:g|ml|pcs)</label>
                        <textarea
                          rows={4}
                          className="textarea"
                          value={recIngText}
                          onChange={(e) => setRecIngText(e.target.value)}
                        />
                      </div>
                      <div>
                        <label className="field-label">Postup (co řádek, to krok)</label>
                        <textarea
                          rows={4}
                          className="textarea"
                          value={recStepsText}
                          onChange={(e) => setRecStepsText(e.target.value)}
                        />
                      </div>
                    </div>
                    <div>
                      <button type="submit" className="btn btn-primary" disabled={busy}>
                        <Plus size={16} /> Uložit vlastní recept
                      </button>
                    </div>
                  </form>

                  <div className="glass-card stack">
                    <h3 style={{ margin: 0 }}>Dostupné recepty ({allRecipes.length})</h3>
                    <div className="grid-2">
                      {allRecipes.map((r) => (
                        <div key={r.name} className="dinner-card">
                          <strong>{r.name}</strong>
                          <div className="row">
                            {r.tags.length > 0 ? (
                              r.tags.map((t) => (
                                <span key={t} className="badge">
                                  {t}
                                </span>
                              ))
                            ) : (
                              <span className="badge">klasika</span>
                            )}
                          </div>
                          <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                            {r.ingredients.map((i) => `${i.name} (${i.quantity} ${unitLabel(i.unit)})`).join(", ")}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
        </main>
      </div>

      {/* Mobilní spodní navigace pro ovládání jednou rukou */}
      <nav className="mobile-tabbar">
        <button
          type="button"
          className={`tabbar-btn ${tab === "planner" ? "active" : ""}`}
          onClick={() => setTab("planner")}
        >
          <Sparkles size={18} />
          <span>Plánovač</span>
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

"use client";

import React, { useEffect, useMemo, useState } from "react";
import { Check, ChefHat, Sun, X } from "lucide-react";
import { evaluateRecipeStock } from "@/lib/kitchenUtils.mjs";
import type { Ingredient, InventoryMap, Unit } from "@/lib/types";

interface CookingModalProps {
  title: string;
  day?: number;
  ingredients: Ingredient[];
  steps: string[];
  inventory: InventoryMap;
  initialServings?: number;
  busy: boolean;
  onCookComplete: (scaledIngredients: Ingredient[]) => Promise<void> | void;
  onClose: () => void;
}

function unitLabel(u: Unit): string {
  return u === "pcs" ? "ks" : u;
}

export function CookingModal({
  title,
  day,
  ingredients,
  steps,
  inventory,
  initialServings = 2,
  busy,
  onCookComplete,
  onClose,
}: CookingModalProps) {
  const [servings, setServings] = useState(initialServings);
  const [doneSteps, setDoneSteps] = useState<number[]>([]);
  const [wakeActive, setWakeActive] = useState(false);

  useEffect(() => {
    let sentinel: { release?: () => Promise<void> } | null = null;
    let active = true;

    async function requestLock() {
      try {
        const nav = navigator as Navigator & {
          wakeLock?: { request: (type: "screen") => Promise<{ release: () => Promise<void> }> };
        };
        if (nav.wakeLock) {
          const lock = await nav.wakeLock.request("screen");
          if (active) {
            sentinel = lock;
            setWakeActive(true);
          } else {
            await lock.release();
          }
        }
      } catch {
        // Wake Lock not supported or blocked by battery saver
      }
    }

    void requestLock();

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);

    return () => {
      active = false;
      window.removeEventListener("keydown", onKey);
      if (sentinel?.release) {
        void sentinel.release();
      }
    };
  }, [onClose]);

  const stock = useMemo(
    () => evaluateRecipeStock(ingredients, inventory, servings),
    [ingredients, inventory, servings]
  );

  const scaledIngredients: Ingredient[] = useMemo(
    () =>
      stock.items.map((i) => ({
        name: i.name,
        quantity: i.requiredQty,
        unit: i.unit,
      })),
    [stock.items]
  );

  function toggleStep(idx: number) {
    setDoneSteps((prev) =>
      prev.includes(idx) ? prev.filter((x) => x !== idx) : [...prev, idx]
    );
  }

  return (
    <div
      className="bottom-sheet-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`Vaření: ${title}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bottom-sheet cooking-sheet glass-card">
        <div className="sheet-handle" aria-hidden="true" />
        <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-start" }}>
          <div>
            <div className="row" style={{ gap: 6, marginBottom: 4 }}>
              <span className="badge ok">
                <ChefHat size={12} /> Kuchyňský režim
              </span>
              {wakeActive && (
                <span className="badge">
                  <Sun size={12} /> Obrazovka zůstane zapnutá
                </span>
              )}
            </div>
            <h3 style={{ margin: 0, fontSize: 21 }}>
              {day ? `Den ${day}: ` : ""}
              {title}
            </h3>
          </div>
          <button type="button" className="btn btn-sm" aria-label="Zavřít" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="row" style={{ justifyContent: "space-between" }}>
          <span style={{ fontSize: 13, fontWeight: 600, color: "var(--text-secondary)" }}>
            Počet porcí:
          </span>
          <div className="row" style={{ gap: 6 }}>
            {[1, 2, 3, 4, 5, 6].map((n) => (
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

        <div>
          <span className="field-label">
            Suroviny ({stock.readyCount}/{stock.totalCount} skladem)
          </span>
          <div className="row">
            {stock.items.map((it) => (
              <span key={it.name} className={`badge ${it.ok ? "ok" : "warn"}`}>
                {it.name}: {it.requiredQty} {unitLabel(it.unit)}
                {!it.ok && ` (chybí ${it.missingQty} ${unitLabel(it.unit)})`}
              </span>
            ))}
          </div>
        </div>

        <div className="stack" style={{ gap: 8 }}>
          <span className="field-label">Postup přípravy (klepnutím odškrtneš krok)</span>
          {steps.map((step, idx) => {
            const done = doneSteps.includes(idx);
            return (
              <button
                key={idx}
                type="button"
                className={`cooking-step ${done ? "done" : ""}`}
                onClick={() => toggleStep(idx)}
              >
                <span className={`step-num ${done ? "done" : ""}`}>
                  {done ? <Check size={14} /> : idx + 1}
                </span>
                <span className="cooking-step-text">{step}</span>
              </button>
            );
          })}
        </div>

        <div className="row" style={{ justifyContent: "space-between", marginTop: 4 }}>
          <button type="button" className="btn" onClick={onClose}>
            Zavřít
          </button>
          <button
            type="button"
            className="btn btn-success"
            disabled={busy}
            onClick={() => void onCookComplete(scaledIngredients)}
          >
            <Check size={16} /> Hotovo — odečíst ze spíže
          </button>
        </div>
      </div>
    </div>
  );
}

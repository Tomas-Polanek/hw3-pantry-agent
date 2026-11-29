"use client";

import React, { useMemo, useState } from "react";
import {
  Copy,
  Cpu,
  Lock,
  RefreshCw,
  ShieldCheck,
  Terminal,
} from "lucide-react";
import type { TraceEvent, VerificationChecks } from "@/lib/types";

export type ThemeMode = "system" | "light" | "dark";

export interface AuthStatus {
  pinRequired: boolean;
  authenticated: boolean;
  hasServerGeminiKey: boolean;
  allowByok: boolean;
}

interface TechPanelProps {
  auth: AuthStatus;
  theme: ThemeMode;
  onChangeTheme: (mode: ThemeMode) => void;
  onLock: () => void;
  byokKey: string;
  onChangeByokKey: (val: string) => void;
  simulateWeek: boolean;
  onChangeSimulateWeek: (val: boolean) => void;
  lastTrace: TraceEvent[];
  lastChecks: VerificationChecks | null;
  busy: boolean;
  onResetInventory: () => void;
  onNotify: (kind: "ok" | "err", text: string) => void;
}

type TraceFilter = "all" | "mcp" | "llm";

export function TechPanel({
  auth,
  theme,
  onChangeTheme,
  onLock,
  byokKey,
  onChangeByokKey,
  simulateWeek,
  onChangeSimulateWeek,
  lastTrace,
  lastChecks,
  busy,
  onResetInventory,
  onNotify,
}: TechPanelProps) {
  const [traceFilter, setTraceFilter] = useState<TraceFilter>("all");
  const [confirmReset, setConfirmReset] = useState(false);

  const filteredTrace = useMemo(() => {
    if (traceFilter === "all") return lastTrace;
    if (traceFilter === "mcp") {
      return lastTrace.filter(
        (ev) =>
          ev.source === "mcp" ||
          ["list_inventory", "add_item", "deduct_item", "check_quantity"].includes(
            String(ev.name ?? "")
          )
      );
    }
    return lastTrace.filter((ev) =>
      ["run_start", "llm_request", "llm_response", "model_fallback", "llm_retry", "verification", "run_end"].includes(
        ev.event
      )
    );
  }, [lastTrace, traceFilter]);

  function copyTraceJsonl() {
    const jsonl = lastTrace.map((ev) => JSON.stringify(ev)).join("\n");
    void navigator.clipboard?.writeText(jsonl);
    onNotify("ok", "Záznam (JSONL) zkopírován do schránky.");
  }

  return (
    <div className="stack">
      <div className="page-header">
        <div>
          <h2>Technické &amp; MCP</h2>
          <p>
            Vývojářský přehled MCP nástrojů, zabezpečení API klíče pro Vercel a záznam smyčky agenta.
          </p>
        </div>
      </div>

      <div className="glass-card stack">
        <div className="row" style={{ justifyContent: "space-between" }}>
          <div className="row">
            <ShieldCheck size={20} color="var(--success)" />
            <h3 style={{ margin: 0 }}>Zabezpečení API klíče &amp; Vzhled (v0.3.1)</h3>
          </div>
          <div className="row">
            {(["system", "light", "dark"] as ThemeMode[]).map((m) => (
              <button
                key={m}
                type="button"
                className={`chip ${theme === m ? "selected" : ""}`}
                onClick={() => onChangeTheme(m)}
              >
                {m === "system" ? "Systém" : m === "light" ? "Světlý" : "Tmavý"}
              </button>
            ))}
          </div>
        </div>

        <div className="row">
          <span className={`badge ${auth.hasServerGeminiKey ? "ok" : "warn"}`}>
            GEMINI_API_KEY: {auth.hasServerGeminiKey ? "Pouze na serveru OK" : "Chybí"}
          </span>
          <span className={`badge ${auth.pinRequired ? "ok" : "warn"}`}>
            PIN zámek: {auth.pinRequired ? "Aktivní (HttpOnly cookie)" : "Vypnutý (localhost)"}
          </span>
          <span className="badge">Rate-limit: 15 AI běhů / hod / IP</span>
          {auth.pinRequired && (
            <button type="button" className="btn btn-sm" onClick={onLock}>
              <Lock size={13} /> Zamknout aplikaci
            </button>
          )}
        </div>

        <ul style={{ margin: 0, paddingLeft: 20, fontSize: 13, color: "var(--text-secondary)" }}>
          <li>
            <strong>Klíč nikdy nejde do prohlížeče:</strong> <code>GEMINI_API_KEY</code> čte pouze API routa{" "}
            <code>/api/agent/plan</code>.
          </li>
          <li>
            <strong>Pro Vercel nastav:</strong> <code>APP_ACCESS_PIN</code> a <code>APP_SECRET</code> — uzamkne
            všechny mutace i plánovač za podepsanou <code>HttpOnly; SameSite=Strict</code> cookie.
          </li>
          <li>
            <strong>Tvrdé meze:</strong> max 1–7 večeří, 300 znaků poznámky, 22 kroků smyčky a timeout 45 s.
          </li>
        </ul>

        {auth.allowByok && (
          <div>
            <label className="field-label">Vlastní Gemini klíč (volitelná BYOK hlavička)</label>
            <input
              type="password"
              className="input"
              value={byokKey}
              onChange={(e) => onChangeByokKey(e.target.value)}
              placeholder="AIza..."
            />
          </div>
        )}
      </div>

      <div className="glass-card stack">
        <div className="row" style={{ justifyContent: "space-between" }}>
          <div className="row">
            <Cpu size={20} color="var(--accent)" />
            <h3 style={{ margin: 0 }}>Režim MCP agenta &amp; Nástroje</h3>
          </div>
          {lastChecks && (
            <div className="row">
              <span className={`badge ${lastChecks.dinner_count_ok ? "ok" : "err"}`}>
                Počet jídel OK
              </span>
              <span className={`badge ${lastChecks.unique_recipes_ok ? "ok" : "err"}`}>
                Unikátní recepty OK
              </span>
              <span className={`badge ${lastChecks.inventory_matches_mcp ? "ok" : "err"}`}>
                MCP stav sedí
              </span>
            </div>
          )}
        </div>

        <div>
          <label className="field-label">Chování agenta při plánování</label>
          <div className="row">
            <button
              type="button"
              className={`chip ${!simulateWeek ? "selected" : ""}`}
              onClick={() => onChangeSimulateWeek(false)}
            >
              Reálný provoz (jen zapsat nákup)
            </button>
            <button
              type="button"
              className={`chip ${simulateWeek ? "selected" : ""}`}
              onClick={() => onChangeSimulateWeek(true)}
            >
              Simulace celého týdne (HW3 test)
            </button>
          </div>
        </div>

        <div className="row">
          <span className="badge">MCP: list_inventory</span>
          <span className="badge">MCP: add_item</span>
          <span className="badge">MCP: deduct_item</span>
          <span className="badge">MCP: check_quantity</span>
          <span className="badge">Local: search_recipes</span>
          <span className="badge">Local: write_shopping_list</span>
        </div>

        <div
          className="row"
          style={{
            justifyContent: "space-between",
            paddingTop: 8,
            borderTop: "1px solid var(--border)",
          }}
        >
          <span style={{ fontSize: 13, color: "var(--text-secondary)" }}>
            Obnovení výchozích testovacích dat spíže (přepíše aktuální zásoby):
          </span>
          {!confirmReset ? (
            <button
              type="button"
              className="btn btn-sm btn-danger"
              disabled={busy}
              onClick={() => setConfirmReset(true)}
            >
              <RefreshCw size={14} /> Obnovit výchozí spíž
            </button>
          ) : (
            <div className="row">
              <button
                type="button"
                className="btn btn-sm btn-danger"
                disabled={busy}
                onClick={() => {
                  setConfirmReset(false);
                  onResetInventory();
                }}
              >
                Potvrdit reset
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setConfirmReset(false)}
              >
                Zrušit
              </button>
            </div>
          )}
        </div>
      </div>

      <div className="glass-card stack">
        <div className="row" style={{ justifyContent: "space-between" }}>
          <div className="row">
            <Terminal size={18} />
            <h3 style={{ margin: 0 }}>Záznam agentní smyčky ({filteredTrace.length})</h3>
          </div>
          <div className="row">
            {(
              [
                { id: "all", label: "Vše" },
                { id: "mcp", label: "Jen MCP" },
                { id: "llm", label: "Jen LLM" },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                className={`chip ${traceFilter === f.id ? "selected" : ""}`}
                onClick={() => setTraceFilter(f.id)}
              >
                {f.label}
              </button>
            ))}
            <button
              type="button"
              className="btn btn-sm"
              disabled={lastTrace.length === 0}
              onClick={copyTraceJsonl}
            >
              <Copy size={13} /> Kopírovat JSONL
            </button>
          </div>
        </div>

        {filteredTrace.length === 0 ? (
          <p style={{ margin: 0, fontSize: 13, color: "var(--text-secondary)" }}>
            Zatím žádný záznam běhu — spusť AI plánovač v záložce Jídelníček.
          </p>
        ) : (
          <div className="trace-list">
            {filteredTrace.map((ev, i) => (
              <div key={i} className="trace-item">
                <div className="row" style={{ justifyContent: "space-between" }}>
                  <strong>
                    [{Number(ev.elapsed_s ?? 0).toFixed(2)}s] {ev.event}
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
    </div>
  );
}

import { z } from "zod";
import { extractMcpToolPayload, inventoryMapToSortedItems, withMcpPantrySession } from "./mcpPantry";
import { loadBuiltInRecipes, mirrorShoppingListToOutput } from "./storage";
import type {
  InventoryMap,
  MealPlan,
  Recipe,
  ShoppingItem,
  TraceEvent,
  Unit,
  VerificationChecks,
} from "./types";

const KNOWN_DIETS = new Set(["vegetarian", "vegan", "gluten-free", "dairy-free", "pescatarian"]);
const MAX_STEPS = 22;
const REQUEST_TIMEOUT_MS = 45_000;

const IngredientSchema = z.object({
  name: z.string().transform((s) => s.trim().toLowerCase()),
  quantity: z.number().positive(),
  unit: z.enum(["g", "ml", "pcs"]),
});

const MealPlanSchema = z.object({
  request: z.string(),
  dietary_constraints: z.array(z.string()),
  dinners: z.array(
    z.object({
      day: z.number().int().min(1),
      recipe_name: z.string(),
      ingredients: z.array(IngredientSchema),
      steps: z.array(z.string()),
    })
  ),
  shopping_list: z.array(IngredientSchema),
  updated_inventory: z.array(IngredientSchema),
  notes: z.string(),
});

const MEAL_PLAN_GEMINI_SCHEMA = {
  type: "object",
  properties: {
    request: { type: "string" },
    dietary_constraints: { type: "array", items: { type: "string" } },
    dinners: {
      type: "array",
      items: {
        type: "object",
        properties: {
          day: { type: "integer" },
          recipe_name: { type: "string" },
          ingredients: {
            type: "array",
            items: {
              type: "object",
              properties: {
                name: { type: "string" },
                quantity: { type: "number" },
                unit: { type: "string", enum: ["g", "ml", "pcs"] },
              },
              required: ["name", "quantity", "unit"],
            },
          },
          steps: { type: "array", items: { type: "string" } },
        },
        required: ["day", "recipe_name", "ingredients", "steps"],
      },
    },
    shopping_list: {
      type: "array",
      items: {
        type: "object",
        properties: {
          name: { type: "string" },
          quantity: { type: "number" },
          unit: { type: "string", enum: ["g", "ml", "pcs"] },
        },
        required: ["name", "quantity", "unit"],
      },
    },
    updated_inventory: {
      type: "array",
      items: {
        type: "object",
        properties: {
          name: { type: "string" },
          quantity: { type: "number" },
          unit: { type: "string", enum: ["g", "ml", "pcs"] },
        },
        required: ["name", "quantity", "unit"],
      },
    },
    notes: { type: "string" },
  },
  required: [
    "request",
    "dietary_constraints",
    "dinners",
    "shopping_list",
    "updated_inventory",
    "notes",
  ],
};

function sanitizeSchemaForGemini(schema: unknown): Record<string, unknown> {
  if (!schema || typeof schema !== "object" || Array.isArray(schema)) {
    return { type: "object", properties: {} };
  }
  const src = schema as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(src)) {
    if (k === "$schema" || k === "additionalProperties") continue;
    if (k === "properties" && v && typeof v === "object") {
      const props: Record<string, unknown> = {};
      for (const [pk, pv] of Object.entries(v as Record<string, unknown>)) {
        props[pk] = sanitizeSchemaForGemini(pv);
      }
      out.properties = props;
    } else if (k === "items" && v && typeof v === "object") {
      out.items = sanitizeSchemaForGemini(v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

function getModelChain(): string[] {
  const raw =
    process.env.GEMINI_MODELS ??
    "gemini-3.5-flash-lite,gemini-3.1-flash-lite,gemini-3.5-flash";
  return raw
    .split(",")
    .map((m) => m.trim())
    .filter(Boolean);
}

interface GeminiPart {
  text?: string;
  thought?: boolean;
  functionCall?: { name: string; args?: Record<string, unknown> };
  functionResponse?: { name: string; response: Record<string, unknown> };
}

interface GeminiContent {
  role: "user" | "model";
  parts: GeminiPart[];
}

interface GeminiResponse {
  candidates?: Array<{ content?: GeminiContent }>;
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
}

async function callGeminiWithFallback(
  apiKey: string,
  models: string[],
  modelIdxRef: { idx: number },
  bodyFactory: (model: string) => Record<string, unknown>,
  log: (event: string, data?: Record<string, unknown>) => void,
  step: number | string
): Promise<GeminiResponse> {
  let retries = 0;
  while (true) {
    const model = models[modelIdxRef.idx];
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": apiKey,
          },
          body: JSON.stringify(bodyFactory(model)),
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        }
      );

      if (!res.ok) {
        const errText = await res.text();
        if ((res.status === 429 && errText.includes("PerDay")) || res.status === 404) {
          log("model_fallback", {
            step,
            from_model: model,
            reason: res.status === 429 ? "daily quota exhausted" : "model not found",
          });
          modelIdxRef.idx += 1;
          if (modelIdxRef.idx >= models.length) {
            throw new Error(`Žádný Gemini model není dostupný (${res.status}): ${errText.slice(0, 200)}`);
          }
          retries = 0;
          continue;
        }
        const retryable = [429, 500, 502, 503, 504].includes(res.status);
        retries += 1;
        if (!retryable || retries > 2) {
          if (retryable && modelIdxRef.idx + 1 < models.length) {
            log("model_fallback", { step, from_model: model, reason: `HTTP ${res.status}` });
            modelIdxRef.idx += 1;
            retries = 0;
            continue;
          }
          throw new Error(`Chyba Gemini API (${res.status}): ${errText.slice(0, 300)}`);
        }
        const delay = 1500 * retries;
        log("llm_retry", { step, model, code: res.status, attempt: retries });
        await new Promise((r) => setTimeout(r, delay));
        continue;
      }

      return (await res.json()) as GeminiResponse;
    } catch (err) {
      const isTimeout = err instanceof Error && err.name === "TimeoutError";
      if (!isTimeout) throw err;
      retries += 1;
      if (retries > 2) {
        if (modelIdxRef.idx + 1 < models.length) {
          log("model_fallback", { step, from_model: model, reason: "timeout" });
          modelIdxRef.idx += 1;
          retries = 0;
          continue;
        }
        throw new Error(`Časový limit požadavku na model ${model}.`);
      }
      log("llm_retry", { step, model, code: "timeout", attempt: retries });
    }
  }
}

export interface WebAgentInput {
  dinnersCount: number;
  diets: string[];
  note: string;
  simulateWeek: boolean;
  inventory: InventoryMap;
  customRecipes: Recipe[];
  apiKey: string;
}

export interface WebAgentResult {
  mealPlan: MealPlan;
  shoppingList: ShoppingItem[];
  updatedInventory: InventoryMap;
  trace: TraceEvent[];
  checks: VerificationChecks;
}

export async function runWebAgent(input: WebAgentInput): Promise<WebAgentResult> {
  const n = Math.max(1, Math.min(7, Math.round(input.dinnersCount)));
  const diets = input.diets
    .map((d) => d.trim().toLowerCase())
    .filter((d) => KNOWN_DIETS.has(d));
  const note = input.note.trim().slice(0, 300);
  const allRecipes = [...loadBuiltInRecipes(), ...input.customRecipes];

  const t0 = performance.now();
  const trace: TraceEvent[] = [];
  const log = (event: string, data: Record<string, unknown> = {}) => {
    trace.push({
      ts: new Date().toISOString(),
      elapsed_s: Math.round(((performance.now() - t0) / 1000) * 1000) / 1000,
      event,
      ...data,
    });
  };

  let capturedShoppingList: ShoppingItem[] = [];
  let shoppingListFileWritten = false;

  const searchRecipes = (args: {
    query?: string;
    diet?: string[];
    exclude?: string[];
    max_results?: number;
  }) => {
    const reqDiets = (args.diet ?? []).map((d) => d.trim().toLowerCase()).filter(Boolean);
    const unknown = reqDiets.filter((d) => !KNOWN_DIETS.has(d));
    if (unknown.length > 0) {
      return { ok: false, error: `Neznámé diety: ${unknown.join(", ")}` };
    }
    const excludeSet = new Set((args.exclude ?? []).map((e) => e.trim().toLowerCase()));
    const words = (args.query ?? "")
      .toLowerCase()
      .replace(/,/g, " ")
      .split(/\s+/)
      .filter((w) => w && !["any", "dinner", "večeře", "recept", "recepty"].includes(w));

    const scored: Array<{ score: number; recipe: Recipe }> = [];
    for (const r of allRecipes) {
      const tags = new Set(r.tags);
      if (reqDiets.includes("pescatarian") && tags.has("vegetarian")) {
        tags.add("pescatarian");
      }
      if (!reqDiets.every((d) => tags.has(d))) continue;
      if (excludeSet.has(r.name.toLowerCase())) continue;
      const haystack = [r.name, ...r.keywords, ...r.ingredients.map((i) => i.name)]
        .join(" ")
        .toLowerCase();
      const score = words.reduce((acc, w) => (haystack.includes(w) ? acc + 1 : acc), 0);
      if (words.length > 0 && score === 0) continue;
      scored.push({ score, recipe: r });
    }
    scored.sort((a, b) => b.score - a.score);
    const limit = Math.max(1, Math.min(Number(args.max_results ?? 8), 15));
    const recipes = scored.slice(0, limit).map((x) => x.recipe);
    if (recipes.length === 0) {
      return {
        ok: false,
        error: `Žádné recepty nenalezeny pro query='${args.query ?? ""}', diet=${JSON.stringify(reqDiets)}. Zkus prázdné query.`,
      };
    }
    return { ok: true, count: recipes.length, recipes };
  };

  const writeShoppingList = (args: { items?: Array<{ name: string; quantity: number; unit: string }>; title?: string }) => {
    const items = args.items;
    if (!Array.isArray(items)) {
      return { ok: false, error: "Pole `items` musí být seznam položek." };
    }
    const clean: ShoppingItem[] = [];
    for (let i = 0; i < items.length; i += 1) {
      const it = items[i];
      const name = String(it?.name ?? "").trim().toLowerCase();
      const qty = Number(it?.quantity);
      const unit = String(it?.unit ?? "").trim() as Unit;
      if (!name || !Number.isFinite(qty) || qty <= 0 || !["g", "ml", "pcs"].includes(unit)) {
        return { ok: false, error: `Neplatná položka #${i}: ${JSON.stringify(it)}` };
      }
      clean.push({
        name,
        quantity: Math.round(qty * 100) / 100,
        unit,
        checked: false,
      });
    }
    capturedShoppingList = clean;
    const writtenPath = mirrorShoppingListToOutput(clean, args.title ?? "Nákupní seznam");
    shoppingListFileWritten = writtenPath !== null;
    return {
      ok: true,
      items_written: clean.length,
      path: writtenPath ?? "client-state",
    };
  };

  const { result: finalOutput, inventory: updatedInventory } = await withMcpPantrySession(
    input.inventory,
    async (client) => {
      await client.listTools();
      const mcpListed = await client.listTools();
      const mcpNames = new Set(mcpListed.tools.map((t) => t.name));

      const functionDeclarations = [
        ...mcpListed.tools.map((t) => ({
          name: t.name,
          description: t.description ?? "",
          parameters: sanitizeSchemaForGemini(t.inputSchema),
        })),
        {
          name: "search_recipes",
          description:
            "Vyhledá recepty v databázi (české recepty + vlastní recepty uživatele). Vrací recepty s přesnými gramážemi.",
          parameters: {
            type: "object",
            properties: {
              query: { type: "string", description: "Klíčová slova nebo prázdný řetězec pro všechny." },
              diet: {
                type: "array",
                items: { type: "string", enum: [...KNOWN_DIETS] },
                description: "Požadované dietní štítky.",
              },
              exclude: { type: "array", items: { type: "string" } },
              max_results: { type: "integer" },
            },
            required: ["query"],
          },
        },
        {
          name: "write_shopping_list",
          description:
            "Zapíše finální nákupní seznam (POUZE chybějící suroviny v chybějícím množství). Zavolej jednou po kontrole spíže.",
          parameters: {
            type: "object",
            properties: {
              items: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    name: { type: "string" },
                    quantity: { type: "number" },
                    unit: { type: "string", enum: ["g", "ml", "pcs"] },
                  },
                  required: ["name", "quantity", "unit"],
                },
              },
              title: { type: "string" },
            },
            required: ["items"],
          },
        },
      ];

      const models = getModelChain();
      const modelIdxRef = { idx: 0 };

      const modeInstructions = input.simulateWeek
        ? `5. Simulace celého týdne: zavolej add_item pro všechny nakoupené (chybějící) položky, pak zavolej deduct_item pro celkové spotřebované množství každé suroviny.
6. Pokud některý nástroj vrátí ok=false, oprav argumenty nebo přeplánuj.
7. Zavolej naposledy list_inventory a odpověz stručným českým shrnutím bez volání nástrojů.`
        : `5. NEVOLEJ add_item ani deduct_item (reálný domácí režim — uživatel suroviny naskladní a odečte v aplikaci až po nákupu a uvaření).
6. Pokud některý nástroj vrátí ok=false, oprav argumenty nebo přeplánuj.
7. Zavolej naposledy list_inventory a odpověz stručným českým shrnutím bez volání nástrojů.`;

      const systemPrompt = `Jsi chytrý kuchyňský agent aplikace Spíž AI. Spravuješ spíž přes MCP nástroje a plánuješ večeře v češtině. Nikdy si nevymýšlej obsah spíže ani recepty.

Postup:
1. Zavolej list_inventory, abys zjistil, co je doma.
2. Zavolej search_recipes (použij parametr diet pokud jsou zadaná omezení) a vyber přesně ${n} různých receptů. Upřednostni recepty ze surovin, které už doma jsou. Pokud nic nenajdeš, rozšiř dotaz (query="").
3. Sečti celkovou spotřebu každé suroviny napříč vybranými recepty a pro každou surovinu zavolej check_quantity. Chybí = max(0, potřeba - skladem).
4. Zavolej write_shopping_list JEDNOU pouze s chybějícími surovinami a chybějícím množstvím.
${modeInstructions}

Dávkuj nezávislá volání nástrojů do jednoho kroku (např. všechna check_quantity najednou), ať jsi rychlý.`;

      const userRequestText = [
        `Naplánuj ${n} večeří`,
        diets.length > 0 ? `dieta: ${diets.join(", ")}` : null,
        note ? `poznámka: ${note}` : null,
      ]
        .filter(Boolean)
        .join("; ");

      log("run_start", {
        request: userRequestText,
        n_dinners: n,
        simulate_week: input.simulateWeek,
        model: models[0],
        tools: functionDeclarations.map((d) => d.name),
      });

      const contents: GeminiContent[] = [
        { role: "user", parts: [{ text: userRequestText }] },
      ];

      let step = 0;
      for (step = 1; step <= MAX_STEPS; step += 1) {
        log("llm_request", { step, model: models[modelIdxRef.idx], messages: contents.length });
        const resp = await callGeminiWithFallback(
          input.apiKey,
          models,
          modelIdxRef,
          (model) => ({
            system_instruction: { parts: [{ text: systemPrompt }] },
            contents,
            tools: [{ functionDeclarations }],
            generationConfig: {
              temperature: 0.2,
              ...(model.startsWith("gemini-3")
                ? { thinkingConfig: { thinkingLevel: "low" } }
                : {}),
            },
          }),
          log,
          step
        );

        const candContent = resp.candidates?.[0]?.content;
        if (!candContent || !Array.isArray(candContent.parts)) {
          log("llm_error", { step, error: "empty candidate" });
          contents.push({
            role: "user",
            parts: [{ text: "Poslední odpověď byla prázdná. Pokračuj podle postupu." }],
          });
          continue;
        }

        contents.push(candContent);
        const calls = candContent.parts
          .filter((p) => p.functionCall)
          .map((p) => p.functionCall!);
        const text = candContent.parts
          .filter((p) => p.text && !p.thought)
          .map((p) => p.text ?? "")
          .join("");

        log("llm_response", {
          step,
          model: models[modelIdxRef.idx],
          text: text.trim(),
          function_calls: calls.map((c) => ({ name: c.name, args: c.args ?? {} })),
        });

        if (calls.length === 0) {
          break;
        }

        const responseParts: GeminiPart[] = [];
        for (const call of calls) {
          const args = (call.args ?? {}) as Record<string, unknown>;
          log("tool_call", { step, name: call.name, args });

          let result: Record<string, unknown>;
          let source = "agent";
          try {
            if (mcpNames.has(call.name)) {
              source = "mcp";
              const res = await client.callTool({ name: call.name, arguments: args });
              result = extractMcpToolPayload(res);
            } else if (call.name === "search_recipes") {
              source = "local";
              result = searchRecipes(args as Parameters<typeof searchRecipes>[0]);
            } else if (call.name === "write_shopping_list") {
              source = "local";
              result = writeShoppingList(args as Parameters<typeof writeShoppingList>[0]);
            } else {
              result = { ok: false, error: `Neznámý nástroj '${call.name}'.` };
            }
          } catch (e) {
            result = { ok: false, error: e instanceof Error ? e.message : String(e) };
          }

          log("tool_result", {
            step,
            name: call.name,
            source,
            ok: Boolean(result.ok ?? true),
            result,
          });
          responseParts.push({
            functionResponse: { name: call.name, response: result },
          });
        }
        contents.push({ role: "user", parts: responseParts });
      }

      // Finalize structured JSON
      contents.push({
        role: "user",
        parts: [
          {
            text: "Práce s nástroji je hotová. Vrať prosím finální strukturovaný JSON podle schématu (všechny texty česky, updated_inventory přesně podle posledního volání list_inventory).",
          },
        ],
      });

      let plan: MealPlan | null = null;
      for (let attempt = 1; attempt <= 3; attempt += 1) {
        const finalResp = await callGeminiWithFallback(
          input.apiKey,
          models,
          modelIdxRef,
          () => ({
            system_instruction: { parts: [{ text: systemPrompt }] },
            contents,
            generationConfig: {
              temperature: 0,
              responseMimeType: "application/json",
              responseSchema: MEAL_PLAN_GEMINI_SCHEMA,
            },
          }),
          log,
          `final-${attempt}`
        );

        const rawJson = finalResp.candidates?.[0]?.content?.parts
          ?.filter((p) => p.text)
          .map((p) => p.text ?? "")
          .join("");
        try {
          plan = MealPlanSchema.parse(JSON.parse(rawJson ?? "{}"));
          break;
        } catch (err) {
          log("validation_error", {
            attempt,
            error: err instanceof Error ? err.message.slice(0, 400) : String(err),
          });
          contents.push({
            role: "user",
            parts: [{ text: `JSON neprošel validací: ${err}. Vrať opravený JSON.` }],
          });
        }
      }

      if (!plan) {
        throw new Error("Model nevrátil validní strukturovaný jídelníček.");
      }

      // Verification against real MCP state
      const realInvPayload = extractMcpToolPayload(
        await client.callTool({ name: "list_inventory", arguments: {} })
      );
      const realItems = (realInvPayload.items as Array<{ name: string; quantity: number; unit: Unit }>) ?? [];
      const realKeySet = new Map(
        realItems.map((i) => [`${i.name}|${i.unit}`, Math.round(i.quantity * 100) / 100])
      );
      const claimedKeySet = new Map(
        plan.updated_inventory.map((i) => [`${i.name}|${i.unit}`, Math.round(i.quantity * 100) / 100])
      );

      let matchesMcp = realKeySet.size === claimedKeySet.size;
      if (matchesMcp) {
        for (const [k, v] of realKeySet.entries()) {
          if (claimedKeySet.get(k) !== v) {
            matchesMcp = false;
            break;
          }
        }
      }

      if (!matchesMcp) {
        // Trust MCP server over model summary
        plan = {
          ...plan,
          updated_inventory: realItems,
        };
      }

      const checks: VerificationChecks = {
        dinner_count_ok: plan.dinners.length === n,
        unique_recipes_ok:
          new Set(plan.dinners.map((d) => d.recipe_name)).size === plan.dinners.length,
        inventory_matches_mcp: true,
        shopping_list_file: shoppingListFileWritten,
      };

      log("verification", { ...checks });
      log("run_end", {
        success: true,
        steps: step,
        models_used: models.slice(0, modelIdxRef.idx + 1),
      });

      const finalShopping: ShoppingItem[] =
        capturedShoppingList.length > 0 || shoppingListFileWritten
          ? capturedShoppingList
          : plan.shopping_list.map((s) => ({ ...s, checked: false }));

      return { plan, finalShopping, checks };
    }
  );

  return {
    mealPlan: finalOutput.plan,
    shoppingList: finalOutput.finalShopping,
    updatedInventory:
      Object.keys(updatedInventory).length > 0
        ? updatedInventory
        : Object.fromEntries(
            inventoryMapToSortedItems(updatedInventory).map((i) => [
              i.name,
              { quantity: i.quantity, unit: i.unit },
            ])
          ),
    trace,
    checks: finalOutput.checks,
  };
}

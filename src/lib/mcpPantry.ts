import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { ALLOWED_UNITS, type InventoryItem, type InventoryMap, type Unit } from "./types";

function normName(name: string): string {
  return name.trim().toLowerCase();
}

function roundQty(qty: number): number {
  return Math.round(qty * 100) / 100;
}

function validateArgs(name: string, quantity: number, unit: string): string | null {
  if (!name || !name.trim()) return "Název položky nesmí být prázdný.";
  if (!Number.isFinite(quantity) || quantity <= 0) {
    return `Množství musí být kladné číslo, přišlo ${quantity}.`;
  }
  if (!ALLOWED_UNITS.includes(unit as Unit)) {
    return `Neznámá jednotka '${unit}'. Povolené jednotky: g, ml, pcs.`;
  }
  return null;
}

export function inventoryMapToSortedItems(map: InventoryMap): InventoryItem[] {
  return Object.entries(map)
    .sort(([a], [b]) => a.localeCompare(b, "cs"))
    .map(([name, entry]) => ({
      name,
      quantity: roundQty(entry.quantity),
      unit: entry.unit,
    }));
}

function toolJson(payload: Record<string, unknown>) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(payload) }],
    structuredContent: payload,
  };
}

export function createPantryMcpServer(state: InventoryMap): McpServer {
  const server = new McpServer({
    name: "spiz-pantry-inventory",
    version: "0.3.2",
  });

  server.registerTool(
    "list_inventory",
    {
      description: "List every item currently in the pantry with its quantity and unit.",
      inputSchema: {},
    },
    async () => {
      const items = inventoryMapToSortedItems(state);
      return toolJson({ ok: true, items, count: items.length });
    }
  );

  server.registerTool(
    "add_item",
    {
      description: "Add quantity of an item to the pantry (creates item if missing). unit: g, ml, or pcs.",
      inputSchema: {
        name: z.string().describe("Lowercase ingredient name"),
        quantity: z.number().describe("Positive amount to add"),
        unit: z.enum(["g", "ml", "pcs"]).describe("Unit: g, ml, or pcs"),
      },
    },
    async ({ name, quantity, unit }) => {
      const err = validateArgs(name, quantity, unit);
      if (err) return toolJson({ ok: false, error: err });
      const key = normName(name);
      if (state[key] && state[key].unit !== unit) {
        return toolJson({
          ok: false,
          error: `Neshoda jednotek pro '${key}': uloženo v '${state[key].unit}', přišlo '${unit}'.`,
        });
      }
      const nextQty = roundQty((state[key]?.quantity ?? 0) + quantity);
      state[key] = { quantity: nextQty, unit };
      return toolJson({ ok: true, item: { name: key, quantity: nextQty, unit } });
    }
  );

  server.registerTool(
    "deduct_item",
    {
      description:
        "Remove quantity of an item from the pantry (e.g. when cooking). Fails with ok=false if missing or insufficient.",
      inputSchema: {
        name: z.string().describe("Lowercase ingredient name"),
        quantity: z.number().describe("Positive amount to deduct"),
        unit: z.enum(["g", "ml", "pcs"]).describe("Unit: g, ml, or pcs"),
      },
    },
    async ({ name, quantity, unit }) => {
      const err = validateArgs(name, quantity, unit);
      if (err) return toolJson({ ok: false, error: err });
      const key = normName(name);
      if (!state[key]) {
        return toolJson({ ok: false, error: `Položka '${key}' není ve spíži.` });
      }
      if (state[key].unit !== unit) {
        return toolJson({
          ok: false,
          error: `Neshoda jednotek pro '${key}': uloženo v '${state[key].unit}', přišlo '${unit}'.`,
        });
      }
      if (state[key].quantity < quantity) {
        return toolJson({
          ok: false,
          error: `Nedostatek '${key}': ve spíži je ${state[key].quantity} ${unit}, požadováno ${quantity} ${unit}.`,
        });
      }
      const remaining = roundQty(state[key].quantity - quantity);
      if (remaining === 0) {
        delete state[key];
      } else {
        state[key] = { quantity: remaining, unit };
      }
      return toolJson({ ok: true, item: { name: key, quantity: remaining, unit } });
    }
  );

  server.registerTool(
    "check_quantity",
    {
      description: "Return how much of an item is in the pantry (quantity 0 if absent).",
      inputSchema: {
        name: z.string().describe("Ingredient name"),
      },
    },
    async ({ name }) => {
      const key = normName(name);
      if (!state[key]) {
        return toolJson({ ok: true, name: key, quantity: 0, unit: null, in_stock: false });
      }
      return toolJson({
        ok: true,
        name: key,
        quantity: roundQty(state[key].quantity),
        unit: state[key].unit,
        in_stock: true,
      });
    }
  );

  return server;
}

export function extractMcpToolPayload(result: unknown): Record<string, unknown> {
  const res = result as {
    structuredContent?: Record<string, unknown>;
    content?: Array<{ type?: string; text?: string }>;
    isError?: boolean;
  };
  let data: Record<string, unknown> | undefined = res?.structuredContent;
  if (!data) {
    const text = (res?.content ?? []).map((c) => c.text ?? "").join("");
    try {
      data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    } catch {
      data = { text };
    }
  }
  if (res?.isError) {
    data = { ...data, ok: false };
  }
  return data;
}

export async function withMcpPantrySession<T>(
  initialInventory: InventoryMap,
  fn: (client: Client, workingInventory: InventoryMap) => Promise<T>
): Promise<{ result: T; inventory: InventoryMap }> {
  const workingInventory: InventoryMap = structuredClone(initialInventory);
  const server = createPantryMcpServer(workingInventory);
  const client = new Client({ name: "spiz-web-agent", version: "0.3.2" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

  await Promise.all([
    server.connect(serverTransport),
    client.connect(clientTransport),
  ]);

  try {
    const result = await fn(client, workingInventory);
    return { result, inventory: workingInventory };
  } finally {
    await Promise.allSettled([client.close(), server.close()]);
  }
}

"""Pantry-inventory MCP server.

Built with the official MCP Python SDK (v2, `MCPServer`).
Exposes four tools over MCP (stdio transport):
    list_inventory, add_item, deduct_item, check_quantity

State is persisted in a JSON file (default: server/inventory.json, override
with the INVENTORY_FILE env variable) so the agent sees real, changing state.
"""

from __future__ import annotations

import json
import os
from pathlib import Path

from mcp.server.mcpserver import MCPServer  # mcp>=2 (formerly FastMCP)

INVENTORY_FILE = Path(
    os.environ.get("INVENTORY_FILE", Path(__file__).parent / "inventory.json")
)
ALLOWED_UNITS = {"g", "ml", "pcs"}

mcp = MCPServer("pantry-inventory")


# --------------------------------------------------------------------------- #
# Persistence helpers
# --------------------------------------------------------------------------- #
def _load() -> dict[str, dict]:
    if not INVENTORY_FILE.exists():
        return {}
    return json.loads(INVENTORY_FILE.read_text(encoding="utf-8"))


def _save(data: dict[str, dict]) -> None:
    INVENTORY_FILE.write_text(
        json.dumps(data, indent=2, ensure_ascii=False, sort_keys=True), encoding="utf-8"
    )


def _norm(name: str) -> str:
    return name.strip().lower()


def _validate(name: str, quantity: float, unit: str) -> str | None:
    if not name or not name.strip():
        return "Item name must not be empty."
    if quantity is None or quantity <= 0:
        return f"Quantity must be a positive number, got {quantity!r}."
    if unit not in ALLOWED_UNITS:
        return f"Unknown unit {unit!r}. Allowed units: {sorted(ALLOWED_UNITS)}."
    return None


# --------------------------------------------------------------------------- #
# MCP tools
# --------------------------------------------------------------------------- #
@mcp.tool()
def list_inventory() -> dict:
    """List every item currently in the pantry with its quantity and unit."""
    data = _load()
    return {
        "ok": True,
        "items": [{"name": k, **v} for k, v in sorted(data.items())],
        "count": len(data),
    }


@mcp.tool()
def add_item(name: str, quantity: float, unit: str) -> dict:
    """Add `quantity` of an item to the pantry (creates the item if missing).

    unit must be one of: g, ml, pcs.
    """
    if err := _validate(name, quantity, unit):
        return {"ok": False, "error": err}
    data = _load()
    key = _norm(name)
    if key in data and data[key]["unit"] != unit:
        return {
            "ok": False,
            "error": f"Unit mismatch for {key!r}: stored in {data[key]['unit']!r}, got {unit!r}.",
        }
    current = data.get(key, {"quantity": 0, "unit": unit})
    current["quantity"] = round(current["quantity"] + quantity, 2)
    data[key] = current
    _save(data)
    return {"ok": True, "item": {"name": key, **current}}


@mcp.tool()
def deduct_item(name: str, quantity: float, unit: str) -> dict:
    """Remove `quantity` of an item from the pantry (e.g. when cooking).

    Fails (ok=false) if the item does not exist or there is not enough of it.
    Items that reach zero are removed from the pantry.
    """
    if err := _validate(name, quantity, unit):
        return {"ok": False, "error": err}
    data = _load()
    key = _norm(name)
    if key not in data:
        return {"ok": False, "error": f"Item {key!r} is not in the pantry."}
    if data[key]["unit"] != unit:
        return {
            "ok": False,
            "error": f"Unit mismatch for {key!r}: stored in {data[key]['unit']!r}, got {unit!r}.",
        }
    if data[key]["quantity"] < quantity:
        return {
            "ok": False,
            "error": (
                f"Not enough {key!r}: have {data[key]['quantity']} {unit}, "
                f"tried to deduct {quantity} {unit}."
            ),
        }
    remaining = round(data[key]["quantity"] - quantity, 2)
    if remaining == 0:
        del data[key]
    else:
        data[key]["quantity"] = remaining
    _save(data)
    return {"ok": True, "item": {"name": key, "quantity": remaining, "unit": unit}}


@mcp.tool()
def check_quantity(name: str) -> dict:
    """Return how much of an item is in the pantry (quantity 0 if absent)."""
    data = _load()
    key = _norm(name)
    if key not in data:
        return {"ok": True, "name": key, "quantity": 0, "unit": None, "in_stock": False}
    return {"ok": True, "name": key, **data[key], "in_stock": True}


if __name__ == "__main__":
    mcp.run()  # stdio transport

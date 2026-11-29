"""Direct MCP CLI for everyday pantry management (list, add, deduct, check, reset).

Connects to ``server/inventory_server.py`` over real MCP stdio so manual edits
and agent runs share the exact same MCP server and validation rules.
"""

from __future__ import annotations

import argparse
import asyncio
import os
import shutil
import sys

from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client

from agent.agent import INITIAL_INVENTORY, INVENTORY_FILE, SERVER_SCRIPT, mcp_result_to_dict


def _ensure_inventory() -> None:
    if not INVENTORY_FILE.exists():
        shutil.copy(INITIAL_INVENTORY, INVENTORY_FILE)


async def _call_mcp(tool: str, args: dict) -> dict:
    _ensure_inventory()
    server = StdioServerParameters(
        command=sys.executable,
        args=[str(SERVER_SCRIPT)],
        env={**os.environ, "INVENTORY_FILE": str(INVENTORY_FILE)},
    )
    async with stdio_client(server) as (read, write):
        async with ClientSession(read, write) as session:
            await session.initialize()
            res = await session.call_tool(tool, args)
            return mcp_result_to_dict(res)


def _print_table(items: list[dict]) -> None:
    if not items:
        print("Pantry is empty.")
        return
    width = max(len(it["name"]) for it in items)
    print(f"{'ITEM':<{width}}  {'QTY':>8}  UNIT")
    print(f"{'-' * width}  {'-' * 8}  ----")
    for it in items:
        print(f"{it['name']:<{width}}  {it['quantity']:>8g}  {it['unit']}")


def main() -> None:
    ap = argparse.ArgumentParser(description="Manage pantry inventory via MCP server")
    sub = ap.add_subparsers(dest="cmd", required=True)

    sub.add_parser("list", help="List all items currently in the pantry")

    p_add = sub.add_parser("add", help="Add an item to the pantry")
    p_add.add_argument("name")
    p_add.add_argument("quantity", type=float)
    p_add.add_argument("unit", choices=["g", "ml", "pcs"])

    p_ded = sub.add_parser("deduct", help="Deduct an item from the pantry")
    p_ded.add_argument("name")
    p_ded.add_argument("quantity", type=float)
    p_ded.add_argument("unit", choices=["g", "ml", "pcs"])

    p_chk = sub.add_parser("check", help="Check stock of a single item")
    p_chk.add_argument("name")

    sub.add_parser("reset", help="Reset pantry to data/initial_inventory.json")

    args = ap.parse_args()

    if args.cmd == "reset":
        shutil.copy(INITIAL_INVENTORY, INVENTORY_FILE)
        print(f"Reset {INVENTORY_FILE.name} from {INITIAL_INVENTORY.name}.")
        return

    if args.cmd == "list":
        res = asyncio.run(_call_mcp("list_inventory", {}))
        if not res.get("ok"):
            print(f"Error: {res.get('error', res)}", file=sys.stderr)
            sys.exit(1)
        _print_table(res.get("items", []))
        return

    if args.cmd == "check":
        res = asyncio.run(_call_mcp("check_quantity", {"name": args.name}))
        if not res.get("ok"):
            print(f"Error: {res.get('error', res)}", file=sys.stderr)
            sys.exit(1)
        if res.get("in_stock"):
            print(f"{res['name']}: {res['quantity']:g} {res['unit']}")
        else:
            print(f"{res['name']}: not in stock (0)")
        return

    tool_name = "add_item" if args.cmd == "add" else "deduct_item"
    res = asyncio.run(
        _call_mcp(tool_name, {"name": args.name, "quantity": args.quantity, "unit": args.unit})
    )
    if not res.get("ok"):
        print(f"Error: {res.get('error', res)}", file=sys.stderr)
        sys.exit(1)
    it = res["item"]
    print(f"OK ({args.cmd}): {it['name']} -> {it['quantity']:g} {it['unit']}")


if __name__ == "__main__":
    main()

"""Unit and MCP stdio integration tests for hw3-pantry-agent."""

from __future__ import annotations

import json
import os
import sys
import tempfile
import unittest
from pathlib import Path

from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client
from pydantic import ValidationError

from agent import tools as agent_tools
from agent.agent import SERVER_SCRIPT, mcp_result_to_dict
from agent.models import Ingredient, MealPlan

ROOT = Path(__file__).resolve().parent.parent


class TestMCPInventoryServer(unittest.IsolatedAsyncioTestCase):
    async def test_mcp_stdio_crud_and_errors(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            inv_path = Path(tmp) / "inventory.json"
            server = StdioServerParameters(
                command=sys.executable,
                args=[str(SERVER_SCRIPT)],
                env={**os.environ, "INVENTORY_FILE": str(inv_path)},
            )
            async with stdio_client(server) as (read, write):
                async with ClientSession(read, write) as session:
                    await session.initialize()

                    async def call(name: str, args: dict) -> dict:
                        return mcp_result_to_dict(await session.call_tool(name, args))

                    # Starts empty
                    r = await call("list_inventory", {})
                    self.assertTrue(r["ok"])
                    self.assertEqual(r["items"], [])

                    # Add and merge quantities (normalised lowercase)
                    r = await call("add_item", {"name": "Eggs", "quantity": 4, "unit": "pcs"})
                    self.assertTrue(r["ok"])
                    r = await call("add_item", {"name": "eggs", "quantity": 2, "unit": "pcs"})
                    self.assertTrue(r["ok"])
                    self.assertEqual(r["item"]["quantity"], 6)

                    # Check quantity (present / absent)
                    r = await call("check_quantity", {"name": "eggs"})
                    self.assertTrue(r["in_stock"])
                    self.assertEqual(r["quantity"], 6)

                    r = await call("check_quantity", {"name": "saffron"})
                    self.assertFalse(r["in_stock"])
                    self.assertEqual(r["quantity"], 0)

                    # Validation errors
                    bad_unit = await call("add_item", {"name": "rice", "quantity": 1, "unit": "kg"})
                    self.assertFalse(bad_unit["ok"])

                    mismatch = await call("add_item", {"name": "eggs", "quantity": 100, "unit": "g"})
                    self.assertFalse(mismatch["ok"])

                    non_pos = await call("add_item", {"name": "rice", "quantity": 0, "unit": "g"})
                    self.assertFalse(non_pos["ok"])

                    # Deduct errors
                    too_much = await call("deduct_item", {"name": "eggs", "quantity": 10, "unit": "pcs"})
                    self.assertFalse(too_much["ok"])

                    missing = await call("deduct_item", {"name": "butter", "quantity": 10, "unit": "g"})
                    self.assertFalse(missing["ok"])

                    # Deduct down to zero removes item
                    r = await call("deduct_item", {"name": "eggs", "quantity": 4, "unit": "pcs"})
                    self.assertTrue(r["ok"])
                    self.assertEqual(r["item"]["quantity"], 2)

                    r = await call("deduct_item", {"name": "eggs", "quantity": 2, "unit": "pcs"})
                    self.assertTrue(r["ok"])
                    r = await call("list_inventory", {})
                    self.assertEqual(r["items"], [])


class TestLocalTools(unittest.TestCase):
    def test_search_recipes_diet_exclude_and_errors(self) -> None:
        r = agent_tools.search_recipes(query="", diet=["gluten-free", "dairy-free"], max_results=10)
        self.assertTrue(r["ok"])
        self.assertGreaterEqual(r["count"], 4)
        for rec in r["recipes"]:
            self.assertIn("gluten-free", rec["tags"])
            self.assertIn("dairy-free", rec["tags"])

        excluded = r["recipes"][0]["name"]
        r2 = agent_tools.search_recipes(
            query="", diet=["gluten-free", "dairy-free"], exclude=[excluded], max_results=10
        )
        self.assertTrue(r2["ok"])
        self.assertNotIn(excluded, [x["name"] for x in r2["recipes"]])

        unknown = agent_tools.search_recipes(query="", diet=["keto"])
        self.assertFalse(unknown["ok"])

        impossible = agent_tools.search_recipes(query="sushi", diet=["vegan"])
        self.assertFalse(impossible["ok"])

    def test_write_shopping_list_writes_and_validates(self) -> None:
        orig_dir = agent_tools.OUTPUT_DIR
        with tempfile.TemporaryDirectory() as tmp:
            agent_tools.OUTPUT_DIR = Path(tmp) / "output"
            try:
                res = agent_tools.write_shopping_list(
                    [{"name": "Spinach", "quantity": 150, "unit": "g"}],
                    title="Test List",
                )
                self.assertTrue(res["ok"])
                self.assertEqual(res["items_written"], 1)
                md = (agent_tools.OUTPUT_DIR / "shopping_list.md").read_text(encoding="utf-8")
                self.assertIn("spinach", md)
                js = json.loads((agent_tools.OUTPUT_DIR / "shopping_list.json").read_text(encoding="utf-8"))
                self.assertEqual(js[0]["name"], "spinach")

                bad = agent_tools.write_shopping_list([{"name": "milk", "quantity": -5, "unit": "ml"}])
                self.assertFalse(bad["ok"])
            finally:
                agent_tools.OUTPUT_DIR = orig_dir


class TestModelsAndTraces(unittest.TestCase):
    def test_ingredient_rejects_non_positive_quantity(self) -> None:
        with self.assertRaises(ValidationError):
            Ingredient(name="milk", quantity=0, unit="ml")
        with self.assertRaises(ValidationError):
            Ingredient(name="milk", quantity=-10, unit="ml")

    def test_recorded_meal_plans_validate(self) -> None:
        for fname in ("run1_meal_plan.json", "run2_meal_plan.json"):
            p = ROOT / "traces" / fname
            self.assertTrue(p.exists(), f"Missing recorded output {p}")
            plan = MealPlan.model_validate_json(p.read_text(encoding="utf-8"))
            self.assertGreaterEqual(len(plan.dinners), 4)


if __name__ == "__main__":
    unittest.main()

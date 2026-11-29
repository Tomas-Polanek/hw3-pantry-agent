"""Agent-side (local) tools: recipe search (mocked) and shopping-list writer.

Each tool returns a JSON-serialisable dict with an ``ok`` flag so the agent
loop can feed errors back to the model and let it re-plan.
"""

from __future__ import annotations

import json
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RECIPES_FILE = ROOT / "data" / "recipes.json"
OUTPUT_DIR = ROOT / "output"
ALLOWED_UNITS = {"g", "ml", "pcs"}

KNOWN_DIETS = {"vegetarian", "vegan", "gluten-free", "dairy-free", "pescatarian"}


def _load_recipes() -> list[dict]:
    return json.loads(RECIPES_FILE.read_text(encoding="utf-8"))


# --------------------------------------------------------------------------- #
# Tool: search_recipes (mocked recipe "web search")
# --------------------------------------------------------------------------- #
def search_recipes(
    query: str = "",
    diet: list[str] | None = None,
    exclude: list[str] | None = None,
    max_results: int = 5,
) -> dict:
    """Search the (mocked) recipe database."""
    diet = [d.strip().lower() for d in (diet or []) if d and d.strip()]
    unknown = [d for d in diet if d not in KNOWN_DIETS]
    if unknown:
        return {
            "ok": False,
            "error": f"Unknown diet(s) {unknown}. Supported: {sorted(KNOWN_DIETS)}.",
        }
    exclude_l = {e.strip().lower() for e in (exclude or [])}
    words = [w for w in query.lower().replace(",", " ").split() if w not in {"any", "dinner", "recipe", "recipes"}]

    results = []
    for r in _load_recipes():
        tags = set(r["tags"])
        if "pescatarian" in diet and "vegetarian" in tags:
            tags.add("pescatarian")
        if not all(d in tags for d in diet):
            continue
        if r["name"].lower() in exclude_l:
            continue
        haystack = " ".join([r["name"], *r["keywords"], *(i["name"] for i in r["ingredients"])]).lower()
        score = sum(1 for w in words if w in haystack)
        if words and score == 0:
            continue
        results.append((score, r))

    results.sort(key=lambda x: -x[0])
    max_results = max(1, min(int(max_results or 5), 10))
    found = [r for _, r in results[:max_results]]
    if not found:
        return {
            "ok": False,
            "error": (
                f"No recipes found for query={query!r}, diet={diet}. "
                "Try a broader query (e.g. empty string) or fewer constraints."
            ),
        }
    return {"ok": True, "count": len(found), "recipes": found}


# --------------------------------------------------------------------------- #
# Tool: write_shopping_list
# --------------------------------------------------------------------------- #
def write_shopping_list(items: list[dict], title: str = "Shopping list") -> dict:
    """Write the shopping list to output/shopping_list.md and .json."""
    if not isinstance(items, list):
        return {"ok": False, "error": "`items` must be a list of {name, quantity, unit}."}
    clean: list[dict] = []
    for i, it in enumerate(items):
        try:
            name = str(it["name"]).strip().lower()
            qty = float(it["quantity"])
            unit = str(it["unit"]).strip()
        except (KeyError, TypeError, ValueError):
            return {"ok": False, "error": f"Item #{i} is malformed: {it!r}"}
        if not name or qty <= 0 or unit not in ALLOWED_UNITS:
            return {"ok": False, "error": f"Item #{i} has invalid values: {it!r}"}
        clean.append({"name": name, "quantity": round(qty, 2), "unit": unit})

    OUTPUT_DIR.mkdir(exist_ok=True)
    md_path = OUTPUT_DIR / "shopping_list.md"
    lines = [f"# {title}", "", f"_Generated {datetime.now():%Y-%m-%d %H:%M}_", ""]
    if clean:
        lines += [f"- [ ] {c['name']} — {c['quantity']:g} {c['unit']}" for c in clean]
    else:
        lines.append("Nothing to buy — the pantry has everything. 🎉")
    md_path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    (OUTPUT_DIR / "shopping_list.json").write_text(
        json.dumps(clean, indent=2, ensure_ascii=False), encoding="utf-8"
    )
    rel_path = md_path.relative_to(ROOT) if md_path.is_relative_to(ROOT) else md_path
    return {"ok": True, "path": str(rel_path), "items_written": len(clean)}


# --------------------------------------------------------------------------- #
# JSON-schema declarations exposed to the LLM
# --------------------------------------------------------------------------- #
_INGREDIENT_SCHEMA = {
    "type": "object",
    "properties": {
        "name": {"type": "string"},
        "quantity": {"type": "number"},
        "unit": {"type": "string", "enum": sorted(ALLOWED_UNITS)},
    },
    "required": ["name", "quantity", "unit"],
}

LOCAL_TOOL_SCHEMAS = [
    {
        "name": "search_recipes",
        "description": (
            "Search a recipe database (mocked web search). Returns recipes with exact "
            "ingredient quantities (for 2 servings) and steps. Filter by diet tags."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "query": {
                    "type": "string",
                    "description": "Free-text keywords (ingredients, cuisine). Empty string = any recipe.",
                },
                "diet": {
                    "type": "array",
                    "items": {"type": "string", "enum": sorted(KNOWN_DIETS)},
                    "description": "Required diet tags, all must match.",
                },
                "exclude": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": "Recipe names to exclude (already chosen).",
                },
                "max_results": {"type": "integer", "description": "1-10, default 5"},
            },
            "required": ["query"],
        },
    },
    {
        "name": "write_shopping_list",
        "description": (
            "Write the final shopping list (ONLY missing ingredients with the missing amount) "
            "to a markdown file. Call exactly once, after checking the pantry."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "items": {"type": "array", "items": _INGREDIENT_SCHEMA},
                "title": {"type": "string"},
            },
            "required": ["items"],
        },
    },
]

LOCAL_TOOLS = {
    "search_recipes": search_recipes,
    "write_shopping_list": write_shopping_list,
}

"""Home-Inventory + Shopping Agent (Option B).

Explicit agent loop:
    1. send conversation + tool declarations to Gemini
    2. if the model returns function calls -> execute them (MCP or local tools),
       append the results to the conversation, go to 1
    3. if the model returns plain text (no calls) -> the "act" phase is done
    4. "finalize" phase: one more call with a JSON response schema (Pydantic
       MealPlan) -> validated structured output
    The loop is bounded by MAX_STEPS and terminates cleanly in every case.

Usage:
    python -m agent.agent "plan 5 dinners, vegetarian" --trace traces/run1.jsonl
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import re
import shutil
import sys
from pathlib import Path

from google import genai
from google.genai import errors as genai_errors
from google.genai import types
from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client
from pydantic import ValidationError

from agent.models import Ingredient, MealPlan
from agent.tools import LOCAL_TOOL_SCHEMAS, LOCAL_TOOLS, OUTPUT_DIR, ROOT
from agent.tracing import Tracer

MODELS = [m.strip() for m in os.environ.get(
    "GEMINI_MODELS",
    os.environ.get("GEMINI_MODEL", "gemini-3.5-flash,gemini-3.5-flash-lite,gemini-3.1-flash-lite,gemini-3.8-flash,gemini-3.7-flash"),
).split(",") if m.strip()]
MAX_STEPS = int(os.environ.get("MAX_STEPS", "30"))
REQUEST_TIMEOUT_S = float(os.environ.get("REQUEST_TIMEOUT_S", "120"))
SERVER_SCRIPT = ROOT / "server" / "inventory_server.py"
INVENTORY_FILE = ROOT / "server" / "inventory.json"
INITIAL_INVENTORY = ROOT / "data" / "initial_inventory.json"

SYSTEM_PROMPT = """\
You are a home-cooking assistant agent. You manage a pantry through MCP tools and \
plan dinners. Work step by step using tools - never invent pantry contents or recipes.

Procedure:
1. Call list_inventory to see what is at home.
2. Call search_recipes (respect dietary constraints via the `diet` argument) and pick \
exactly N different recipes. Prefer recipes that use what is already in the pantry. \
If a search returns no results, broaden the query and try again.
3. Aggregate the TOTAL required quantity of every ingredient across all chosen dinners. \
For each ingredient call check_quantity. missing = max(0, required - in_stock).
4. Call write_shopping_list ONCE with only the missing ingredients and missing amounts.
5. Simulate the week: call add_item for every purchased (missing) item, then call \
deduct_item for the total required quantity of every ingredient used.
6. If a tool returns ok=false, read the error, fix the arguments or re-plan \
(e.g. choose another recipe) - do not give up.
7. Call list_inventory one last time, then reply with a short plain-text summary \
(no tool calls). That ends the task.
Units are always one of: g, ml, pcs. Ingredient names are lowercase.
Efficiency: tool calls returned in one turn are executed in order, so BATCH them - \
e.g. all check_quantity calls in one turn; write_shopping_list + all add_item calls in \
one turn; all deduct_item calls followed by list_inventory in one turn."""

FINALIZE_PROMPT = """\
The tool work is done. Now produce the final result as JSON matching the schema: \
the chosen dinners with ingredients and steps, the shopping list (ONLY the missing \
items you wrote), and updated_inventory exactly as returned by the last list_inventory call."""


# --------------------------------------------------------------------------- #
# LLM wrapper: retries with backoff + model fallback on exhausted daily quota
# --------------------------------------------------------------------------- #
class LLMUnavailable(Exception):
    """Raised when no model can answer - the agent loop then stops cleanly."""


class LLM:
    def __init__(self, client: genai.Client, models: list[str], tracer: Tracer, max_retries: int = 3):
        self.client, self.models, self.tracer, self.max_retries = client, models, tracer, max_retries
        self.idx = 0

    @property
    def model(self) -> str:
        return self.models[self.idx]

    def _next_model(self, step, reason: str, err: Exception) -> None:
        self.tracer.log("model_fallback", step=step, from_model=self.model, reason=reason)
        print(f"[agent] {self.model}: {reason} -> falling back")
        self.idx += 1
        if self.idx >= len(self.models):
            raise LLMUnavailable(f"No model available (last: {reason})") from err

    async def generate(self, contents, config_factory, step):
        retries = 0
        while True:
            try:
                return await asyncio.wait_for(
                    self.client.aio.models.generate_content(
                        model=self.model, contents=contents, config=config_factory(self.model)
                    ),
                    timeout=REQUEST_TIMEOUT_S,
                )
            except (genai_errors.APIError, asyncio.TimeoutError) as e:
                code = getattr(e, "code", None)
                msg = str(e) or type(e).__name__
                if code == 429 and "PerDay" in msg:
                    self._next_model(step, "daily free-tier quota exhausted", e)
                    retries = 0
                    continue
                if code == 404:
                    self._next_model(step, "model not available", e)
                    retries = 0
                    continue
                retryable = isinstance(e, asyncio.TimeoutError) or code in (429, 500, 502, 503, 504)
                if not retryable:
                    raise LLMUnavailable(f"{code}: {msg[:500]}") from e
                retries += 1
                if retries > self.max_retries:  # model overloaded -> try the next one
                    self._next_model(step, f"still failing after {self.max_retries} retries ({code or 'timeout'})", e)
                    retries = 0
                    continue
                delay = min(2 ** retries, 20)
                self.tracer.log("llm_retry", step=step, model=self.model, code=code or "timeout",
                                attempt=retries, delay_s=delay, error=msg[:300])
                await asyncio.sleep(delay)


# --------------------------------------------------------------------------- #
# Helpers
# --------------------------------------------------------------------------- #
def mcp_result_to_dict(result) -> dict:
    """Convert an MCP CallToolResult into a plain dict for the LLM."""
    data = getattr(result, "structuredContent", None) or getattr(result, "structured_content", None)
    if data is None:
        text = "".join(getattr(c, "text", "") for c in (getattr(result, "content", None) or []))
        try:
            data = json.loads(text) if text else {}
        except json.JSONDecodeError:
            data = {"text": text}
    if isinstance(data, dict) and set(data) == {"result"} and isinstance(data["result"], dict):
        data = data["result"]
    if not isinstance(data, dict):
        data = {"result": data}
    if getattr(result, "isError", False) or getattr(result, "is_error", False):
        data.setdefault("ok", False)
    return data


def parse_n(request: str) -> int | None:
    m = re.search(r"(\d+)\s*(?:dinners|dinner|meals|days)", request.lower())
    return int(m.group(1)) if m else None


# --------------------------------------------------------------------------- #
# Agent
# --------------------------------------------------------------------------- #
async def run_agent(request: str, trace_path: Path, reset_inventory: bool = True) -> MealPlan | None:
    if reset_inventory:
        shutil.copy(INITIAL_INVENTORY, INVENTORY_FILE)

    n = parse_n(request)
    if n is None:
        # Clarifying question instead of guessing.
        answer = input("How many dinners should I plan? ").strip()
        if not answer.isdigit() or int(answer) < 1:
            print("Need a positive number of dinners. Exiting.")
            return None
        n = int(answer)
        request = f"{request} (plan {n} dinners)"

    tracer = Tracer(trace_path)
    client = genai.Client()  # reads GEMINI_API_KEY

    server = StdioServerParameters(
        command=sys.executable,
        args=[str(SERVER_SCRIPT)],
        env={**os.environ, "INVENTORY_FILE": str(INVENTORY_FILE)},
    )

    async with stdio_client(server) as (read, write):
        async with ClientSession(read, write) as session:
            await session.initialize()

            # ---- tool discovery: MCP tools + local tools ----------------
            mcp_tools = (await session.list_tools()).tools
            mcp_names = {t.name for t in mcp_tools}
            declarations = [
                types.FunctionDeclaration(
                    name=t.name,
                    description=t.description or "",
                    parameters_json_schema=t.inputSchema if getattr(t, "inputSchema", None) is not None else t.input_schema,
                )
                for t in mcp_tools
            ] + [
                types.FunctionDeclaration(
                    name=s["name"], description=s["description"], parameters_json_schema=s["parameters"]
                )
                for s in LOCAL_TOOL_SCHEMAS
            ]
            tool_names = [d.name for d in declarations]
            tracer.log("run_start", request=request, n_dinners=n, model=MODELS[0], fallback_models=MODELS[1:],
                       max_steps=MAX_STEPS, tools=tool_names, mcp_tools=sorted(mcp_names))

            def act_config(model: str) -> types.GenerateContentConfig:
                return types.GenerateContentConfig(
                    system_instruction=SYSTEM_PROMPT,
                    tools=[types.Tool(function_declarations=declarations)],
                    automatic_function_calling=types.AutomaticFunctionCallingConfig(disable=True),
                    temperature=0.2,
                    thinking_config=types.ThinkingConfig(thinking_level="low") if model.startswith("gemini-3") else None,
                )

            llm = LLM(client, MODELS, tracer)
            contents: list[types.Content] = [
                types.Content(role="user", parts=[types.Part.from_text(text=request)])
            ]

            async def execute(name: str, args: dict) -> tuple[dict, str]:
                """Run one tool call; never raises - errors go back to the model."""
                try:
                    if name in mcp_names:
                        res = await session.call_tool(name, args)
                        return mcp_result_to_dict(res), "mcp"
                    if name in LOCAL_TOOLS:
                        return LOCAL_TOOLS[name](**args), "local"
                    return {"ok": False, "error": f"Unknown tool {name!r}. Available: {tool_names}"}, "agent"
                except TypeError as e:  # bad / missing arguments
                    return {"ok": False, "error": f"Bad arguments for {name}: {e}"}, "agent"
                except Exception as e:  # noqa: BLE001
                    return {"ok": False, "error": f"{type(e).__name__}: {e}"}, "agent"

            # ---- ACT phase: explicit loop ------------------------------
            finished = False
            aborted: str | None = None
            for step in range(1, MAX_STEPS + 1):
                tracer.log("llm_request", step=step, messages=len(contents), model=llm.model)
                try:
                    resp = await llm.generate(contents, act_config, step)
                except LLMUnavailable as e:
                    aborted = str(e)
                    tracer.log("terminated", step=step, reason=f"LLM unavailable: {aborted[:300]}")
                    print(f"[agent] LLM unavailable, stopping cleanly: {aborted[:200]}")
                    break

                cand = resp.candidates[0] if resp.candidates else None
                if cand is None or cand.content is None:
                    tracer.log("llm_error", step=step, error="empty response")
                    contents.append(types.Content(role="user", parts=[types.Part.from_text(
                        text="Your last response was empty. Continue with the procedure.")]))
                    continue

                contents.append(cand.content)  # keeps thought signatures intact
                calls = [p.function_call for p in cand.content.parts or [] if p.function_call]
                text = "".join(p.text or "" for p in cand.content.parts or [] if p.text and not p.thought)
                usage = resp.usage_metadata
                tracer.log(
                    "llm_response", step=step, text=text.strip(),
                    function_calls=[{"name": c.name, "args": dict(c.args or {})} for c in calls],
                    usage=f"{usage.prompt_token_count}/{usage.candidates_token_count}" if usage else None,
                )

                if not calls:
                    finished = True
                    print(f"\n[agent] {text.strip()}\n")
                    break

                parts = []
                for c in calls:
                    args = dict(c.args or {})
                    print(f"[step {step:02d}] {c.name}({json.dumps(args, ensure_ascii=False)})")
                    tracer.log("tool_call", step=step, name=c.name, args=args)
                    result, source = await execute(c.name, args)
                    ok = bool(result.get("ok", True))
                    tracer.log("tool_result", step=step, name=c.name, source=source, ok=ok, result=result)
                    if not ok:
                        print(f"          -> ERROR: {result.get('error')}")
                    parts.append(types.Part.from_function_response(name=c.name, response=result))
                contents.append(types.Content(role="user", parts=parts))

            if not finished and not aborted:
                tracer.log("terminated", reason=f"MAX_STEPS={MAX_STEPS} reached")
                print("[agent] Step limit reached - producing best-effort result.")

            # ---- FINALIZE phase: structured output ---------------------
            contents.append(types.Content(role="user", parts=[types.Part.from_text(text=FINALIZE_PROMPT)]))

            def final_config(model: str) -> types.GenerateContentConfig:
                return types.GenerateContentConfig(
                    system_instruction=SYSTEM_PROMPT,
                    response_mime_type="application/json",
                    response_schema=MealPlan,
                    temperature=0,
                )

            plan: MealPlan | None = None
            for attempt in range(1, 4 if not aborted else 1):
                try:
                    resp = await llm.generate(contents, final_config, step=f"final-{attempt}")
                except LLMUnavailable as e:
                    tracer.log("terminated", reason=f"LLM unavailable in finalize: {str(e)[:300]}")
                    break
                try:
                    plan = MealPlan.model_validate_json(resp.text)
                    break
                except (ValidationError, ValueError) as e:
                    tracer.log("validation_error", attempt=attempt, error=str(e)[:1000])
                    contents.append(types.Content(role="user", parts=[types.Part.from_text(
                        text=f"The JSON did not validate: {e}. Return corrected JSON.")]))

            # ---- verification against real MCP state ------------------
            real_inv = mcp_result_to_dict(await session.call_tool("list_inventory", {}))
            checks = {}
            if plan:
                real = {(i["name"], i["unit"]): round(i["quantity"], 2) for i in real_inv.get("items", [])}
                claimed = {(i.name, i.unit): round(i.quantity, 2) for i in plan.updated_inventory}
                checks = {
                    "dinner_count_ok": len(plan.dinners) == n,
                    "unique_recipes_ok": len({d.recipe_name for d in plan.dinners}) == len(plan.dinners),
                    "inventory_matches_mcp": real == claimed,
                    "shopping_list_file": (OUTPUT_DIR / "shopping_list.md").exists(),
                }
                if real != claimed:
                    # trust the server, not the model
                    plan = plan.model_copy(update={"updated_inventory": [
                        Ingredient(name=k[0], unit=k[1], quantity=v) for k, v in sorted(real.items())
                    ]})
                tracer.log("verification", **checks)
                tracer.log("final_output", meal_plan=plan.model_dump())
                OUTPUT_DIR.mkdir(exist_ok=True)
                (OUTPUT_DIR / "meal_plan.json").write_text(
                    plan.model_dump_json(indent=2), encoding="utf-8")
            tracer.log("run_end", success=plan is not None, steps=step, checks=checks,
                       models_used=MODELS[: llm.idx + 1])
            md = tracer.write_markdown()
            print(f"[agent] trace: {trace_path}  |  readable: {md}")
            return plan


def print_plan(plan: MealPlan) -> None:
    print("=" * 60)
    print("MENU")
    for d in plan.dinners:
        print(f"  Day {d.day}: {d.recipe_name}")
    print("\nSHOPPING LIST (missing only)")
    for i in plan.shopping_list or []:
        print(f"  - {i.name}: {i.quantity:g} {i.unit}")
    if not plan.shopping_list:
        print("  (nothing to buy)")
    print("\nPANTRY AFTER THE WEEK")
    for i in plan.updated_inventory:
        print(f"  - {i.name}: {i.quantity:g} {i.unit}")
    print(f"\nNotes: {plan.notes}")
    print("=" * 60)


def main() -> None:
    ap = argparse.ArgumentParser(description="Home-inventory + shopping agent (MCP)")
    ap.add_argument("request", help='e.g. "plan 5 dinners, vegetarian"')
    ap.add_argument("--trace", default="traces/run.jsonl", help="trace output path (.jsonl)")
    ap.add_argument("--keep-inventory", action="store_true",
                    help="do not reset the pantry to data/initial_inventory.json")
    a = ap.parse_args()
    plan = asyncio.run(run_agent(a.request, ROOT / a.trace, reset_inventory=not a.keep_inventory))
    if plan:
        print_plan(plan)
    else:
        sys.exit(1)


if __name__ == "__main__":
    main()

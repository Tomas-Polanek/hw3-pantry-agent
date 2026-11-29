# 🥫 Pantry Agent: Home-Inventory + Shopping Agent (MCP)

**Homework 3, Option B** · AI for Software Developers · Tomáš Polánek

A small **MCP server** that manages a pantry inventory, plus a **client agent** with an
**explicit agent loop** (Gemini function calling) that plans *N* dinners, writes a shopping
list of **only the missing items**, and updates the inventory after the week is "cooked".

```
$ python -m agent.agent "plan 5 dinners, vegetarian"
```

## Assignment Deliverables Checklist (Option B)

| Requirement | Implementation / Deliverable |
|---|---|
| MCP pantry server (`list_inventory`, `add_item`, `deduct_item`, `check_quantity`) | [`server/inventory_server.py`](server/inventory_server.py) (official Python MCP SDK `MCPServer`) |
| Explicit agent loop + error recovery + clarifying question | [`agent/agent.py`](agent/agent.py) (`while`/`for` loop, no framework executor) |
| Agent-side tools (`search_recipes` mocked, `write_shopping_list`) | [`agent/tools.py`](agent/tools.py), [`data/recipes.json`](data/recipes.json) |
| Structured outputs + MCP state verification | [`agent/models.py`](agent/models.py) (Pydantic `MealPlan`, verified against MCP `list_inventory`) |
| Two full traces of successful runs | [`traces/run1_vegetarian_5_dinners.jsonl`](traces/run1_vegetarian_5_dinners.jsonl) ([`.md`](traces/run1_vegetarian_5_dinners.md)) & [`traces/run2_glutenfree_dairyfree_4_dinners.jsonl`](traces/run2_glutenfree_dairyfree_4_dinners.jsonl) ([`.md`](traces/run2_glutenfree_dairyfree_4_dinners.md)) |
| Automated unit & MCP `stdio` integration tests | [`tests/test_pantry_agent.py`](tests/test_pantry_agent.py) |

## Architecture

```mermaid
flowchart LR
    U["User: plan 5 dinners, vegetarian"] --> A
    subgraph Client["agent/ (MCP client)"]
        A["agent.py<br/>explicit loop"] --> T["tools.py<br/>search_recipes (mock)<br/>write_shopping_list"]
        A --> TR["tracing.py<br/>JSONL + Markdown trace"]
        A --> M["models.py<br/>Pydantic MealPlan"]
    end
    A <-->|"function calling"| LLM["Gemini API"]
    A <-->|"MCP over stdio"| S["server/inventory_server.py<br/>MCPServer"]
    S <--> DB[("inventory.json")]
    T --> R[("data/recipes.json")]
    T --> O["output/shopping_list.md"]
```

```
          ┌──────────────── ACT phase (≤ MAX_STEPS) ────────────────┐
request → │ LLM → function calls? ──yes──► execute (MCP / local) ──┐ │
          │   ▲                                                    │ │
          │   └──────────── tool results appended ◄────────────────┘ │
          │   no calls (plain text) → break                          │
          └──────────────────────────────────────────────────────────┘
                  ▼
          FINALIZE: LLM with response_schema=MealPlan → Pydantic validate (retry ≤3)
                  ▼
          VERIFY against real MCP state → meal_plan.json + trace
```

### Tools (6 in total)

| Tool | Where | Purpose |
|---|---|---|
| `list_inventory()` | **MCP server** | All pantry items |
| `add_item(name, quantity, unit)` | **MCP server** | Add stock (purchased items) |
| `deduct_item(name, quantity, unit)` | **MCP server** | Consume stock; errors on missing item, unit mismatch or insufficient amount |
| `check_quantity(name)` | **MCP server** | Amount in stock (0 if absent) |
| `search_recipes(query, diet, exclude, max_results)` | agent (local, **mocked** web search) | Recipes with exact quantities, filtered by diet |
| `write_shopping_list(items, title)` | agent (local) | Writes `output/shopping_list.md` + `.json` |

### Agent loop details (`agent/agent.py`)
- **Explicit loop**: no framework executor. Each iteration sends the conversation plus tool
  declarations to Gemini (`automatic_function_calling` disabled). The loop executes every
  returned function call (parallel calls supported), appends the results and repeats.
- **Tool discovery**: MCP tools come from `session.list_tools()` at runtime. Their JSON schemas
  are passed to Gemini unchanged.
- **Error handling & resilience**: tools never raise into the loop. Errors (`ok: false` with a message) go
  back to the model, which fixes its arguments or re-plans. Unknown tools and bad arguments are
  caught as well. Transient LLM/API errors (HTTP 429/5xx or timeouts) trigger exponential-backoff
  retries, and exhausted free-tier daily quota (HTTP 429 `PerDay`) or overloaded models automatically
  fall back across `GEMINI_MODELS`. A request without a number of dinners triggers a **clarifying question**.
- **Clean termination**: the loop stops when the model answers without tool calls, or at
  `MAX_STEPS` (default 30). Either way the run goes on to finalize and writes its trace.
- **Structured output**: the final answer is generated with `response_schema=MealPlan` and
  validated by Pydantic, with up to 3 correction retries.
- **Verification**: after the run the agent checks the dinner count, recipe uniqueness, that
  the shopping-list file exists, and that `updated_inventory` matches the **real MCP state**.
  The server is trusted over the model.

## Setup

Requires Python 3.11+ and a Gemini API key (free at <https://aistudio.google.com/apikey>).

```powershell
git clone https://github.com/Tomas-Polanek/hw3-pantry-agent.git
cd hw3-pantry-agent
python -m venv .venv
.\.venv\Scripts\activate           # Linux/macOS: source .venv/bin/activate
pip install -r requirements.txt
$env:GEMINI_API_KEY = "..."         # Linux/macOS: export GEMINI_API_KEY=...
```

Optional env vars:
- `GEMINI_MODELS`: comma-separated fallback chain (default `gemini-3.5-flash,gemini-3.5-flash-lite,gemini-3.1-flash-lite,gemini-3.8-flash,gemini-3.7-flash`)
- `GEMINI_MODEL`: single-model override if `GEMINI_MODELS` is not set (default `gemini-3.5-flash`)
- `MAX_STEPS`: maximum iterations of the explicit loop (default `30`)
- `REQUEST_TIMEOUT_S`: per-request LLM timeout in seconds (default `120`)

## Usage / example inputs

```powershell
python -m agent.agent "plan 5 dinners, vegetarian" --trace traces/run1.jsonl
python -m agent.agent "plan 4 dinners, gluten-free and dairy-free" --trace traces/run2.jsonl
python -m agent.agent "plan 3 dinners, vegan"
python -m agent.agent "plan dinners"          # -> agent asks: how many?
python -m agent.agent "plan 2 dinners" --keep-inventory   # continue from current pantry
```

Each run resets the pantry to `data/initial_inventory.json` (unless `--keep-inventory`) and writes:
- `output/shopping_list.md` / `.json`: missing items only
- `output/meal_plan.json`: the structured `MealPlan`
- `traces/<name>.jsonl`: full machine-readable trace, and `traces/<name>.md`: readable version

The MCP server works on its own too, e.g. via the included pantry CLI, the MCP Inspector, or any MCP client:
```powershell
# Direct pantry management over MCP stdio
python -m agent.pantry_cli list
python -m agent.pantry_cli add "eggs" 6 pcs
python -m agent.pantry_cli deduct "milk" 200 ml
python -m agent.pantry_cli check "eggs"
python -m agent.pantry_cli reset

# MCP Inspector
npx @modelcontextprotocol/inspector python server/inventory_server.py

# Unit & MCP stdio integration tests
python -m unittest discover -s tests -v
```

## Traces of successful runs

| Run | Request | Highlights | Artifacts |
|---|---|---|---|
| 1 | `plan 5 dinners, vegetarian` | Model fallback (`gemini-3.5-flash` -> `gemini-3.5-flash-lite`) + error recovery when `search_recipes(query="vegetarian")` returns 0 hits | [JSONL](traces/run1_vegetarian_5_dinners.jsonl) · [readable](traces/run1_vegetarian_5_dinners.md) · [console](traces/run1_console.log) · [plan](traces/run1_meal_plan.json) · [shopping list](traces/run1_shopping_list.md) |
| 2 | `plan 4 dinners, gluten-free and dairy-free` | Multi-constraint filtering (`gluten-free` + `dairy-free`), batched MCP calls, verified final inventory | [JSONL](traces/run2_glutenfree_dairyfree_4_dinners.jsonl) · [readable](traces/run2_glutenfree_dairyfree_4_dinners.md) · [console](traces/run2_console.log) · [plan](traces/run2_meal_plan.json) · [shopping list](traces/run2_shopping_list.md) |

Every trace logs each LLM request/response (text, function calls, token usage), every tool
call with its arguments and result (`mcp` or `local`), errors, the verification checks and
the final structured output.

## Bonus: Interactive Web & Mobile PWA ("Spíž AI")

Because I decided to actively use this pantry and meal-planning system at home on my phone and PC,
I extended the repository with a full Next.js 15 + TypeScript Liquid Glass PWA (`src/`, `public/`,
`package.json`) powered by the official `@modelcontextprotocol/sdk` (`InMemoryTransport`) and
the Gemini API, with Czech UI (`cs-CZ`), cooking mode, and server-side API key protection.

All Homework 3 Python deliverables (`server/`, `agent/`, `traces/`, `tests/`) remain completely
standalone and require only Python (`pip install -r requirements.txt`). Running the bonus web UI
is optional:
```powershell
npm install
npm run dev   # starts on http://localhost:3005
```

## Project structure

```
server/inventory_server.py   MCP server (4 pantry tools, JSON persistence)
agent/agent.py               explicit agent loop + MCP client + finalize/verify
agent/pantry_cli.py          direct CLI over MCP stdio (list/add/deduct/check/reset)
agent/tools.py               search_recipes (mock), write_shopping_list
agent/models.py              Pydantic structured outputs
agent/tracing.py             JSONL/Markdown tracer
data/recipes.json            mocked recipe database (15 recipes, diet tags)
data/initial_inventory.json  starting pantry
tests/test_pantry_agent.py   unit & MCP stdio integration tests
traces/                      traces of the two successful runs
src/ & public/               (bonus) Next.js 15 PWA web/mobile UI + TS MCP layer
pyproject.toml               package metadata & CLI entry points
CHANGELOG.md                 version history
```

"""Minimal run tracer: writes every agent-loop event to a JSONL file and
renders a human-readable Markdown version at the end of the run."""

from __future__ import annotations

import json
import time
from datetime import datetime
from pathlib import Path
from typing import Any


class Tracer:
    def __init__(self, path: Path):
        self.path = path
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.path.write_text("", encoding="utf-8")
        self.t0 = time.perf_counter()
        self.events: list[dict] = []

    def log(self, event: str, **data: Any) -> None:
        rec = {
            "ts": datetime.now().isoformat(timespec="milliseconds"),
            "elapsed_s": round(time.perf_counter() - self.t0, 3),
            "event": event,
            **data,
        }
        self.events.append(rec)
        with self.path.open("a", encoding="utf-8") as f:
            f.write(json.dumps(rec, ensure_ascii=False, default=str) + "\n")

    # ------------------------------------------------------------------ #
    def write_markdown(self) -> Path:
        md = self.path.with_suffix(".md")
        out = [f"# Trace: `{self.path.name}`", ""]
        for e in self.events:
            ev = e["event"]
            head = f"**[{e['elapsed_s']:7.2f}s] {ev}**"
            if ev == "run_start":
                out += [head, "", f"- request: `{e['request']}`", f"- model: `{e['model']}`",
                        f"- tools: {', '.join(e['tools'])}", ""]
            elif ev == "llm_response":
                out.append(f"{head} (step {e['step']}, tokens in/out: {e.get('usage')})")
                if e.get("text"):
                    out += ["", "> " + e["text"].replace("\n", "\n> ")]
                for c in e.get("function_calls", []):
                    out.append(f"- ➡️ call `{c['name']}({json.dumps(c['args'], ensure_ascii=False)})`")
                out.append("")
            elif ev == "tool_result":
                flag = "✅" if e["ok"] else "❌"
                res = json.dumps(e["result"], ensure_ascii=False)
                if len(res) > 600:
                    res = res[:600] + " …"
                out += [f"- {flag} `{e['name']}` ({e['source']}) → `{res}`"]
            elif ev == "final_output":
                out += ["", head, "", "```json",
                        json.dumps(e["meal_plan"], indent=2, ensure_ascii=False), "```", ""]
            else:
                rest = {k: v for k, v in e.items() if k not in {"ts", "elapsed_s", "event"}}
                out += ["", f"{head} `{json.dumps(rest, ensure_ascii=False, default=str)}`", ""]
        md.write_text("\n".join(out) + "\n", encoding="utf-8")
        return md

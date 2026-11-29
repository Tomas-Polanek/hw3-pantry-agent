# Changelog

## 0.1.0 (2026-11-29)
- MCP server se 4 nástroji pro spíž (`list_inventory`, `add_item`, `deduct_item`, `check_quantity`)
- Agent s explicitní smyčkou nad Gemini (function calling), ošetřením chyb, timeoutem, exponenciálním backoffem, automatickým přepnutím záložního modelu (`GEMINI_MODELS`) a limitem kroků
- Lokální nástroje: vyhledávání receptů (mock, 15 receptů s dietními tagy) a zápis nákupního seznamu
- Přímé CLI `agent.pantry_cli` (`list`, `add`, `deduct`, `check`, `reset`) komunikující se serverem přes MCP stdio
- Strukturovaný výstup `MealPlan` (Pydantic) s ověřením proti skutečnému stavu MCP serveru
- Trasování běhů do JSONL a čitelného Markdownu, dva úspěšné běhy v `traces/`
- Balíčkování v `pyproject.toml` a sada unit + MCP stdio integračních testů (`tests/test_pantry_agent.py`)

# Changelog

## 0.2.0 (2026-11-29)
- Webová PWA aplikace **Spíž AI** v Next.js 15 + React 19 + TypeScript (české rozhraní, responzivní Liquid Glass UI pro PC se sidebarem i iPhone se spodní navigací)
- Oficiální TypeScript MCP server a klient (`@modelcontextprotocol/sdk` přes `InMemoryTransport`) se stejnými 4 nástroji (`list_inventory`, `add_item`, `deduct_item`, `check_quantity`)
- Dva režimy agenta: reálný domácí provoz (pouze zápis chybějících položek + tlačítko *Uvařeno* a *Naskladnit koupené*) i simulace celého týdne (HW3 režim)
- Živý záznam kroků agenta a MCP volání přímo v rozhraní aplikace
- Zabezpečení pro nasazení na Vercel: `GEMINI_API_KEY` pouze na serveru, volitelný PIN zámek (`APP_ACCESS_PIN`) s podepsanou `HttpOnly` cookie, sliding-window rate-limiter na IP a Vercel keepalive cron (`/api/keepalive`)

## 0.1.0 (2026-11-29)
- MCP server se 4 nástroji pro spíž (`list_inventory`, `add_item`, `deduct_item`, `check_quantity`)
- Agent s explicitní smyčkou nad Gemini (function calling), ošetřením chyb, timeoutem, exponenciálním backoffem, automatickým přepnutím záložního modelu (`GEMINI_MODELS`) a limitem kroků
- Lokální nástroje: vyhledávání receptů (mock, 15 receptů s dietními tagy) a zápis nákupního seznamu
- Přímé CLI `agent.pantry_cli` (`list`, `add`, `deduct`, `check`, `reset`) komunikující se serverem přes MCP stdio
- Strukturovaný výstup `MealPlan` (Pydantic) s ověřením proti skutečnému stavu MCP serveru
- Trasování běhů do JSONL a čitelného Markdownu, dva úspěšné běhy v `traces/`
- Balíčkování v `pyproject.toml` a sada unit + MCP stdio integračních testů (`tests/test_pantry_agent.py`)

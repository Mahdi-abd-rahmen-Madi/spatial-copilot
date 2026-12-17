# ArcGIS Solutions AI Validator

A TypeScript + React + `@arcgis/core` web application demonstrating interactive GIS workflows, **real multi-backend AI tool-calling** (in-browser WebGPU LLM via `@mlc-ai/web-llm`, local Ollama, or server-side `/api/agent` proxy for Gemini/Groq/OpenAI), strict Zod & type-aware SQL-allowlist guardrails, prompt fine-tuning controls, dry-run approval, undo history, and automated unit + benchmark + Playwright/Axe verification.

## Architecture Overview

```mermaid
flowchart LR
  User["User / Scenario Runner"] --> UI["React Workbench UI"]
  UI --> Agent["AI Solution Agent (src/ai/solutionAgent.ts)"]
  Agent -->|"WebGPU (WebLLM Worker)"| WebGPU["In-Browser Qwen2.5 / Llama3.2"]
  Agent -->|"Server Proxy (/api/agent)"| Proxy["server/agentProxy.ts (Ollama / Gemini / Groq / OpenAI)"]
  Agent -->|"Offline Test / Fallback"| Mock["planMockToolCalls"]
  WebGPU --> Validator["Guardrail Middleware (src/ai/validator.ts)"]
  Proxy -->|"Server-Validated + Client-Validated"| Validator
  Mock --> Validator
  Validator -->|"Blocked (SQLi / Type / OOB / Schema)"| Telemetry["Validation Telemetry & Raw I/O Log"]
  Validator -->|"Dry-Run Mode"| Approval["Pending Tool Approval"]
  Approval -->|"Approve & Execute"| Executors["Synchronized Map Executors"]
  Validator -->|"Immediate Mode"| Executors
  Executors --> MapView["ArcGISMapViewer (@arcgis/core MapView)"]
  Executors --> Snapshot["SolutionConfigSnapshot JSON"]
  MapView --> REST["Public USGS ArcGIS FeatureServer"]
  Executors --> Telemetry
```

## AI Backends & Prompt Fine-Tuning

1. **In-Browser WebGPU Local LLM (`@mlc-ai/web-llm`) — Zero Keys for External Users:**
   - Runs `Qwen2.5-1.5B-Instruct-q4f16_1-MLC` (or `Qwen2.5-3B` / `Llama-3.2-1B`) directly in a dedicated Web Worker (`src/ai/webllmWorker.ts`) via WebGPU with JSON-mode structured output (`parseStructuredLLMResponse`).
   - Falls back cleanly in browsers without WebGPU (or headless CI) so the entire workbench remains usable offline.
2. **Local Ollama & Server-Side `/api/agent` Proxy (`server/agentProxy.ts`, `api/agent.ts`):**
   - Vite dev middleware (`vite.config.ts`) and Vercel serverless function (`api/agent.ts`) read server-only env vars from `.env.local` (`OLLAMA_HOST`, `GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENAI_API_KEY`)—API keys never ship to the browser.
   - Performs **defense-in-depth validation** on the server before returning tool calls to the client (`serverValidated: true`).
3. **Prompt & Model Fine-Tuning Workbench (`src/components/AIAssistantPanel.tsx`):**
   - Click **Tune** to adjust **Temperature**, **Max Tokens**, **Model ID**, and edit the **System Prompt** (`src/ai/promptTemplate.ts`) live, plus inspect raw model JSON outputs directly inside every telemetry card.

## Core GIS & Guardrail Capabilities

- **Cartography (`src/components/ArcGISMapViewer.tsx`):** Esri Light Gray Canvas default (`World_Light_Gray_Base`), basemap switcher (`Light Canvas`, `Dark Canvas`, `OSM Streets`), shape-distinct symbols (`square`, `triangle`, `diamond`), toggleable `FeatureReductionCluster`, `In View / Total` counts, geodesic `Circle` buffers, interactive result-to-popup inspection, and auto-zoom (`zoomToResults`) on state/city filters.
- **Type-Aware Guardrails (`src/ai/validator.ts`):** Enforces Zod v4 strict schemas, runtime `FeatureLayer.fields` schema type checking (`FCODE = 'high'` rejected as `SCHEMA_ERROR`), recursive-descent SQL allowlisting (`SQL_INJECTION`, `DISALLOWED_FIELD`), complexity bounds, and spatial coordinate/radius bounds (`OUT_OF_BOUNDS`).
- **25-Case Offline & Live Eval CLI (`scripts/run-eval.ts`):** Run `npm run eval` (or `npm run eval -- --provider=ollama --model=qwen2.5:7b`) to measure pass rate, false-allow rate, false-block rate, and latency as you tune prompts or models.

## Getting Started

```bash
npm install
npm run dev        # Start Vite dev server (http://localhost:5173) with /api/agent proxy
```

Optional `.env.local` for local Ollama or free-tier cloud proxy:
```bash
OLLAMA_HOST=http://127.0.0.1:11434
OLLAMA_MODEL=qwen2.5:7b
```

### Verification Commands
```bash
npm run lint       # ESLint + typescript-eslint + jsx-a11y
npm run typecheck  # Strict TypeScript build check (tsc -b)
npm test           # Vitest unit, guardrail, proxy, dry-run, and 25-case benchmark tests
npm run eval       # CLI guardrail benchmark report (supports --provider=ollama --model=...)
npm run build      # Production Vite bundle
npm run test:e2e   # Playwright E2E + Axe-Core WCAG 2.1 AA accessibility tests
```

# Spatial Copilot — Guardrailed AI Copilot for ArcGIS

> Natural-language GIS workflows powered by **in-browser WebGPU LLMs** and a **zero-key-leak server proxy**, protected by **recursive-descent SQL allowlisting**, **Zod v4 tool contracts**, and a **25-case adversarial eval suite**.

**Live Demo:** https://mahdi-abd-rahmen-madi.github.io/spatial-copilot/ *(runs in-browser via WebGPU or offline Mock mode—no API key required)*

[![CI](https://github.com/Mahdi-abd-rahmen-Madi/spatial-copilot/actions/workflows/ci.yml/badge.svg)](https://github.com/Mahdi-abd-rahmen-Madi/spatial-copilot/actions/workflows/ci.yml)
[![Deploy to GitHub Pages](https://github.com/Mahdi-abd-rahmen-Madi/spatial-copilot/actions/workflows/deploy-pages.yml/badge.svg)](https://github.com/Mahdi-abd-rahmen-Madi/spatial-copilot/actions/workflows/deploy-pages.yml)
![TypeScript](https://img.shields.io/badge/TypeScript-5.8-blue)
![React](https://img.shields.io/badge/React-19-61dafb)
![ArcGIS](https://img.shields.io/badge/ArcGIS_Maps_SDK-5.2-007ac2)
![WebGPU](https://img.shields.io/badge/WebLLM-WebGPU-purple)
![Tests](https://img.shields.io/badge/Tests-Vitest_%2B_Playwright_%2B_Axe-green)

![Spatial Copilot Workbench](docs/demo.png)

## Why I Built This

Giving an LLM tool-calling access to GIS `FeatureLayer` queries introduces real risks: **SQL injection** in `definitionExpression` filters, **hallucinated field names/types**, and **out-of-bounds spatial queries**.

**Spatial Copilot** demonstrates how to ship an interactive ArcGIS workbench that lets users query live USGS emergency-services layers in plain English—**without trusting the model**:

- **Zero-Key In-Browser Inference:** Runs `Qwen2.5-1.5B` / `Qwen2.5-3B` / `Llama-3.2-1B` locally on the user's GPU via `@mlc-ai/web-llm` in a dedicated Web Worker (`src/ai/webllmWorker.ts`), with automatic offline mock fallback for CI and non-WebGPU browsers.
- **Defense-in-Depth Server Proxy:** Optional `/api/agent` middleware (Vite dev/preview + Vercel serverless `api/agent.ts`) keeps `OLLAMA_HOST`, `GEMINI_API_KEY`, `GROQ_API_KEY`, and `OPENAI_API_KEY` off the client and re-validates tool calls server-side (`serverValidated: true`).
- **Deterministic Guardrails:** Every tool call passes through Zod v4 strict schemas, a custom **recursive-descent SQL `WHERE` allowlist parser**, runtime `FeatureLayer.fields` type checks, and spatial radius/coordinate bounds.
- **Human-in-the-Loop & Undo:** Supports **Dry-Run Approval** (inspect & approve planned tool calls before map mutation) and **Undo History** across map state, filters, and solution config snapshots.
- **Quantified AI Reliability:** Includes a **25-case adversarial eval CLI** (`pnpm run eval`) measuring pass rate, false-allow rate, false-block rate, and latency across models and prompt edits.

---

## Architecture

```mermaid
flowchart LR
  User["User / Scenario Runner"] --> UI["React 19 Workbench UI"]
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

---

## Key Engineering Highlights

| Area | Implementation | File(s) |
|---|---|---|
| **SQL & Schema Guardrails** | Recursive-descent `WHERE` parser, keyword blocklist, complexity caps, runtime `FeatureLayer.fields` type checking | [`src/ai/validator.ts`](src/ai/validator.ts) |
| **Multi-Backend AI + Tuning** | WebGPU Worker, `/api/agent` proxy, live Temperature / Max Tokens / System Prompt editor | [`src/ai/solutionAgent.ts`](src/ai/solutionAgent.ts), [`server/agentProxy.ts`](server/agentProxy.ts) |
| **Cartography & Spatial Queries** | Esri Light/Dark/OSM basemaps, `FeatureReductionCluster`, geodesic `Circle` buffers, safe DOM popup inspection, auto-zoom | [`src/components/ArcGISMapViewer.tsx`](src/components/ArcGISMapViewer.tsx), [`src/utils/popupContent.ts`](src/utils/popupContent.ts) |
| **Adversarial Eval Harness** | 25 valid + injection/OOB test cases runnable against mock or live Ollama/cloud models | [`scripts/run-eval.ts`](scripts/run-eval.ts), [`src/ai/evalDataset.ts`](src/ai/evalDataset.ts) |
| **E2E & Accessibility** | Playwright end-to-end flows + `@axe-core/playwright` WCAG 2.1 AA audits | [`tests/e2e/app.spec.ts`](tests/e2e/app.spec.ts) |

---

## Quick Start

```bash
git clone https://github.com/Mahdi-abd-rahmen-Madi/spatial-copilot.git
cd spatial-copilot
pnpm install
pnpm run dev
```

Open `http://localhost:5173`. No API keys are required—use **Mock** mode offline or **WebGPU** in a supported browser.

<details>
<summary>Optional: Configure Local Ollama or Cloud LLM Proxy (.env.local)</summary>

```env
OLLAMA_HOST=http://127.0.0.1:11434
OLLAMA_MODEL=qwen2.5:7b
# Or: GEMINI_API_KEY=... / GROQ_API_KEY=... / OPENAI_API_KEY=...
```

</details>

---

## Verification & Benchmarks

```bash
pnpm run lint       # ESLint + typescript-eslint + jsx-a11y
pnpm run typecheck  # Strict TypeScript build check (tsc -b)
pnpm test           # Vitest unit, guardrail, proxy, dry-run, and 25-case benchmark tests
pnpm run eval       # CLI guardrail benchmark report (supports --provider=ollama --model=...)
pnpm run build      # Production Vite bundle
pnpm run test:e2e   # Playwright E2E + Axe-Core WCAG 2.1 AA tests
```

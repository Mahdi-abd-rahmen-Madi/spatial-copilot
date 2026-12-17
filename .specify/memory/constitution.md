# ArcGIS Solutions AI Validator Constitution

## Core Principles

### I. Guardrail-First AI Tool Execution (Non-Negotiable)
Every AI tool call (`filterFeatureLayer`, `runSpatialBufferQuery`, `generateSolutionConfig`) MUST pass through `validateRawToolCallInput` and `validateWhereClause` in `src/ai/validator.ts` before modifying ArcGIS map state or exporting configuration snapshots. Zod v4 strict schemas, the recursive-descent SQL allowlist parser, and spatial coordinate/radius bounds (`100 m` – `50,000 m`, valid lat/lon) are mandatory gates; any blocked call must return structured error feedback (`MALFORMED_JSON`, `SCHEMA_ERROR`, `SQL_INJECTION`, `DISALLOWED_FIELD`, `OUT_OF_BOUNDS`, `UNKNOWN_TOOL`) and never execute state-mutating callbacks.

### II. Synchronized GIS & Solution State
Manual configurator controls (`src/components/SolutionConfigurator.tsx`) and AI tool calls (`src/ai/solutionAgent.ts`) must share the exact same state callbacks in `src/App.tsx` and imperative `ArcGISMapHandle` in `src/components/ArcGISMapViewer.tsx`. `FeatureLayer.definitionExpression`, `GraphicsLayer` geodesic buffer overlays, and the exported `SolutionConfigSnapshot` JSON must remain synchronized regardless of whether a change originated from the UI or the AI assistant.

### III. Zero-API-Key & Offline-Ready Baseline
The default Esri Light Gray Canvas basemap (`TileLayer` public MapServer, with Dark Gray Canvas and `OpenStreetMapLayer` switchers), public USGS `Structures_Medical_Emergency_Response_v1` `FeatureLayer` endpoints (`src/config/layers.ts`), and the deterministic offline AI planner (`planMockToolCalls`) must run without paid ArcGIS API keys or external LLM credentials. Optional OpenAI-compatible and Ollama providers must degrade cleanly to mock fallback when configured.

### IV. Graph-First Understanding & Spec-Driven Delivery
When `graphify-out/graph.json` is present, query the knowledge graph (`graphify query`, `graphify explain`, `graphify path`, `graphify affected`) before running broad file searches. Multi-file feature work follows the Spec Kit SDD pipeline (`speckit-specify` → `speckit-plan` → `speckit-tasks` → `speckit-implement` → `speckit-converge`), isolated bugs follow `speckit-bug-assess` → `speckit-bug-fix` → `speckit-bug-test`, and code edits are followed by `graphify update .` to keep the AST graph current.

### V. Verification-Gated Quality & Accessibility
No feature or bug fix is complete until `npm.cmd run lint`, `npm.cmd run typecheck`, `npm.cmd run test`, `npm.cmd run eval`, `npm.cmd run build`, and `npm.cmd run test:e2e` (including `@axe-core/playwright` WCAG 2.1 AA audits) all pass. Interactive controls must preserve landmark structure, ARIA roles/labels, `aria-live` status announcements, and keyboard navigation. Never commit `node_modules/`, `dist/`, `.env.local`, `playwright-report/`, `test-results/`, or `graphify-out/cache/`.

## Cross-Layer Alignment

- **Domain & Config:** `src/types/gis.ts`, `src/config/layers.ts` (layer URLs, `ALLOWED_FIELDS`, `SPATIAL_BOUNDS`, `FILTER_PRESETS`)
- **AI & Guardrails:** `src/ai/validator.ts`, `src/ai/solutionAgent.ts`, `src/ai/scenarios.ts`
- **GIS & Workbench UI:** `src/App.tsx`, `src/components/ArcGISMapViewer.tsx`, `src/components/SolutionConfigurator.tsx`, `src/components/AIAssistantPanel.tsx`, `src/components/ValidationPanel.tsx`
- **Verification Suites:** `tests/unit/validator.test.ts`, `tests/unit/solutionAgent.test.ts` (Vitest) and `tests/e2e/app.spec.ts` (Playwright)

## Governance

This constitution supersedes ad-hoc conventions for `arcgis-solutions-ai-validator`. Amendments require updating this file, aligning `.agents/rules/project-harness.md` if workflow commands or subsystems change, and verifying all automated test suites remain green.

**Version**: 1.0.0 | **Ratified**: 2026-12-15 | **Last Amended**: 2026-12-15

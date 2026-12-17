---
trigger: always_on
---

# Project Harness: ArcGIS Solutions AI Validator

## Key Subsystems (Trigger Spec Kit SDD for Multi-File Changes)
- **AI Guardrails, Agent & Eval:** `src/ai/validator.ts`, `src/ai/solutionAgent.ts`, `src/ai/scenarios.ts`, `src/ai/evalDataset.ts`, `src/ai/evalRunner.ts`
- **GIS Map & Configurator:** `src/components/ArcGISMapViewer.tsx`, `src/components/SolutionConfigurator.tsx`, `src/App.tsx`
- **Inspector & Telemetry UI:** `src/components/AIAssistantPanel.tsx`, `src/components/ValidationPanel.tsx`
- **Layer Catalog & Types:** `src/config/layers.ts`, `src/types/gis.ts`

## Deterministic Guardrails & Automated Testing (Windows PowerShell)
Run before completing `speckit-implement`, `speckit-converge`, or `speckit-bug-test`:
- **Lint & JSX A11y:** `npm.cmd run lint` (`eslint .`)
- **Typecheck:** `npm.cmd run typecheck` (`tsc -b`)
- **Unit & Guardrail Tests:** `npm.cmd run test` (`vitest run`)
- **Offline Guardrail Benchmark:** `npm.cmd run eval` (`tsx scripts/run-eval.ts`)
- **Production Build:** `npm.cmd run build` (`tsc -b && vite build`)
- **E2E & Axe-Core WCAG Tests:** `npm.cmd run test:e2e` (`playwright test`)

## Visual Verification
- Start the Vite dev server via `npm.cmd run dev` (or `./dev.sh` from Git Bash/WSL) on `http://localhost:5173`.
- Verify via Chrome DevTools / Playwright that `[data-testid="arcgis-map-container"]` reaches `data-map-ready="true"`, Esri Light Gray Canvas renders cleanly, zero console/page errors occur, and `@axe-core/playwright` reports zero WCAG 2.1 AA violations on app chrome.

## Repo-Specific Pitfalls
- Windows PowerShell execution policy blocks `npm.ps1` / `npx.ps1`; always invoke `npm.cmd` and `npx.cmd`.
- Zod v4 exposes validation issues on `result.error.issues` (not `.errors`).
- Keep Esri `World_Light_Gray_Base` / `World_Dark_Gray_Base` `TileLayer` and `OpenStreetMapLayer` + `Circle` buffer geometry in `ArcGISMapViewer.tsx` so no ArcGIS API key or extra WASM operator asset configuration is required.
- `vitest.config.ts` targets `tests/unit/**/*.test.ts` (`node` environment); `playwright.config.ts` owns `tests/e2e/`.

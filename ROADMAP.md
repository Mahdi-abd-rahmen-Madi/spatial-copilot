# ROADMAP.md — ArcGIS Solutions AI Validator (`arcSDKexercise`)

> **Target Repository:** `C:/Users/mahdi/Documents/CascadeProjects/arcSDKexercise` (`arcgis-solutions-ai-validator`)  
> **Audited Commit:** `c424b52` (`master`) | **Audit Date:** `2026-12-17`  
> **Constitution Baseline:** `.specify/memory/constitution.md` (`v1.0.0`) & `.agents/rules/project-harness.md`  
> **Graphify Snapshot:** `graphify-out/graph.json` (`524 nodes` / `901 edges` / `32 communities`, `0 import cycles`)

---

## Executive Summary & Coverage Table

An exhaustive static audit of all 23 application, server, API, script, and test files plus root configs, paired with Graphify structural queries and Constitution Principles I–V review, identified **24 prioritized work items** across security, runtime/state bugs, automated test gaps, architectural cohesion, UX/accessibility, and governance alignment.

| Priority | Theme | Security | Bug | Tests | Architecture | UX/A11y | Governance | Total |
|---|---|---|---|---|---|---|---|---|
| **P0** | Critical Security, Guardrail Integrity & Prod Correctness | 3 | 1 | 0 | 0 | 0 | 0 | **4** |
| **P1** | High-Impact Bugs, GIS Sync, CI Portability & Core Tests | 0 | 4 | 3 | 0 | 0 | 0 | **7** |
| **P2** | God-Module Decomposition, Deep Tests & Governance Drift | 0 | 1 | 1 | 3 | 0 | 2 | **7** |
| **P3** | WCAG 2.1 AA Accessibility, UX Parity, Resilience & DX | 0 | 0 | 0 | 1 | 5 | 0 | **6** |
| **Total** | | **3** | **6** | **4** | **4** | **5** | **2** | **24** |

### Constitution Health Snapshot
- **Principle I (Guardrail-First AI Tool Execution — Non-Negotiable):** Core SQL parser and Zod v4 tool contracts are strong, but runtime `layerSchemas` loading (`ArcGISMapViewer.tsx`) and untrusted `body.layerSchemas` (`server/agentProxy.ts`) currently bypass `ALLOWED_FIELDS`, and `/api/agent` has an SSRF vector (`RM-001`, `RM-002`, `RM-003`).
- **Principle II (Synchronized GIS & Solution State):** Shared callbacks exist, but `handleUndo` mutates state inside a StrictMode updater and fails to restore buffer graphics/counts/basemap, while `SolutionConfigurator` `whereInput` desyncs after AI filters (`RM-005`, `RM-021`).
- **Principle III (Zero-API-Key & Offline-Ready Baseline):** Offline basemaps, USGS REST layers, and mock planner work well, but `/api/agent/health` 404s on Vercel (`RM-004`), `VITE_AI_API_KEY` can leak into client bundles (`RM-003`), and WebLLM leaks Worker threads (`RM-006`).
- **Principle IV (Graph-First Understanding & Spec-Driven Delivery):** Graphify AST graph is clean (`0` cycles), but `constitution.md` omits 8 newer files (`RM-017`), `*.tsbuildinfo` files are tracked in Git (`RM-018`), and 3 God modules have cohesion `0.07`–`0.13` (`RM-012`–`RM-014`).
- **Principle V (Verification-Gated Quality & Accessibility):** Hardcoded external screenshot path and `npm.cmd` break CI (`RM-008`), 13/20 prod files lack direct unit tests (`RM-009`–`RM-011`, `RM-015`), and tab keyboard nav, `aria-live` scoping, reflow clipping, and drawer overlap need fixes (`RM-019`, `RM-020`, `RM-022`).

---

## P0 — Critical Security, Guardrail Integrity & Production Correctness

- [ ] **[RM-001] [P0] [Security] Block SSRF in `/api/agent` Ollama proxy and enforce strict request validation, body caps, and fetch timeouts**
  - **Files:** `server/agentProxy.ts` (`L9-L18`, `L73-L120`, `L125-L188`, `handleAgentProxyRequest`, `getServerProxyHealth`), `vite.config.ts` (`L17-L54`, `agentProxyPlugin`), `api/agent.ts` (`L7-L22`, `GET`, `POST`)
  - **Constitution / Graphify Link:** Principle I (Guardrail-First AI Tool Execution) & Principle III; Graphify Community 26 (`agentProxy.ts`, degree 18, cohesion `0.11`) and path `POST() -> handleAgentProxyRequest() -> validateRawToolCallInput()`.
  - **Evidence / Root Cause:** When `body.targetBackend === 'ollama'`, `handleAgentProxyRequest` (L102–L109, L126) trusts client-supplied `body.ollamaEndpoint` verbatim in server-side `fetch()`, enabling SSRF against loopback/LAN/cloud-metadata endpoints. Request fields (`prompt`, `systemPrompt`, `temperature`, `maxTokens`) lack Zod schema validation and bounds, outbound `fetch()` calls lack `AbortSignal.timeout`, `vite.config.ts` L30–L34 buffers request chunks without a byte limit, `vite.config.ts` L41 and `api/agent.ts` L19 return HTTP `500` on malformed client JSON instead of `400`/`413`/`503`, and `getServerProxyHealth` L89 exposes the internal `endpoint` URL unauthenticated.
  - **Recommended Approach:** Use `speckit-bug-assess` → `speckit-bug-fix` → `speckit-bug-test`. Validate `AgentProxyRequestBody` with a strict Zod schema (cap `prompt`/`systemPrompt` lengths, clamp `temperature` `[0, 1]` and `maxTokens` `[64, 2048]`). Remove or restrict `ollamaEndpoint` to an explicit server-configured loopback allowlist (`http://127.0.0.1:*` / `http://localhost:*` only when enabled via env). Add `AbortSignal.timeout(30_000)` to upstream fetches, enforce a 64 KB body limit in `vite.config.ts`, map validation/JSON errors to `400`, payload-too-large to `413`, and unconfigured backend to `503`, and redact `endpoint` (or omit host details) from `getServerProxyHealth`.
  - **Acceptance Criteria:**
    - `POST /api/agent` with non-allowlisted `ollamaEndpoint` (e.g., `http://169.254.169.254`) is rejected with HTTP `400` and zero outbound `fetch()` calls.
    - Malformed JSON or out-of-range `maxTokens`/`temperature` returns HTTP `400`, payloads >64 KB return HTTP `413`, and `getServerProxyHealth` never leaks private upstream hostnames/URLs.
    - `npm.cmd run lint`, `npm.cmd run typecheck`, and `npm.cmd run test` pass with new SSRF/validation unit tests.

- [ ] **[RM-002] [P0] [Security] Enforce `ALLOWED_FIELD_SET` intersection on runtime & server `layerSchemas` and harden `validateWhereClause`**
  - **Files:** `src/components/ArcGISMapViewer.tsx` (`L334-L345`, `mapEsriFieldType`), `src/ai/validator.ts` (`L322-L347`, `L506-L517`, `L730-L731`, `L809-L812`, `validateWhereClause`, `validateRawToolCallInput`, `checkLiteralTypeCompatibility`), `server/agentProxy.ts` (`L213-L216`, `handleAgentProxyRequest`), `src/config/layers.ts` (`L154-L170`, `DEFAULT_FIELD_TYPES`, `ALLOWED_FIELD_SET`)
  - **Constitution / Graphify Link:** Principle I (Non-Negotiable); Graphify God Node `validateWhereClause()` (degree 13) & `validateRawToolCallInput()` (degree 9), and inferred edge `I. Guardrail-First AI Tool Execution -> validateWhereClause()`.
  - **Evidence / Root Cause:** `ArcGISMapViewer.tsx` L337–L341 inserts **every** field from remote USGS `FeatureLayer.fields` into `layerSchemas` without filtering through `ALLOWED_FIELD_SET`, and `validator.ts` L730/L810 replaces `DEFAULT_FIELD_TYPES` with `layerSchemas[layerId]` directly—expanding the SQL allowlist to arbitrary remote columns at runtime. Worse, `server/agentProxy.ts` L215 passes untrusted client `body.layerSchemas` straight into `validateRawToolCallInput`, allowing a client to inject arbitrary allowed fields on the server. Additionally, `validateWhereClause` L507 checks `upperField in fieldSchema` (prototype-chain lookup) rather than `Object.hasOwn`, and `checkLiteralTypeCompatibility` L322–L347 returns `null` for `fieldType === 'date'` without validating literal type.
  - **Recommended Approach:** Use `speckit-bug-assess` → `speckit-bug-fix` → `speckit-bug-test`. Intersect runtime `FeatureLayer.fields` with `ALLOWED_FIELD_SET` in `ArcGISMapViewer.tsx` (updating field types only for allowlisted fields). On the server (`server/agentProxy.ts`), ignore untrusted client `layerSchemas` or intersect them with `DEFAULT_FIELD_TYPES`. In `validator.ts`, normalize keys via `Object.hasOwn` (or a `Map`), enforce strict string/ISO-date validation for `'date'` fields in `checkLiteralTypeCompatibility`, and ensure `validateRawToolCallInput` cannot widen `ALLOWED_FIELD_SET` unless explicitly opted in for unit tests.
  - **Acceptance Criteria:**
    - `ArcGISMapViewer.tsx` only emits fields present in `ALLOWED_FIELD_SET` to `onLayerFieldsLoaded`.
    - Passing `{ hospitals: { PASSWORD_HASH: 'string' } }` in `body.layerSchemas` to `handleAgentProxyRequest` still blocks `PASSWORD_HASH = 'x'` with `DISALLOWED_FIELD`.
    - `validateWhereClause` uses `Object.hasOwn` (rejecting prototype properties) and rejects numeric literals on `date` fields with `SCHEMA_ERROR`.
    - `npm.cmd run test` and `npm.cmd run eval` pass (`25/25`, `0` false allows).

- [ ] **[RM-003] [P0] [Security] Eliminate HTML injection / XSS in ArcGIS popup inspection and stop bundling `VITE_AI_API_KEY`**
  - **Files:** `src/components/ArcGISMapViewer.tsx` (`L498-L512`, `handleInspectFeature`), `src/ai/solutionAgent.ts` (`L50-L77`, `L292-L317`, `getDefaultAIProviderConfig`, `callOpenAICompatible`), `README.md` (`L32-L34`)
  - **Constitution / Graphify Link:** Principle I & Principle III (Zero-API-Key Baseline); Graphify Community 0 (`ArcGISMapViewer.tsx` degree 25, `solutionAgent.ts` degree 50).
  - **Evidence / Root Cause:** (1) `handleInspectFeature` (`ArcGISMapViewer.tsx` L505–L509) interpolates untrusted remote ArcGIS attribute strings (`feature.address`, `feature.city`, `feature.state`) directly into an HTML `content` string with `<br/>` passed to `view.openPopup`, creating a DOM XSS vector if upstream attributes contain HTML tags. (2) `getDefaultAIProviderConfig` (`solutionAgent.ts` L65) reads `VITE_AI_API_KEY` via `import.meta.env`, which Vite statically inlines into the public browser JS bundle—directly contradicting `README.md` L33 ("API keys never ship to the browser").
  - **Recommended Approach:** Use `speckit-bug-assess` → `speckit-bug-fix` → `speckit-bug-test`. Build the popup content in `handleInspectFeature` using safe DOM nodes (`document.createElement` + `textContent`) or a dedicated HTML-escaping helper so no raw HTML from feature attributes is ever parsed. Remove `readImportMetaEnv('VITE_AI_API_KEY')` from `getDefaultAIProviderConfig` (initialize `apiKey: ''` for in-memory session-only BYOK entry in `openai-compatible` mode, with a clear UI notice recommending `/api/agent` server proxy).
  - **Acceptance Criteria:**
    - `handleInspectFeature` renders `<img src=x onerror=...>` in `feature.address` or `feature.name` as inert plain text with zero HTML execution.
    - `src/ai/solutionAgent.ts` contains zero references to `VITE_AI_API_KEY`, and `npm.cmd run build` bundles no client-side API key env variables.
    - `npm.cmd run lint`, `npm.cmd run typecheck`, `npm.cmd run test`, and `npm.cmd run build` pass.

- [ ] **[RM-004] [P0] [Bug] Fix `/api/agent/health` 404 route mismatch on Vercel and mount `/api/agent` middleware in `vite preview`**
  - **Files:** `src/App.tsx` (`L137-L159`, `App`), `api/agent.ts` (`L7-L9`, `GET`), `vite.config.ts` (`L17-L26`, `L63-L65`, `agentProxyPlugin`)
  - **Constitution / Graphify Link:** Principle III (Zero-API-Key & Offline-Ready Baseline); Graphify Community 26 (`agentProxy.ts`, `api/agent.ts`, `vite.config.ts`).
  - **Evidence / Root Cause:** `App.tsx` L140 polls `fetch('/api/agent/health')` on mount to auto-detect configured server backends. While `vite.config.ts` L21 matches both `/` and `/health` in dev mode, Vercel maps `api/agent.ts` strictly to `/api/agent` (not `/api/agent/health`), causing a guaranteed 404 in production deployments so `serverHealth.available` stays `false`. Additionally, `agentProxyPlugin` in `vite.config.ts` implements `configureServer` but omits `configurePreviewServer`, breaking `/api/agent` when testing production builds via `npm.cmd run preview`.
  - **Recommended Approach:** Use `speckit-bug-assess` → `speckit-bug-fix` → `speckit-bug-test`. Change `App.tsx` L140 to probe `GET /api/agent` (which both `api/agent.ts` `GET()` and `vite.config.ts` L21 already handle, keeping `/health` as a backward-compatible alias in Vite). Extract the Connect middleware handler in `vite.config.ts` and register it in both `configureServer` and `configurePreviewServer`.
  - **Acceptance Criteria:**
    - `App.tsx` probes `GET /api/agent` and updates `serverHealth` identically under `vite`, `vite preview`, and Vercel `api/agent.ts`.
    - `GET /api/agent` and `POST /api/agent` both work under `npm.cmd run preview`.
    - `npm.cmd run lint`, `npm.cmd run typecheck`, `npm.cmd run build`, and `npm.cmd run test:e2e` pass.

---

## P1 — High-Impact Bugs, State Sync, CI Portability & Core Tests

- [ ] **[RM-005] [P1] [Bug] Fix impure StrictMode `handleUndo` updater and synchronize GIS buffer/filter/configurator state across manual, AI, and Undo actions**
  - **Files:** `src/App.tsx` (`L179-L207`, `L223-L229`, `pushUndoSnapshot`, `handleUndo`, `handleToggleLayer`), `src/components/ArcGISMapViewer.tsx` (`L472-L490`, `L599-L605`, `L681-L686`, `ArcGISMapViewer`), `src/components/SolutionConfigurator.tsx` (`L47-L60`, `SolutionConfigurator`), `src/types/gis.ts` (`L171-L177`, `WorkbenchSnapshot`)
  - **Constitution / Graphify Link:** Principle II (Synchronized GIS & Solution State); Graphify path `II. Synchronized GIS & Solution State -> ArcGISMapHandle` and Community 0 (`App.tsx` degree 47).
  - **Evidence / Root Cause:** (1) `App.tsx` L190–L207 executes `setLayers`, `setSelectedPoint`, `setBufferResult`, `setSolutionConfig`, and `mapRef.current?.clearSpatialBuffer()` **inside** `setUndoStack`'s state updater function—violating React 19 `<StrictMode>` purity rules. (2) Undoing back to a previous non-null `bufferResult` never re-draws the geodesic circle or matched points on `GraphicsLayer`; undoing a filter updates `fl.definitionExpression` (L487) without refreshing `featureCount`/`viewportCount`; `WorkbenchSnapshot` omits `basemapId`; and `handleToggleLayer` doesn't sync `layersRef.current` immediately. (3) `SolutionConfigurator.tsx` L48–L60 does not sync `whereInput` when `layers` changes from an AI `filterFeatureLayer` call or Undo. (4) `ArcGISMapViewer.tsx` L601 & L685 capture `layers` and `selectedPoint` from stale closures inside `useImperativeHandle` instead of refs.
  - **Recommended Approach:** Use `speckit-bug-assess` → `speckit-bug-fix` → `speckit-bug-test`. Read the latest snapshot from an `undoStackRef` (or separate pure state update from side effects) in `handleUndo`. Include `basemapId` in `WorkbenchSnapshot`. Add a `useEffect` in `ArcGISMapViewer.tsx` that reconciles `bufferResult` to `GraphicsLayer` (drawing the circle + feature highlights when non-null, clearing when null) and triggers `refreshLayerCount` when `fl.definitionExpression` changes via prop sync. Use `layersRef.current` and `selectedPointRef.current` inside `useImperativeHandle`. Sync `whereInput` in `SolutionConfigurator.tsx` whenever the active layer's `definitionExpression` changes externally.
  - **Acceptance Criteria:**
    - `handleUndo` performs zero `setState` or imperative `mapRef` calls inside a React state updater callback.
    - Applying a filter via AI updates `#where-clause-input` in `SolutionConfigurator`; clicking Undo restores layer filters, counts, basemap, and `GraphicsLayer` buffer circle/markers in sync with HUD & JSON export.
    - `npm.cmd run lint`, `npm.cmd run typecheck`, `npm.cmd run test`, and `npm.cmd run test:e2e` pass (including an E2E Undo-after-Clear-Buffer assertion).

- [ ] **[RM-006] [P1] [Bug] Terminate WebLLM Worker threads on unload/error, guard concurrent model switches, and surface WebLLM error/switch states in UI**
  - **Files:** `src/ai/webllmClient.ts` (`L5-L114`, `loadWebLLMEngine`, `unloadWebLLMEngine`), `src/App.tsx` (`L161-L177`, `handleLoadWebLLM`, `handleUnloadWebLLM`), `src/components/AIAssistantPanel.tsx` (`L152-L200`, `AIAssistantPanel`)
  - **Constitution / Graphify Link:** Principle III (Zero-API-Key & Offline-Ready Baseline); Graphify Community 0 (`webllmClient.ts` degree 14, 0 direct test edges).
  - **Evidence / Root Cause:** (1) `loadWebLLMEngine` L62 spawns `new Worker(...)` without storing the worker reference or calling `worker.terminate()` on `unloadWebLLMEngine()` (L103–L114) or on initialization failure (L85–L98), leaking background worker threads and GPU buffers. (2) If a second `loadWebLLMEngine(modelB)` call arrives while `modelA` is still loading (`loadedEngine === null`), the in-flight load is not cancelled and can overwrite `loadedEngine` out of order. (3) `App.tsx` L173 sets `webllmState.modelId` to `aiConfig.model` even when the user is on a non-WebLLM provider. (4) `AIAssistantPanel.tsx` L152–L200 never renders `webllmState.error` when `status === 'error'`, and keeps showing `"Loaded: <oldModel>"` with only an `"Unload"` button after the user picks a different model in the Tune dropdown.
  - **Recommended Approach:** Use `speckit-bug-assess` → `speckit-bug-fix` → `speckit-bug-test`. Store `activeWorker: Worker | null` and a monotonic `loadGeneration` counter in `webllmClient.ts`; terminate `activeWorker` in `unloadWebLLMEngine()`, on error, and before starting a new model load; discard stale completions whose generation no longer matches. In `AIAssistantPanel.tsx`, compare `webllmState.modelId === aiConfig.model` when showing `"Loaded"` vs `"Load Model"` and render an `error-banner` (`role="alert"`) when `webllmState.status === 'error'`.
  - **Acceptance Criteria:**
    - `unloadWebLLMEngine()` and failed `loadWebLLMEngine()` calls deterministically invoke `worker.terminate()`.
    - Switching models in Tune while a different WebLLM model is loaded displays a `"Switch / Load Model"` action rather than leaving `"Loaded"` stuck on the old model, and load errors render visibly with `role="alert"`.
    - `npm.cmd run lint`, `npm.cmd run typecheck`, and `npm.cmd run test` pass with new worker-lifecycle unit tests.

- [ ] **[RM-007] [P1] [Bug] Catch executor failures in `runSolutionAgent`/`App.tsx`, add provider fetch timeouts, fix `ollama` fallback error masking, and surface MapView init errors**
  - **Files:** `src/ai/solutionAgent.ts` (`L248-L415`, `L491-L686`, `callServerProxy`, `callOpenAICompatible`, `callOllamaDirect`, `runSolutionAgent`), `src/App.tsx` (`L350-L416`, `executePrompt`, `handleApproveBatch`), `src/components/ArcGISMapViewer.tsx` (`L414-L432`, `ArcGISMapViewer`)
  - **Constitution / Graphify Link:** Principle I & Principle II; Graphify God Node `runSolutionAgent()` (degree 16) and `App()` (degree 14).
  - **Evidence / Root Cause:** (1) `runSolutionAgent` L667 awaits `executeValidatedToolCalls` outside `try/catch`, and `App.tsx` `executePrompt` (L353–L384) and `handleApproveBatch` (L392–L415) have `try/finally` without `catch`, causing unhandled promise rejections and zero error feedback in `telemetryLog` if an ArcGIS executor throws. (2) `callServerProxy` (L255), `callOpenAICompatible` (L303), and `callOllamaDirect` (L365) have no `AbortSignal.timeout`. (3) In `ollama` mode (`solutionAgent.ts` L522–L526), any `/api/agent` error (including real 4xx/5xx server errors) is silently swallowed to attempt `callOllamaDirect` from the browser, triggering CORS errors that hide the real server message. (4) `ArcGISMapViewer.tsx` L428–L432 calls `setMapReady(true)` inside `view.when().catch(...)`, falsely reporting `"Map Ready"` if WebGL or MapView fails to initialize.
  - **Recommended Approach:** Use `speckit-bug-assess` → `speckit-bug-fix` → `speckit-bug-test`. Wrap `executeValidatedToolCalls` in `runSolutionAgent` and `handleApproveBatch` in `try/catch`, returning/recording `overallStatus: 'error'` telemetry with the failure message. Add `AbortSignal.timeout(30_000)` to client provider fetches. Only fall through from `callServerProxy` to `callOllamaDirect` when running outside a browser (`typeof window === 'undefined'`, e.g., CLI eval) or on relative-URL network unavailability. Add a distinct `'error'` map initialization state in `ArcGISMapViewer.tsx`/`App.tsx` instead of marking failed views ready.
  - **Acceptance Criteria:**
    - A rejecting executor in `runSolutionAgent` or `handleApproveBatch` produces an `overallStatus: 'error'` telemetry entry with zero unhandled promise rejections.
    - Client provider requests abort cleanly on timeout, and browser `ollama` mode preserves server proxy error messages instead of masking them with CORS errors.
    - `npm.cmd run lint`, `npm.cmd run typecheck`, and `npm.cmd run test` pass.

- [ ] **[RM-008] [P1] [Bug] Make Playwright E2E suite portable, deterministic offline, and strict on console/page errors**
  - **Files:** `tests/e2e/app.spec.ts` (`L5-L35`, `L76-L98`, `L144-L160`), `playwright.config.ts` (`L31-L36`)
  - **Constitution / Graphify Link:** Principle V (Verification-Gated Quality & Accessibility) & `.agents/rules/project-harness.md` (`L24`).
  - **Evidence / Root Cause:** (1) `tests/e2e/app.spec.ts` L32–L34 writes a screenshot to a hardcoded machine-specific external path (`C:/Users/mahdi/.gemini/antigravity/brain/80f49f91-c96c-4405-88a3-5c6ecb5b5960/scratch/workbench-after.png`), failing on CI or any other workstation. (2) `playwright.config.ts` L32 hardcodes Windows-only `npm.cmd`, breaking Linux/macOS CI. (3) If a developer has `.env.local` configured (e.g., `OLLAMA_HOST` or `GEMINI_API_KEY`), `App.tsx` L140–L151 auto-upgrades `aiConfig.mode` to `'server-proxy'`, causing E2E tests 3, 5, and 6 to call live LLMs instead of deterministic mock mode. (4) `pageerror` is only asserted in test 1, and `console.error` is never asserted despite `project-harness.md` L24 requiring "zero console/page errors".
  - **Recommended Approach:** Use `speckit-bug-assess` → `speckit-bug-fix` → `speckit-bug-test`. Replace the hardcoded screenshot path with `testInfo.outputPath('workbench-after.png')` (or remove it in favor of Playwright's built-in artifact dir). In `playwright.config.ts`, pick `process.platform === 'win32' ? 'npm.cmd' : 'npm'` and pass `VITE_AI_PROVIDER=mock` (or intercept `/api/agent` with `page.route` returning `{ available: false }` in `test.beforeEach`) so E2E runs stay 100% deterministic even when `.env.local` exists. Attach `pageerror` and `console` (`type === 'error'`) assertions in a shared `test.beforeEach`/`test.afterEach` fixture.
  - **Acceptance Criteria:**
    - Zero hardcoded user-home or external paths remain in `tests/e2e/app.spec.ts`, and `playwright.config.ts` selects the OS-appropriate npm command.
    - All 6 E2E tests remain 100% deterministic even when `.env.local` has live provider keys configured, and fail on any uncaught `pageerror` or `console.error`.
    - `npm.cmd run lint`, `npm.cmd run typecheck`, and `npm.cmd run test:e2e` pass cleanly.

- [ ] **[RM-009] [P1] [Tests] Add dedicated unit test suite for `server/agentProxy.ts` and `api/agent.ts`**
  - **Files:** `server/agentProxy.ts` (`L37-L227`, `getServerProxyHealth`, `handleAgentProxyRequest`), `api/agent.ts` (`L7-L22`, `GET`, `POST`), `tests/unit/solutionAgent.test.ts` (`L241-L285`)
  - **Constitution / Graphify Link:** Principle I & Principle V; Graphify confirms `api/agent.ts` has **0 direct test edges**, and `server/agentProxy.ts` has only 1 happy-path Ollama test in `solutionAgent.test.ts`.
  - **Evidence / Root Cause:** Critical server-side paths are completely untested: backend precedence (`OLLAMA_HOST` > `GEMINI_API_KEY` > `GROQ_API_KEY` > `OPENAI_API_KEY`), OpenAI-compatible `Authorization: Bearer` headers and response parsing, JSON-mode fallback when `tool_calls` is omitted, upstream 4xx/5xx error handling, server-side guardrail blocking (`serverValidationResults[i].ok === false`), malformed request bodies, SSRF endpoint rejection, and `api/agent.ts` `GET`/`POST` HTTP status codes.
  - **Recommended Approach:** Use `speckit-specify` to create `tests/unit/agentProxy.test.ts` with mocked `globalThis.fetch` (restored in `afterEach`), covering all 4 backend providers, defense-in-depth validation failures, SSRF/bounds rejection, and `api/agent.ts` `GET`/`POST` contracts.
  - **Acceptance Criteria:**
    - New `tests/unit/agentProxy.test.ts` covers `getServerProxyHealth`, `handleAgentProxyRequest` (Ollama, Gemini, Groq, OpenAI, unconfigured, HTTP errors, JSON fallback, blocked SQLi), and `api/agent.ts` `GET`/`POST`.
    - `npm.cmd run lint`, `npm.cmd run typecheck`, and `npm.cmd run test` pass with zero flaky network calls.

- [ ] **[RM-010] [P1] [Tests] Add unit tests for `solutionAgent.ts` live provider routing/fallback, `webllmClient.ts` lifecycle, and `promptTemplate.ts`**
  - **Files:** `src/ai/solutionAgent.ts` (`L50-L77`, `L248-L415`, `L491-L686`, `getDefaultAIProviderConfig`, `runSolutionAgent`), `src/ai/webllmClient.ts` (`L9-L146`, `isWebGPUSupported`, `loadWebLLMEngine`, `unloadWebLLMEngine`, `callWebLLM`), `src/ai/promptTemplate.ts` (`L15-L60`, `buildDefaultSystemPrompt`), `tests/unit/solutionAgent.test.ts` (`L95-L286`)
  - **Constitution / Graphify Link:** Principle III & Principle V; Graphify confirms `src/ai/webllmClient.ts` and `src/ai/promptTemplate.ts` have **0 direct test edges**, and `solutionAgent.test.ts` tests `mode: 'mock'` exclusively.
  - **Evidence / Root Cause:** Live provider orchestration (`webllm`, `server-proxy`, `ollama`, `openai-compatible`), `fallbackToMock: true` vs `false` error telemetry, `systemPromptOverride`, `buildDefaultSystemPrompt` (`jsonMode=true` vs `false`), and `webllmClient` unsupported/loading/ready/error/unload transitions have zero automated test coverage.
  - **Recommended Approach:** Use `speckit-specify` to add `tests/unit/webllmClient.test.ts` (mocking `navigator.gpu`, `Worker`, and `@mlc-ai/web-llm`), `tests/unit/promptTemplate.test.ts`, and provider-routing tests in `tests/unit/solutionAgent.test.ts`.
  - **Acceptance Criteria:**
    - Every `AIProviderMode` branch (`webllm`, `server-proxy`, `ollama`, `openai-compatible`, `mock`) and both `fallbackToMock` paths are unit-tested with mocked fetch/engine.
    - `webllmClient.ts` unsupported, progress, load-failure, unload/terminate, and `callWebLLM` unloaded-model error paths are verified.
    - `npm.cmd run lint`, `npm.cmd run typecheck`, and `npm.cmd run test` pass.

- [ ] **[RM-011] [P1] [Tests] Expand `validator.test.ts` across SQL complexity caps, edge operators, prototype safety, and `parseStructuredLLMResponse` branches**
  - **Files:** `src/ai/validator.ts` (`L14-L19`, `L200-L320`, `L354-L640`, `L851-L923`, `SQL_COMPLEXITY_LIMITS`, `validateWhereClause`, `parseStructuredLLMResponse`), `tests/unit/validator.test.ts` (`L9-L200`)
  - **Constitution / Graphify Link:** Principle I (Non-Negotiable) & Principle V; Graphify Community 6 (`validator.ts`, 923 LOC).
  - **Evidence / Root Cause:** Key branches in `validator.ts` have no unit tests in `validator.test.ts`: `maxNestingDepth` (>4 parens), `maxClauses` (>8 predicates), `maxLikeWildcards` (>4 `%` non-consecutive), `NOT LIKE`, `NOT IN`, `IS NULL`, doubled single quotes (`NAME = 'O''Brien'`), trailing garbage tokens after valid comparisons, `FORBIDDEN_SQL_KEYWORDS` (`XP_*`, `WAITFOR`, `SLEEP`), `Object.prototype` field names (`constructor`, `toString`), `date` field comparisons, `generateSolutionConfig` `activeFilters` length >10, and `parseStructuredLLMResponse` branches (bare array, `{function: {name, arguments}}`, JSON embedded in prose, invalid JSON fallback).
  - **Recommended Approach:** Use `speckit-specify` to expand `tests/unit/validator.test.ts` with systematic boundary and adversarial test matrices matching every branch in `SQL_COMPLEXITY_LIMITS`, `validateWhereClause`, `validateRawToolCallInput`, and `parseStructuredLLMResponse`.
  - **Acceptance Criteria:**
    - Every complexity limit in `SQL_COMPLEXITY_LIMITS`, every `ValidationErrorCode`, and all 5 output shapes in `parseStructuredLLMResponse` have explicit passing/failing assertions.
    - `npm.cmd run test` and `npm.cmd run eval` pass with 0 regressions.

---

## P2 — Architecture Decomposition, Deep Coverage & Governance Alignment

- [ ] **[RM-012] [P2] [Architecture] Decompose `src/ai/solutionAgent.ts` (686 LOC, 4 Graphify communities) and deduplicate LLM response parsers with `server/agentProxy.ts`**
  - **Files:** `src/ai/solutionAgent.ts` (`L50-L238`, `L248-L415`, `L428-L686`, `planMockToolCalls`, `callServerProxy`, `callOpenAICompatible`, `callOllamaDirect`, `executeValidatedToolCalls`, `runSolutionAgent`), `server/agentProxy.ts` (`L125-L211`, `handleAgentProxyRequest`)
  - **Constitution / Graphify Link:** Principle IV (Graph-First Understanding); Graphify ranks `solutionAgent.ts` #1 in degree (50), flags `runSolutionAgent()` as a God Node (degree 16, Community 3 cohesion `0.13`), and splits its symbols across Communities 0, 3, 25, and 26.
  - **Evidence / Root Cause:** `solutionAgent.ts` mixes 4 distinct concerns—deterministic NLP mock planning, client HTTP provider adapters, sequential tool execution, and top-level orchestration—while duplicating Ollama and OpenAI-compatible response parsing verbatim with `server/agentProxy.ts` (L145–L211 vs. L323–L415).
  - **Recommended Approach:** Follow full Spec Kit SDD (`speckit-specify` → `speckit-plan` → `speckit-tasks` → `speckit-implement` → `speckit-converge`). Extract `src/ai/mockPlanner.ts`, `src/ai/providerClients.ts` (sharing pure Ollama/OpenAI response normalizers with `server/agentProxy.ts`), and `src/ai/toolExecutor.ts`, re-exporting public APIs from `src/ai/solutionAgent.ts` for backward compatibility, then run `graphify update .`.
  - **Acceptance Criteria:**
    - `src/ai/solutionAgent.ts` shrinks below ~250 LOC focused solely on orchestration, with zero duplicated Ollama/OpenAI response-parsing logic between client and server.
    - All existing imports, `npm.cmd run lint`, `npm.cmd run typecheck`, `npm.cmd run test`, `npm.cmd run eval`, and `npm.cmd run build` pass, and `graphify update .` reflects cleaner community cohesion.

- [ ] **[RM-013] [P2] [Architecture] Split `src/ai/validator.ts` (923 LOC, cohesion `0.11`) into modular SQL parser, tool contract schemas, and LLM output parser**
  - **Files:** `src/ai/validator.ts` (`L11-L163`, `L165-L640`, `L654-L844`, `L851-L923`, `TOOL_DEFINITIONS`, `validateWhereClause`, `validateRawToolCallInput`, `parseStructuredLLMResponse`)
  - **Constitution / Graphify Link:** Principle I & Principle IV; Graphify flags `validator.ts` (degree 36, Community 6 cohesion `0.11`) as a God file whose `parseStructuredLLMResponse()` is pulled into Community 26 (`agentProxy.ts`).
  - **Evidence / Root Cause:** A single 923-line file holds Zod tool schemas + JSON Schema `TOOL_DEFINITIONS`, SQL tokenizer + recursive-descent validator, tool-call validation switch, and markdown-fenced LLM output parsing.
  - **Recommended Approach:** Follow Spec Kit SDD (`speckit-specify` → `speckit-plan` → `speckit-tasks` → `speckit-implement` → `speckit-converge`). Split into `src/ai/toolSchemas.ts`, `src/ai/sqlWhereValidator.ts`, and `src/ai/llmResponseParser.ts`, keeping `src/ai/validator.ts` as the clean validation entrypoint & barrel re-export. Run `graphify update .`.
  - **Acceptance Criteria:**
    - Each extracted module has a single clear responsibility (<350 LOC each) and zero circular imports in Graphify.
    - All existing imports from `src/ai/validator.ts` continue to work, and `npm.cmd run lint`, `npm.cmd run typecheck`, `npm.cmd run test`, and `npm.cmd run eval` pass.

- [ ] **[RM-014] [P2] [Architecture] Decompose `src/App.tsx` (656 LOC) and `src/components/ArcGISMapViewer.tsx` (815 LOC) to reduce Community 0 sprawl (89 nodes, cohesion `0.07`)**
  - **Files:** `src/App.tsx` (`L34-L79`, `L81-L448`, `buildSolutionConfigSnapshot`, `App`), `src/components/ArcGISMapViewer.tsx` (`L74-L148`, `L150-L723`, `ArcGISMapViewer`)
  - **Constitution / Graphify Link:** Principle II & Principle IV; Graphify's top suggested question specifically asks *"Should `App.tsx` be split into smaller, more focused modules? (Cohesion score `0.066`)"* across 89 nodes in Community 0.
  - **Evidence / Root Cause:** `App.tsx` manages 19 `useState` hooks, 6 mirror `useRef`s, undo history, snapshot serialization, WebLLM lifecycle, server health polling, agent execution, and full workbench layout. `ArcGISMapViewer.tsx` combines ArcGIS SDK factory helpers (`createBasemap`, `createClusterReduction`, `mapEsriFieldType`, `withTimeout`), MapView lifecycle, imperative queries, HUD overlay, and results drawer in 815 lines.
  - **Recommended Approach:** Follow Spec Kit SDD (`speckit-specify` → `speckit-plan` → `speckit-tasks` → `speckit-implement` → `speckit-converge`). Extract `src/utils/solutionSnapshot.ts` (`buildSolutionConfigSnapshot`), a custom `src/hooks/useWorkbenchHistory.ts` (undo stack) and `src/hooks/useAgentController.ts` (provider health, WebLLM, agent execution), plus `src/gis/arcgisFactories.ts` and `src/components/SpatialResultsDrawer.tsx` from `ArcGISMapViewer.tsx`. Run `graphify update .`.
  - **Acceptance Criteria:**
    - `App.tsx` and `ArcGISMapViewer.tsx` each drop below ~400 LOC with pure GIS factory/snapshot helpers independently unit-testable without DOM/WebGL.
    - `npm.cmd run lint`, `npm.cmd run typecheck`, `npm.cmd run test`, `npm.cmd run build`, and `npm.cmd run test:e2e` pass, and Graphify Community 0 cohesion improves.

- [ ] **[RM-015] [P2] [Tests] Configure `jsdom` React component tests for `SolutionConfigurator`, `AIAssistantPanel`, `ValidationPanel`, and `buildSolutionConfigSnapshot`**
  - **Files:** `vitest.config.ts` (`L1-L8`), `package.json` (`L36`), `src/App.tsx` (`L34-L79`, `buildSolutionConfigSnapshot`), `src/components/SolutionConfigurator.tsx` (`L36-L328`), `src/components/AIAssistantPanel.tsx` (`L47-L562`), `src/components/ValidationPanel.tsx` (`L18-L226`)
  - **Constitution / Graphify Link:** Principle V (Verification-Gated Quality & Accessibility); Graphify shows **0 direct unit test edges** for `App.tsx` and all 4 UI components despite `jsdom@^26.1.0` already being installed in `package.json` L36.
  - **Evidence / Root Cause:** `vitest.config.ts` only includes `tests/unit/**/*.test.ts` with `environment: 'node'`, leaving all React component behaviors (manual SQL validation banner, radius bounds error, KPI calculation, dry-run Approve/Discard UI, provider mode switching) uncovered by fast unit tests.
  - **Recommended Approach:** Use `speckit-specify`. Update `vitest.config.ts` to include `tests/unit/**/*.test.{ts,tsx}` (using per-file `// @vitest-environment jsdom` docblocks or Vitest `environmentMatchGlobs` so Node unit tests stay fast while `.tsx` component tests use `jsdom`). Add unit tests for `buildSolutionConfigSnapshot`, `SolutionConfigurator`, `AIAssistantPanel`, and `ValidationPanel`.
  - **Acceptance Criteria:**
    - `vitest.config.ts` runs both `.test.ts` (node) and `.test.tsx` (jsdom) suites under `npm.cmd run test`.
    - Component tests verify manual SQL error rendering, buffer bounds error rendering, KPI counts, provider mode defaults, and `buildSolutionConfigSnapshot` output structure.
    - `npm.cmd run lint`, `npm.cmd run typecheck`, and `npm.cmd run test` pass.

- [ ] **[RM-016] [P2] [Bug] Validate CLI flags and multi-provider endpoints in `scripts/run-eval.ts` and add eval CLI tests**
  - **Files:** `scripts/run-eval.ts` (`L4-L49`, `parseCliFlag`, `main`), `src/ai/evalDataset.ts` (`L9-L10`, `EVAL_DATASET`), `src/ai/evalRunner.ts` (`L65-L120`, `runBenchmarkSuite`)
  - **Constitution / Graphify Link:** Principle V; Graphify confirms `scripts/run-eval.ts` has **0 direct test edges**.
  - **Evidence / Root Cause:** `scripts/run-eval.ts` L10 casts `--provider=` blindly `as AIProviderMode`; any misspelled flag (e.g., `--provider=olama`) silently falls into `runSolutionAgent`'s `else` mock branch and prints a misleading `100%` pass report. L21 checks `OPENAI_API_KEY || GEMINI_API_KEY` without supporting `GROQ_API_KEY` or selecting the matching default endpoint, L49 uses `void main()` (unhandled rejection on error), and `evalDataset.ts` L10 says `// Valid (8 cases)` when there are 9 valid cases.
  - **Recommended Approach:** Use `speckit-bug-assess` → `speckit-bug-fix` → `speckit-bug-test`. Validate `--provider=` against an explicit allowlist (exiting non-zero with usage help on invalid flags), map provider-specific default endpoints/env vars cleanly (`ollama`, `openai-compatible`, `server-proxy`, `mock`), attach `.catch()` error handling in `main()`, fix the comment in `evalDataset.ts` L10, and export a testable `parseEvalCliConfig(argv, env)` helper covered by unit tests.
  - **Acceptance Criteria:**
    - Passing `--provider=invalid` exits with code `1` and prints valid provider options instead of silently running mock mode.
    - `npm.cmd run eval` passes (`25/25`), and new unit tests verify CLI flag parsing and provider config resolution.

- [ ] **[RM-017] [P2] [Governance] Amend `.specify/memory/constitution.md` (`v1.1.0`) and `.agents/rules/project-harness.md` to eliminate cross-layer drift**
  - **Files:** `.specify/memory/constitution.md` (`L11-L31`), `.agents/rules/project-harness.md` (`L7-L12`), `README.md` (`L27-L43`)
  - **Constitution / Graphify Link:** Principle IV & Governance (`constitution.md` L27–L31).
  - **Evidence / Root Cause:** `constitution.md` v1.0.0 omits 8 live subsystems documented in `README.md` and indexed in `graphify-out/graph.json`: `server/agentProxy.ts`, `api/agent.ts`, `src/ai/webllmClient.ts`, `src/ai/webllmWorker.ts`, `src/ai/promptTemplate.ts`, `src/ai/evalDataset.ts`, `src/ai/evalRunner.ts`, and `scripts/run-eval.ts`. `.agents/rules/project-harness.md` L7–L12 also omits `server/agentProxy.ts`, `api/agent.ts`, `src/ai/webllmClient.ts`, and `src/ai/promptTemplate.ts`.
  - **Recommended Approach:** Use `speckit-constitution` to amend `constitution.md` to `v1.1.0`: update Principle I (server-side defense-in-depth + SSRF/allowlist invariants), Principle III (in-browser WebGPU WebLLM + server-only `/api/agent` proxy for Ollama/Gemini/Groq/OpenAI with zero browser-bundled keys), and Cross-Layer Alignment, and synchronize `.agents/rules/project-harness.md`. Run `graphify update .`.
  - **Acceptance Criteria:**
    - Every top-level subsystem under `src/`, `server/`, `api/`, `scripts/`, and `tests/` is accurately reflected in both `.specify/memory/constitution.md` (`v1.1.0`) and `.agents/rules/project-harness.md`.
    - `graphify update .` links the amended constitution cleanly with zero broken references, and all verification commands stay green.

- [ ] **[RM-018] [P2] [Governance] Untrack TypeScript build cache files (`*.tsbuildinfo`) from Git and add them to `.gitignore`**
  - **Files:** `.gitignore` (`L1-L6`), `tsconfig.app.tsbuildinfo` (`L1`), `tsconfig.node.tsbuildinfo` (`L1`), `.specify/memory/constitution.md` (`L18`)
  - **Constitution / Graphify Link:** Principle IV & Principle V (`constitution.md` L18); Graphify `GRAPH_REPORT.md` L6 lists `.tsbuildinfo 2` among its 7 unclassified files.
  - **Evidence / Root Cause:** `tsconfig.app.tsbuildinfo` and `tsconfig.node.tsbuildinfo` are tracked in Git (`c424b52`) and absent from `.gitignore`, so every `npm.cmd run typecheck` (`tsc -b`) dirties the working tree and adds unclassified noise to Graphify scans.
  - **Recommended Approach:** Use `speckit-bug-fix`. Add `*.tsbuildinfo` to `.gitignore`, run `git rm --cached tsconfig.app.tsbuildinfo tsconfig.node.tsbuildinfo`, mention `*.tsbuildinfo` in `constitution.md` Principle V's never-commit list, and run `graphify update .`.
  - **Acceptance Criteria:**
    - `git ls-files *.tsbuildinfo` returns empty, and running `npm.cmd run typecheck` leaves `git status --short` clean.
    - `graphify update .` no longer reports `.tsbuildinfo` under unclassified files.

---

## P3 — UX, WCAG 2.1 AA Accessibility, Resilience & DX Polish

- [ ] **[RM-019] [P3] [UX/A11y] Complete WAI-ARIA Tabs keyboard navigation, scoped `aria-live` status announcements, and drawer/badge accessibility semantics**
  - **Files:** `src/App.tsx` (`L581-L651`, `App`), `src/components/AIAssistantPanel.tsx` (`L376-L532`, `AIAssistantPanel`), `src/components/ArcGISMapViewer.tsx` (`L772-L812`, `ArcGISMapViewer`), `src/components/ValidationPanel.tsx` (`L145-L168`, `ValidationPanel`)
  - **Constitution / Graphify Link:** Principle V (Verification-Gated Quality & Accessibility: landmark structure, ARIA roles/labels, `aria-live`, keyboard navigation).
  - **Evidence / Root Cause:** (1) `App.tsx` L581–L607 `role="tablist"` lacks roving `tabIndex` (`0` on active tab, `-1` on inactive) and `ArrowLeft`/`ArrowRight`/`Home`/`End` keyboard handlers required by WAI-ARIA APG Tabs. (2) `AIAssistantPanel.tsx` L376 sets `aria-live="polite"` on the entire `.assistant-feed` container holding full raw JSON `<pre>` blocks, causing verbose screen-reader chatter on every card update. (3) `ArcGISMapViewer.tsx` L779–L785 drawer Collapse/Expand button omits `aria-expanded={drawerOpen}` and `aria-controls`. (4) `ValidationPanel.tsx` L153 outputs raw `✓`/`✗` characters without accessible status text or an `aria-live="polite"` completion announcer.
  - **Recommended Approach:** Use `speckit-specify`. Add roving `tabIndex` + arrow-key focus management to the Inspector tablist in `App.tsx`. Move `aria-live="polite"` in `AIAssistantPanel.tsx` and `ValidationPanel.tsx` to dedicated concise visually-hidden (`sr-only`) status announcers summarizing the latest outcome. Add `aria-expanded` and `aria-controls` to the results drawer toggle, and mark `✓`/`✗` `aria-hidden="true"` paired with explicit accessible text (`matched` / `mismatch`).
  - **Acceptance Criteria:**
    - Pressing `ArrowRight`/`ArrowLeft` on the active Inspector tab switches tabs and moves focus; `Tab` moves directly into the active `tabpanel`.
    - `aria-live` announces concise human summaries rather than raw JSON payloads, and the spatial drawer button exposes `aria-expanded`.
    - `npm.cmd run lint` (including `jsx-a11y`) and `npm.cmd run test:e2e` pass with zero Axe violations.

- [ ] **[RM-020] [P3] [UX/A11y] Fix viewport reflow clipping, map scale-bar/drawer overlap, and silent 24-feature truncation**
  - **Files:** `src/styles/app.css` (`L52-L58`, `L519-L550`, `L774-L796`), `src/components/ArcGISMapViewer.tsx` (`L763-L812`, `ArcGISMapViewer`)
  - **Constitution / Graphify Link:** Principle V (WCAG 2.1 AA Reflow & Usability).
  - **Evidence / Root Cause:** (1) `.app-shell` (`app.css` L52–L58) combines `height: 100vh; min-height: 680px; overflow: hidden;`, clipping the composer and bottom controls on screens shorter than 680px or at 200% zoom. (2) `.map-results-drawer` (`bottom: 14px; left: 14px; z-index: 11`) sits directly over `.map-scale-bar` (`bottom: 22px; left: 12px; z-index: 9`), obscuring scale and cursor coordinates whenever buffer results are open. (3) `ArcGISMapViewer.tsx` L794 renders `bufferResult.features.slice(0, 24)` with no indicator or `"Show all"` button when `bufferResult.count > 24`.
  - **Recommended Approach:** Use `speckit-specify`. Replace `min-height: 680px; overflow: hidden;` on `.app-shell` with `height: 100dvh; min-height: 0;` (falling back to scrollable layout on short viewports `@media (max-height: 640px)`). Move `.map-scale-bar` to top-right or lift it above the results drawer when `bufferResult` is present. In `ArcGISMapViewer.tsx`, show `"Showing 24 of N"` with an expandable `"Show all"` toggle (or pagination) when `features.length > 24`.
  - **Acceptance Criteria:**
    - At `1280x600` and 200% zoom, all header, configurator, map, and assistant composer controls remain reachable without clipping.
    - When a spatial buffer drawer is open, `.map-scale-bar` remains visible and non-overlapping, and result counts >24 clearly indicate truncation with a working `"Show all"` control.
    - `npm.cmd run lint`, `npm.cmd run build`, and `npm.cmd run test:e2e` pass.

- [ ] **[RM-021] [P3] [UX/A11y] Add manual buffer target-layer selector, consistent `solutionName` validation, and safe clipboard handling in `SolutionConfigurator`**
  - **Files:** `src/components/SolutionConfigurator.tsx` (`L47-L112`, `L243-L324`, `SolutionConfigurator`, `handleBufferSubmit`, `handleCopyJson`), `src/ai/validator.ts` (`L38-L57`, `GenerateSolutionConfigArgsSchema`)
  - **Constitution / Graphify Link:** Principle I & Principle II (manual/AI parity).
  - **Evidence / Root Cause:** (1) `handleBufferSubmit` (L91) hardcodes `'all'` as target layer, denying manual operators the per-layer buffer option supported by `runSpatialBufferQuery`. (2) Clearing `#buffer-radius-input` turns `''` into `0` (`Number(e.target.value)` on L266). (3) Manual `Export` (L301) bypasses `GenerateSolutionConfigArgsSchema`'s `solutionName` regex/length constraints. (4) `handleCopyJson` (L96–L101) has no `try/catch` for denied clipboard permissions and does not clear its `setTimeout` on unmount.
  - **Recommended Approach:** Use `speckit-specify`. Add a `Target Layer` `<select>` (`All visible layers`, `Hospitals`, `Fire & EMS`, `Ambulance`) to the Spatial Buffer form, store the radius input as a controlled string parsed on submit, validate `solutionName` against `GenerateSolutionConfigArgsSchema.shape.solutionName` before exporting (showing inline `role="alert"` feedback on error), and wrap `navigator.clipboard.writeText` in `try/catch` with unmount timer cleanup.
  - **Acceptance Criteria:**
    - Manual buffer queries can target `'all'` or any single `LayerId`, matching `runSpatialBufferQuery` tool capabilities.
    - Invalid manual `solutionName` input (e.g., `<script>`) displays an accessible `role="alert"` error instead of exporting unvalidated names, and denied clipboard writes show a graceful fallback error instead of rejecting.
    - `npm.cmd run lint`, `npm.cmd run typecheck`, and `npm.cmd run test` pass.

- [ ] **[RM-022] [P3] [UX/A11y] Expand Playwright + `@axe-core/playwright` coverage across all tabs, drawers, themes, keyboard flows, and mobile breakpoints**
  - **Files:** `tests/e2e/app.spec.ts` (`L23-L35`, `L100-L160`), `src/App.tsx` (`L468-L531`, `L579-L652`)
  - **Constitution / Graphify Link:** Principle V (`constitution.md` L18 requires WCAG 2.1 AA audits across interactive controls and keyboard navigation).
  - **Evidence / Root Cause:** `tests/e2e/app.spec.ts` L24–L29 runs Axe-Core only on the initial landing view. The Validation Dashboard tab, AI Tune drawer (range slider, number input, textarea), Pending Approval card, Spatial Results drawer, Dark Canvas theme, and `<=1120px` responsive stack are never scanned by Axe-Core. Additionally, the keyboard test (L124–L134) clicks tabs via mouse `.click()` rather than exercising keyboard `ArrowRight`/`Tab`/`Enter`.
  - **Recommended Approach:** Use `speckit-specify` to extract a reusable `expectNoAxeViolations(page)` helper in `tests/e2e/app.spec.ts` and invoke it after opening the AI Tune panel, Validation Dashboard, Dry-Run Pending Approval panel, Spatial Results drawer, and a `768x900` responsive viewport, plus assert real keyboard tab navigation (`ArrowRight`, `ArrowLeft`, `Tab`).
  - **Acceptance Criteria:**
    - `@axe-core/playwright` reports `0` WCAG 2.1 AA violations across all 5 interactive UI states and mobile viewport.
    - Keyboard navigation E2E test verifies tab switching and form submission via keyboard events only.
    - `npm.cmd run test:e2e` passes cleanly.

- [ ] **[RM-023] [P3] [Architecture] Add a React `ErrorBoundary` around the workbench/map and move panel inline styles to `src/styles/app.css`**
  - **Files:** `src/main.tsx` (`L1-L10`), `src/App.tsx` (`L610-L650`, `App`), `src/components/AIAssistantPanel.tsx` (`L108-L221`, `L389-L528`), `src/components/ValidationPanel.tsx` (`L132-L215`), `src/styles/app.css` (`L689-L743`)
  - **Constitution / Graphify Link:** Principle V (Resilience & Maintainability).
  - **Evidence / Root Cause:** Neither `src/main.tsx` nor `src/App.tsx` wraps the app or `<ArcGISMapViewer />` in an `ErrorBoundary`, so any render-time exception (e.g., WebGL context loss or unexpected data shape) crashes the entire workbench to a white screen. Meanwhile, `AIAssistantPanel.tsx` and `ValidationPanel.tsx` repeat 25+ inline `style={{ ... }}` objects for `<pre>` argument blocks, headers, and status text.
  - **Recommended Approach:** Use `speckit-specify`. Create `src/components/ErrorBoundary.tsx` with a reload/reset recovery button and wrap `<App />` (in `src/main.tsx`) and `<ArcGISMapViewer />` (in `src/App.tsx`). Consolidate repeated inline styles in `AIAssistantPanel.tsx`, `ValidationPanel.tsx`, and `App.tsx` into semantic CSS classes in `src/styles/app.css`.
  - **Acceptance Criteria:**
    - A simulated child render throw inside `<ArcGISMapViewer />` renders an accessible fallback alert without taking down the Configurator or AI Inspector panels (verified via a `jsdom` unit test).
    - Inline `style={{ ... }}` boilerplate in `AIAssistantPanel.tsx` and `ValidationPanel.tsx` is replaced by semantic CSS classes with zero visual regression.
    - `npm.cmd run lint`, `npm.cmd run typecheck`, `npm.cmd run test`, and `npm.cmd run build` pass.

- [ ] **[RM-024] [P3] [UX/A11y] Align mode-aware system prompt presets, override warnings, and runtime schema hints across live AI providers**
  - **Files:** `src/components/AIAssistantPanel.tsx` (`L76-L106`, `L320-L341`, `AIAssistantPanel`), `src/ai/solutionAgent.ts` (`L504-L514`, `runSolutionAgent`), `src/ai/promptTemplate.ts` (`L15-L60`, `buildDefaultSystemPrompt`)
  - **Constitution / Graphify Link:** Principle I & Principle III; Graphify Community 0 (`promptTemplate.ts`, `AIAssistantPanel.tsx`, `solutionAgent.ts`).
  - **Evidence / Root Cause:** (1) Switching `aiConfig.mode` in `AIAssistantPanel.tsx` L76–L100 silently preserves a user's `systemPromptOverride` created for a different mode (e.g., WebLLM JSON-mode instructions carried into native tool-calling OpenAI/Ollama mode), without indicating that an override is active. (2) `buildDefaultSystemPrompt` L24 always interpolates static `DEFAULT_FIELD_TYPES` instead of optional runtime-intersected `layerSchemas`, and `solutionAgent.ts` L504 omits JSON-schema fallback instructions for `ollama`/`server-proxy` even though `server/agentProxy.ts` L160/L207 relies on `parseStructuredLLMResponse` when local models lack native tool-calling.
  - **Recommended Approach:** Use `speckit-specify`. Display a `"Custom override active"` badge in the Tune panel when `systemPromptOverride` is set and offer/prompt reset on provider mode change. Accept optional intersected `fieldTypes` in `PromptContext` (`promptTemplate.ts`), and clarify JSON-fallback output expectations in non-tool-calling Ollama runs.
  - **Acceptance Criteria:**
    - `AIAssistantPanel` visually indicates active `systemPromptOverride` state and avoids silently carrying incompatible WebLLM JSON-mode overrides across provider switches without user awareness.
    - `buildDefaultSystemPrompt` accepts runtime-verified field types and is covered by unit tests in `tests/unit/promptTemplate.test.ts`.
    - `npm.cmd run lint`, `npm.cmd run typecheck`, `npm.cmd run test`, and `npm.cmd run eval` pass.

---

## Baseline Verification Commands (Run Inside `arcSDKexercise` in Windows PowerShell)

Per `.specify/memory/constitution.md` Principle V and `.agents/rules/project-harness.md`, run the full verification gate inside `C:\Users\mahdi\Documents\CascadeProjects\arcSDKexercise` before starting and after completing any roadmap item:

```powershell
Set-Location C:\Users\mahdi\Documents\CascadeProjects\arcSDKexercise
npm.cmd run lint
npm.cmd run typecheck
npm.cmd run test
npm.cmd run eval
npm.cmd run build
npm.cmd run test:e2e
```

After completing code edits on any item, refresh the Graphify knowledge graph (Principle IV):

```powershell
graphify update .
```

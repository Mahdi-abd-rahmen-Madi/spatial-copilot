# Graph Report - arcSDKexercise  (2026-12-17)

## Corpus Check
- 69 files · ~47,358 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 7 file(s) not represented in the graph (top: (none) 4, .tsbuildinfo 2, .example 1)

## Summary
- 581 nodes · 1102 edges · 33 communities (29 shown, 4 thin omitted)
- Extraction: 91% EXTRACTED · 9% INFERRED · 0% AMBIGUOUS · INFERRED: 104 edges (avg confidence: 0.93)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `c424b52d`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- App.tsx
- devDependencies
- steps
- solutionAgent.ts
- common.ps1
- Tasks: [FEATURE NAME]
- validator.ts
- markdown_sections.py
- compilerOptions
- extension
- compilerOptions
- Feature Specification: [FEATURE NAME]
- scripts
- Assess Bug
- Core Principles
- Fix Bug
- Test Bug Fix
- Bug Triage Workflow Extension
- Implementation Plan: [FEATURE]
- Project Harness: ArcGIS Solutions AI Validator
- extensions.yml
- [CHECKLIST TYPE] Checklist: [FEATURE NAME]
- tsconfig.json
- dev.sh
- solutionAgent.ts
- agentProxy.ts
- eslint.config.js
- package.json
- react
- @playwright/test
- ArcGIS Solutions AI Validator
- vitest

## God Nodes (most connected - your core abstractions)
1. `P1 — High-Impact Bugs, State Sync, CI Portability & Core Tests` - 26 edges
2. `P2 — Architecture Decomposition, Deep Coverage & Governance Alignment` - 23 edges
3. `runSolutionAgent()` - 19 edges
4. `App()` - 18 edges
5. `compilerOptions` - 18 edges
6. `handleAgentProxyRequest()` - 17 edges
7. `validateWhereClause()` - 16 edges
8. `P0 — Critical Security, Guardrail Integrity & Production Correctness` - 15 edges
9. `compilerOptions` - 15 edges
10. `parseStructuredLLMResponse()` - 14 edges

## Surprising Connections (you probably didn't know these)
- `III. Zero-API-Key & Offline-Ready Baseline` --references--> `planMockToolCalls()`  [INFERRED]
  .specify/memory/constitution.md → src/ai/solutionAgent.ts
- `AI Backends & Prompt Fine-Tuning` --references--> `parseStructuredLLMResponse()`  [INFERRED]
  README.md → src/ai/validator.ts
- `P1 — High-Impact Bugs, State Sync, CI Portability & Core Tests` --references--> `POST()`  [INFERRED]
  ROADMAP.md → api/agent.ts
- `P0 — Critical Security, Guardrail Integrity & Production Correctness` --references--> `AgentProxyRequestBody`  [INFERRED]
  ROADMAP.md → server/agentProxy.ts
- `P1 — High-Impact Bugs, State Sync, CI Portability & Core Tests` --references--> `getServerProxyHealth()`  [INFERRED]
  ROADMAP.md → server/agentProxy.ts

## Import Cycles
- None detected.

## Communities (33 total, 4 thin omitted)

### Community 0 - "App.tsx"
Cohesion: 0.09
Nodes (54): react, AgentProxyRequestBody, II. Synchronized GIS & Solution State, PromptContext, VALIDATION_SCENARIOS, AgentContext, AgentRunOptions, AIAssistantPanelProps (+46 more)

### Community 1 - "devDependencies"
Cohesion: 0.15
Nodes (13): devDependencies, eslint@^9.39.0, tsx@^4.23.16, @types/node@^26.6.12, @types/react@^19.1.2, typescript@^5.8.3, vite@^6.3.5, eslint (+5 more)

### Community 2 - "steps"
Cohesion: 0.05
Nodes (37): args, inputs, integration, spec, speckit_review_plan_verdict, speckit_review_spec_verdict, default, prompt (+29 more)

### Community 3 - "solutionAgent.ts"
Cohesion: 0.10
Nodes (20): main(), parseCliFlag(), ArcGIS Solutions AI Validator Constitution, Core Principles, Cross-Layer Alignment, Governance, I. Guardrail-First AI Tool Execution (Non-Negotiable), III. Zero-API-Key & Offline-Ready Baseline (+12 more)

### Community 4 - "common.ps1"
Cohesion: 0.16
Nodes (20): ConvertTo-AsciiJson(), Find-SpecifyRoot(), Format-SpecKitCommand(), Get-CurrentBranch(), Get-FeaturePathsEnv(), Get-InvokeSeparator(), Get-NormalizedPriority(), Get-Python3Command() (+12 more)

### Community 5 - "Tasks: [FEATURE NAME]"
Cohesion: 0.07
Nodes (26): Dependencies & Execution Order, Format: `[ID] [P?] [Story] Description`, Implementation for User Story 1, Implementation for User Story 2, Implementation for User Story 3, Implementation Strategy, Incremental Delivery, MVP First (User Story 1 Only) (+18 more)

### Community 6 - "validator.ts"
Cohesion: 0.10
Nodes (32): checkLiteralTypeCompatibility(), FilterFeatureLayerArgsSchema, FORBIDDEN_SQL_KEYWORDS, GenerateSolutionConfigArgsSchema, intersectLayerFieldSchema(), isValidIsoDateLiteral(), mapZodIssues(), RunSpatialBufferQueryArgsSchema (+24 more)

### Community 7 - "markdown_sections.py"
Cohesion: 0.13
Nodes (8): _anchor(), _link_labels(), _main(), replace_section(), SectionCandidate, SectionDiagnostic, SectionReplacementError, validate_section_selector()

### Community 8 - "compilerOptions"
Cohesion: 0.10
Nodes (19): compilerOptions, allowImportingTsExtensions, isolatedModules, jsx, lib, module, moduleDetection, moduleResolution (+11 more)

### Community 9 - "extension"
Cohesion: 0.11
Nodes (17): description, file, name, extension, author, description, id, license (+9 more)

### Community 10 - "compilerOptions"
Cohesion: 0.12
Nodes (16): compilerOptions, allowImportingTsExtensions, isolatedModules, lib, module, moduleDetection, moduleResolution, noEmit (+8 more)

### Community 11 - "Feature Specification: [FEATURE NAME]"
Cohesion: 0.15
Nodes (12): Assumptions, Edge Cases, Feature Specification: [FEATURE NAME], Functional Requirements, Key Entities *(include if feature involves data)*, Measurable Outcomes, Requirements *(mandatory)*, Success Criteria *(mandatory)* (+4 more)

### Community 12 - "scripts"
Cohesion: 0.20
Nodes (10): scripts, build, dev, eval, lint, preview, test, test:e2e (+2 more)

### Community 13 - "Assess Bug"
Cohesion: 0.17
Nodes (11): Assess Bug, Completion Report, Execution, Guardrails, Mandatory Post-Execution Hooks, Pre-Execution Checks, Prerequisites, Safety When Fetching URLs (+3 more)

### Community 14 - "Core Principles"
Cohesion: 0.18
Nodes (10): Core Principles, Governance, [PRINCIPLE_1_NAME], [PRINCIPLE_2_NAME], [PRINCIPLE_3_NAME], [PRINCIPLE_4_NAME], [PRINCIPLE_5_NAME], [PROJECT_NAME] Constitution (+2 more)

### Community 15 - "Fix Bug"
Cohesion: 0.20
Nodes (9): Completion Report, Execution, Fix Bug, Guardrails, Mandatory Post-Execution Hooks, Pre-Execution Checks, Prerequisites, Slug Resolution (+1 more)

### Community 16 - "Test Bug Fix"
Cohesion: 0.20
Nodes (9): Completion Report, Execution, Guardrails, Mandatory Post-Execution Hooks, Pre-Execution Checks, Prerequisites, Slug Resolution, Test Bug Fix (+1 more)

### Community 17 - "Bug Triage Workflow Extension"
Cohesion: 0.20
Nodes (9): Bug Triage Workflow Extension, Commands, Disabling, Guardrails, Hooks, Installation, Overview, Slug Conventions (+1 more)

### Community 18 - "Implementation Plan: [FEATURE]"
Cohesion: 0.22
Nodes (8): Complexity Tracking, Constitution Check, Documentation (this feature), Implementation Plan: [FEATURE], Project Structure, Source Code (repository root), Summary, Technical Context

### Community 19 - "Project Harness: ArcGIS Solutions AI Validator"
Cohesion: 0.33
Nodes (5): Deterministic Guardrails & Automated Testing (Windows PowerShell), Key Subsystems (Trigger Spec Kit SDD for Multi-File Changes), Project Harness: ArcGIS Solutions AI Validator, Repo-Specific Pitfalls, Visual Verification

### Community 20 - "extensions.yml"
Cohesion: 0.40
Nodes (4): hooks, installed, settings, auto_execute_hooks

### Community 21 - "[CHECKLIST TYPE] Checklist: [FEATURE NAME]"
Cohesion: 0.40
Nodes (4): [Category 1], [Category 2], [CHECKLIST TYPE] Checklist: [FEATURE NAME], Notes

### Community 25 - "solutionAgent.ts"
Cohesion: 0.08
Nodes (49): @mlc-ai/web-llm, Baseline Verification Commands (Run Inside `arcSDKexercise` in Windows PowerShell), Constitution Health Snapshot, Executive Summary & Coverage Table, P1 — High-Impact Bugs, State Sync, CI Portability & Core Tests, P2 — Architecture Decomposition, Deep Coverage & Governance Alignment, P3 — UX, WCAG 2.1 AA Accessibility, Resilience & DX Polish, ROADMAP.md — ArcGIS Solutions AI Validator (`arcSDKexercise`) (+41 more)

### Community 26 - "agentProxy.ts"
Cohesion: 0.09
Nodes (36): GET(), GET(), POST(), P0 — Critical Security, Guardrail Integrity & Production Correctness, AgentProxyError, AgentProxyErrorCode, AgentProxyRequestBodySchema, AgentProxyRequestOptions (+28 more)

### Community 27 - "eslint.config.js"
Cohesion: 0.18
Nodes (10): @eslint/js@^9.39.0, eslint-plugin-jsx-a11y@^6.10.2, eslint-plugin-react-hooks@^7.1.1, globals@^17.15.0, typescript-eslint@^8.76.0, @eslint/js, eslint-plugin-jsx-a11y, eslint-plugin-react-hooks (+2 more)

### Community 28 - "package.json"
Cohesion: 0.18
Nodes (10): jsdom@^26.1.0, @types/react-dom@^19.1.2, @vitejs/plugin-react@^5.0.0, name, private, type, version, jsdom (+2 more)

### Community 29 - "react"
Cohesion: 0.22
Nodes (9): dependencies, @arcgis/core@^5.2.13, @mlc-ai/web-llm@^0.2.89, react@^19.1.0, react-dom@^19.1.0, zod@^4.3.6, @arcgis/core, react-dom (+1 more)

### Community 30 - "@playwright/test"
Cohesion: 0.33
Nodes (4): @axe-core/playwright@^4.14.1, @playwright/test@^1.59.0, @axe-core/playwright, @playwright/test

### Community 31 - "ArcGIS Solutions AI Validator"
Cohesion: 0.29
Nodes (6): AI Backends & Prompt Fine-Tuning, ArcGIS Solutions AI Validator, Architecture Overview, Core GIS & Guardrail Capabilities, Getting Started, Verification Commands

## Knowledge Gaps
- **4 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `react` connect `App.tsx` to `package.json`, `react`?**
  _High betweenness centrality (0.025) - this node is a cross-community bridge._
- **Are the 25 inferred relationships involving `P1 — High-Impact Bugs, State Sync, CI Portability & Core Tests` (e.g. with `POST()` and `getServerProxyHealth()`) actually correct?**
  _`P1 — High-Impact Bugs, State Sync, CI Portability & Core Tests` has 25 INFERRED edges - model-reasoned connections that need verification._
- **Should `App.tsx` be split into smaller, more focused modules?**
  _Cohesion score 0.08525149190110827 - nodes in this community are weakly interconnected._
- **Why does `zod` connect `react` to `agentProxy.ts`, `package.json`, `validator.ts`?**
  _High betweenness centrality (0.023) - this node is a cross-community bridge._
- **Are the 22 inferred relationships involving `P2 — Architecture Decomposition, Deep Coverage & Governance Alignment` (e.g. with `main()` and `parseCliFlag()`) actually correct?**
  _`P2 — Architecture Decomposition, Deep Coverage & Governance Alignment` has 22 INFERRED edges - model-reasoned connections that need verification._
- **Should `steps` be split into smaller, more focused modules?**
  _Cohesion score 0.05263157894736842 - nodes in this community are weakly interconnected._
- **Why does `vitest` connect `vitest` to `App.tsx`, `solutionAgent.ts`, `validator.ts`, `agentProxy.ts`, `package.json`?**
  _High betweenness centrality (0.023) - this node is a cross-community bridge._
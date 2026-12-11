# Org Execution Trace — Directive Flow (Pre-R2 Baseline)

**Status:** Baseline snapshot taken before Phase R2.
**Location:** `docs/architecture/org-execution-trace.md`
**Purpose:** Trace one real directive from `OrgChatView` to the model call, showing which process executes each step today.

---

## Overview

Two engines exist today:

| Engine                | Location                                                   | Responsibility                                                      |
| --------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------- |
| `OrgDelegationEngine` | `renderer/pages/organization/utils/orgDelegationEngine.ts` | Delegation, tool execution, task queue, model call (renderer-side)  |
| `orgExecutionEngine`  | `process/services/org/orgExecutionEngine.ts`               | Main-process orchestration (partially wired, not yet sole executor) |

Both process directives concurrently → double bugs, no guarantee tasks survive window close.

---

## Step-by-step trace: "Tell Root CEO to analyze department folder X"

### Step 1 — User opens OrgChatView

- **Process:** Renderer
- **File:** `renderer/pages/organization/components/OrgChatView.tsx`
- **What happens:** Chat view renders. The user types a directive (e.g. "Analyze department engineering folder") and hits send.
- **Owner:** Renderer (presentational only)

### Step 2 — Directive enters the store

- **Process:** Renderer
- **File:** `renderer/pages/organization/store/useOrgStore.ts`
- **What happens:** `enqueueOrgTaskImperative(task)` appends an `OrgQueuedTask` to `orgTaskQueue` and calls `processOrgTaskQueueImperative()`.
- **Storage:** `localStorage` (renderer) — not yet SQLite in main.

### Step 3 — Task queue processing

- **Process:** Renderer
- **File:** `renderer/pages/organization/store/useOrgStore.ts` → `processOrgTaskQueueImperative()` (line ~1140)
- **What happens:** Pops queued task, checks cron/fresh-session path, then constructs an `OrgDelegationEngine` from `globalState.hierarchy` and calls `engine.executeDirective(...)`.
- **Owner:** Renderer — **this is the double-execution source of truth.**

### Step 4 — Delegation engine runs

- **Process:** Renderer
- **File:** `renderer/pages/organization/utils/orgDelegationEngine.ts` (~3,378 lines)
- **What happens:**
  - Resolves team members, builds department/team knowledge.
  - For each delegatee: constructs an agent-turn prompt, calls the model via `chatLib`/ACP.
  - Performs tool execution (folder scan, file read, shell) via `orgToolExecutor.ts` (renderer-side, ~2,516 lines).
  - Tracks delegation depth against `MAX_DELEGATION_DEPTH`.
  - Emits progress logs; updates `nodeStatuses` in the store.
- **Owner:** Renderer — delegation logic should move to `process/services/org/`.

### Step 5 — Tool execution

- **Process:** Renderer
- **File:** `renderer/pages/organization/store/orgToolExecutor.ts` (~2,516 lines) + `orgTaskAutoRunner.ts`
- **What happens:** Executes shell/folder/file tools directly from renderer (scope checks are "fail closed" fallbacks here; real enforcement is main-process `pathGuard.ts`/`orgScope.ts` but not wired through these calls).
- **Owner:** Renderer — must move to main (`process/services/org/`) so scope/approval guards enforce before any filesystem touch.

### Step 6 — Model call

- **Process:** Renderer
- **File:** `renderer/pages/organization/utils/orgDelegationEngine.ts` → `chatLib` → ACP/LLM provider
- **What happens:** The actual LLM turn is invoked from the renderer. No main-process budget/approval gate sits between the directive and the model call today.
- **Owner:** Renderer — the single trusted execution point must move to main.

### Step 7 — Progress surfaced to UI

- **Process:** Renderer
- **File:** `renderer/pages/organization/store/useOrgStore.ts` → `applyOrgEvent()` (line ~685)
- **What happens:** `org.runProgress` events map to `nodeStatuses` (working/recently_finished/error/idle). Currently the store also persists hierarchy/projects back to `localStorage`.
- **Owner:** Renderer (read-model only after R2).

### Step 8 — Approvals (if required)

- **Process:** Split
- **File:** `process/services/org/orgApproval.ts` (main) + `renderer/orgApproval*` UI
- **What happens:** Approval tokens are minted in main, but the renderer-side delegation engine may bypass or loosely gate them. After R2, all approval gating runs in main.

---

## Which process executes each step today

| Step | Delegation | Tool execution | Approval gating | Budget checks | Model call | Persistence             |
| ---- | ---------- | -------------- | --------------- | ------------- | ---------- | ----------------------- |
| 1-8  | Renderer   | Renderer       | Split           | Renderer      | Renderer   | localStorage (renderer) |

---

## Where each step must run after R2

| Step           | Process               | File                                                                  |
| -------------- | --------------------- | --------------------------------------------------------------------- |
| 1-2 (enqueue)  | Renderer → command    | `useOrgStore` sends `org.runDirective` IPC                            |
| 3 (queue)      | Main                  | `process/services/org/orgRunManager.ts`                               |
| 4 (delegation) | Main                  | `process/services/org/orgExecutionEngine.ts` + moved delegation logic |
| 5 (tools)      | Main                  | `process/services/org/` (folderTools, pathGuard, scope guards)        |
| 6 (model call) | Main                  | `process/services/org/` (budget guard + approval gate before call)    |
| 7 (progress)   | Renderer (read-model) | `applyOrgEvent` applies `org.stateChanged`/`org.runProgress`          |
| 8 (approvals)  | Main                  | `process/services/org/orgApproval.ts`                                 |

---

## Migration record

R2 deletes (not dead-copies) `orgDelegationEngine`, `orgToolExecutor`, and `orgTaskAutoRunner` logic from `renderer/`. Renderer keeps only presentational helpers. The migration plan, affected files, and rollback procedure are documented in `docs/architecture/` per Phase R2.3.

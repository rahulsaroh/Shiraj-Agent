# Organization Main-Process Architecture

**Status:** Phase 2 design (Shiraj Agent improvement plan, audit 09.12.2026)  
**Owner:** Main process (`packages/desktop/src/process/`)  
**Audience:** Shiraj engineering

## 1. Problem

Org orchestration state (hierarchy, projects, members, conversations, cron jobs, run state) and execution (delegation engine, tool executor, task auto-runner) live in the **renderer** (`packages/desktop/src/renderer/pages/organization/`). State is persisted to `localStorage` and mirrored over IPC. Closing the window stops all running org work, contradicting the "24/7 automation" promise. Business logic (`useOrgStore.ts` ≈ 3.9k LOC, `orgDelegationEngine.ts` ≈ 3.4k LOC, `orgToolExecutor.ts` ≈ 2.4k LOC) is unreachable from tests that run under Node and cannot survive renderer crashes.

## 2. Goal

The **main process** owns org state and execution. The renderer is a thin read-model view that subscribes to a typed event stream. Org runs continue when the window is closed.

## 3. Design Principles

- **Main process is the sole trusted authority.** All scope validation, approval tokens, path guards, shell sandboxing, and runaway caps are enforced in main. The renderer may only narrow, never widen.
- **Renderer has no Node APIs.** All persistence and execution go through IPC.
- **Single source of truth:** SQLite in main (`org_state`, `org_members`, `org_departments`, `org_projects`, `org_tasks`, `org_task_events`, new `org_run_state`, `org_directives`). `localStorage` in the renderer is a read-only cache, never written as source of truth.
- **Eventual consistency via event stream.** Main emits events; renderer applies them to a local read model. No two-phase commit.
- **Idempotent, resumable runs.** Every directive/task has a stable ID; crash/restart detects in-flight runs and marks them `interrupted` with resume support. Duplicate delivery does not duplicate work (idempotency keys).
- **No big-bang rewrite.** Small, reversible commits; app buildable and tests green after every commit. Pure refactors in separate commits from behavior changes.

## 4. Data Flow

```
┌─────────────────────────────────────────────────────────────┐
│ Renderer (React, read-only view)                            │
│  useOrgStore (read model) ← applies events ← IPC bridge     │
│  UI sends commands: org.createDepartment, org.runDirective … │
└───────────────┬─────────────────────────────────────────────┘
                │ IPC invoke (commands) / ipcRenderer.on (events)
                ▼
┌─────────────────────────────────────────────────────────────┐
│ Main process (sole authority)                               │
│  IPC command handlers (orgBridge / orgCommandHandler)       │
│    → validate → mutate SQLite → emit event                  │
│  OrgExecutionEngine (delegation, tool exec, task runner)    │
│  OrgStorageService (SQLite)                                 │
│  Event bus (org.stateChanged, org.runProgress, …)           │
│  Background scheduler (cron + org jobs, survives window)    │
└───────────────┬─────────────────────────────────────────────┘
                │
                ▼
┌─────────────────────────────────────────────────────────────┐
│ SQLite (aionui.db)                                          │
│ org_state, org_members, org_departments, org_projects,      │
│ org_tasks, org_task_events, org_run_state, org_directives   │
└─────────────────────────────────────────────────────────────┘
```

Command flow (renderer → main):

1. Renderer calls `ipcBridge.org.<command>(params)`.
2. Main handler validates input, checks scope/approval, mutates SQLite.
3. Main emits event(s) on the org event bus.
4. Preload forwards events to renderer via `ipcRenderer.on`.
5. Renderer read-model applies events optimistically (or on confirmation).

Event flow (main → renderer):

1. Main `orgEventBus.emit(event)`.
2. Preload relays to renderer through a dedicated channel (`org:stateChanged`, etc.).
3. Renderer `useOrgStore` applies event via `useSyncExternalStore` or a reducer.

## 5. IPC Contract

### 5.1 Typed commands (renderer → main, request/response)

All commands live under the `org:` channel namespace and return `{ ok: boolean; data?: unknown; error?: string }`.

| Command                                              | Purpose                                                                      | Security enforcement                      |
| ---------------------------------------------------- | ---------------------------------------------------------------------------- | ----------------------------------------- |
| `org:getBundle`                                      | Read full org bundle (hierarchy + projects + members + cron + conversations) | Read-only, scope-filtered                 |
| `org:createDepartment`                               | Create a department                                                          | pathGuard + master root                   |
| `org:updateDepartment`                               | Update department fields                                                     | ownership + path                          |
| `org:deleteDepartment`                               | Delete department                                                            | cascade rules                             |
| `org:createTeam`                                     | Create a team under a department                                             | MAX_TEAM_DEPTH                            |
| `org:createProject`                                  | Create a project                                                             | workspace inside dept folder              |
| `org:createMember`                                   | Add member to global pool                                                    | validateMemberShape                       |
| `org:runDirective`                                   | Start a delegation run (CEO/dept/project)                                    | MAX_DELEGATION_DEPTH, approval tokens     |
| `org:cancelRun`                                      | Cancel an in-flight run                                                      | ownership                                 |
| `org:approveCommand` / `org:approveFileRead`         | Approval token decision (from renderer UI)                                   | single-use, 60s TTL, bound to command+dir |
| `org:saveData` / `org:loadData`                      | Legacy key-value (org_state whitelist)                                       | key whitelist, 10 MB cap                  |
| `org:saveFullBundle`                                 | Bulk persist (migration path only)                                           | validateBundleShape                       |
| `org:runShell` / `org:readFile` / `org:writeFile`    | Agent tool execution                                                         | pathGuard, minimal env, output cap        |
| `org:getTasks` / `org:createTask` / `org:updateTask` | Org task CRUD                                                                | idempotency key                           |

### 5.2 Typed event stream (main → renderer)

Events are emitted on `org:event:<type>` channels and relayed by preload. The renderer subscribes once and applies events to its read model.

| Event                   | Payload                                                           | Meaning                                                                |
| ----------------------- | ----------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `org.stateChanged`      | `{ bundle: OrgStorageBundle; version: number }`                   | Full snapshot after a mutation (initial load + major changes)          |
| `org.runProgress`       | `{ runId, directiveId, status, nodeId, message, timestamp }`      | Live progress of a running delegation                                  |
| `org.approvalRequested` | `{ tokenId, kind, command, cwd, filePath, projectId, expiresAt }` | Renderer must show an approval card                                    |
| `org.approvalDecided`   | `{ tokenId, decision }`                                           | Approval outcome (main → renderer for UI sync)                         |
| `org.taskChanged`       | `{ task: OrgTask; event: OrgTaskEvent }`                          | Task lifecycle (planned → in_progress → completed/blocked/interrupted) |
| `org.nodeStatusChanged` | `{ nodeId, status }`                                              | Canvas node status for the org view                                    |
| `org.cronFired`         | `{ jobId, runId }`                                                | A cron/org job was triggered                                           |

Event envelope:

```ts
export interface OrgEvent<Type extends string, Payload> {
  type: Type;
  payload: Payload;
  timestamp: number;
  seq: number; // monotonic, for dedup / out-of-order detection
}
```

### 5.3 Subscription model

Renderer calls `ipcBridge.org.onOrgEvent(callback)` once at mount; preload subscribes to all `org:event:*` channels and fans them into the callback. On unmount, the subscription is disposed. This avoids N renderers each polling.

## 6. Persistence Schema (SQLite, main)

Existing tables (`schema.ts`, version 39): `org_members`, `org_departments`, `org_projects`, `org_state`, `org_tasks`, `org_task_events`.

New tables (migration v40):

**`org_run_state`** — in-flight / resumable run state.

```sql
CREATE TABLE IF NOT EXISTS org_run_state (
  run_id TEXT PRIMARY KEY,
  directive_id TEXT NOT NULL,
  directive TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('running','interrupted','completed','failed','cancelled')),
  target_node_id TEXT,
  project_id TEXT,
  department_id TEXT,
  team_id TEXT,
  depth INTEGER NOT NULL DEFAULT 0,
  started_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  completed_at INTEGER,
  result_payload TEXT,   -- JSON DelegationExecutionResult (nullable until done)
  idempotency_key TEXT UNIQUE NOT NULL,
  recovered INTEGER NOT NULL DEFAULT 0
);
```

**`org_directives`** — durable directive log (one row per CEO/dept/project directive).

```sql
CREATE TABLE IF NOT EXISTS org_directives (
  directive_id TEXT PRIMARY KEY,
  from_node_id TEXT NOT NULL,
  to_node_id TEXT NOT NULL,
  directive TEXT NOT NULL,
  depth INTEGER NOT NULL DEFAULT 0,
  priority TEXT,
  status TEXT NOT NULL DEFAULT 'planned',
  created_at INTEGER NOT NULL,
  completed_at INTEGER,
  parent_directive_id TEXT
);
```

Migration `up`: create both tables + indexes. Migration `down`: drop both tables. Version bump 39 → 40.

### 6.1 Migration from localStorage (renderer) to SQLite (main)

A one-time, idempotent, versioned migration runs on first main-process startup after this phase:

1. Renderer exports current `localStorage` org keys (`aionui:org-hierarchy`, `aionui:org-projects`, `aionui:org-members`, `aionui:org-conversations`, `aionui:org-cron-jobs`, `aionui:org-storage-version`, `root_ceo`, `cron_jobs`, `conversations`, `active_scope`) via a new `org:exportLocalStorage` command (renderer → main).
2. Main validates each bundle shape (`validateBundleShape`), writes into SQLite tables, records `aionui:org-migrated-to-sqlite = <ts>` in `org_state`.
3. Main backs up the pre-migration `localStorage` snapshot to `aionui:org-backup-pre-sqlite-<ts>` in `org_state` (rollback source).
4. Renderer is instructed (`org.stateChanged` with `migrated: true`) to stop writing `localStorage` and become a read model.
5. Rollback: if migration validation fails, main leaves SQLite untouched, renderer keeps `localStorage`, and an `org:migrationFailed` event is emitted with the backup key.

The migration is idempotent: re-running after success is a no-op (checks `aionui:org-migrated-to-sqlite`).

## 7. Background Execution

- The `OrgExecutionEngine` and `OrgStorageService` are singletons initialized in main-process startup (before window creation, lazy-initialized on first org command).
- A background scheduler (reusing the global cron engine) evaluates `org_cron_jobs` and due `org_tasks` every 30 s. It runs in main, independent of any renderer window.
- A user setting `org.backgroundExecution` (default `true`) controls whether runs continue when the last window closes. When `false` and all windows close, in-flight runs are marked `interrupted` (resumable).
- Keep-awake integration: the existing cron keep-awake is reused; org runs register a keep-awake while active.

## 8. Resumability & Idempotency

- Every directive gets a stable `directiveId` (UUID v4) at creation. Every run gets a stable `runId`.
- Idempotency key = `directiveId` (or `runId`) stored in `org_run_state.idempotency_key` (UNIQUE). Duplicate `org:runDirective` with the same key returns the existing result instead of re-executing.
- On startup, main scans `org_run_state` for `status = 'running'`. Each is marked `interrupted` with reason `'crash_or_restart'`. The renderer shows a one-click "Resume" button that re-issues `org:runDirective` with the same `directiveId` (idempotent).
- Completed/failed runs are retained for 30 days (retention job), then pruned.

## 9. Limits Enforced in Main (SECURITY.md guarantees)

| Limit                  | Value              | Enforced where                                               |
| ---------------------- | ------------------ | ------------------------------------------------------------ |
| `MAX_DELEGATION_DEPTH` | 6                  | `orgExecutionEngine.delegationStep` — halts deeper recursion |
| Tool calls per turn    | 10                 | engine turn loop                                             |
| Projects per turn      | 20                 | engine create-project path                                   |
| Shell timeout          | 5 min (300_000 ms) | `folderTools` with tree termination                          |
| stdout/stderr cap      | 1 MB               | `folderTools`                                                |
| File write cap         | 5 MB               | `folderTools`                                                |
| File read cap          | 1 MB               | `folderTools`                                                |
| Approval token TTL     | 60 s               | `orgApproval`                                                |
| Directory scan depth   | 6                  | `folderTools.scanFolder`                                     |
| Directory scan entries | 5,000              | `folderTools.scanFolder`                                     |
| Storage value cap      | 10 MB              | `orgStorageService`                                          |

All have unit tests under `tests/unit/process/`.

## 10. Failure Modes

| Failure                        | Detection                                          | Recovery                                                                                     |
| ------------------------------ | -------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Renderer crash / window closed | Main loses IPC subscriber; events queued in memory | Runs continue in main; renderer re-subscribes on reload and gets `org.stateChanged` snapshot |
| Main crash mid-run             | Process exit                                       | On restart, `org_run_state` `running` rows → `interrupted`; resume via UI                    |
| SQLite locked                  | `busy_timeout = 5000`                              | Retry with backoff; last write wins                                                          |
| Corrupt localStorage (legacy)  | Migration validation fails                         | Migration aborts, renderer keeps localStorage, `org:migrationFailed` emitted                 |
| Duplicate event delivery       | `seq` monotonic + dedup cache (last 1000 seqs)     | Renderer ignores stale/duplicate seqs                                                        |
| Approval token expired         | TTL check in main                                  | Request denied; renderer shown expiry message                                                |

## 11. File Layout (target, no file > 800 LOC in org area)

**Main process:**

- `process/services/org/orgExecutionEngine.ts` — delegation loop, depth cap, tool dispatch, task runner
- `process/services/org/orgRunManager.ts` — run state, resumability, idempotency, crash recovery
- `process/services/org/orgCommandHandler.ts` — typed IPC command dispatch (delegates to engine/storage)
- `process/services/org/orgEventBus.ts` — in-process pub/sub + preload relay
- `process/services/org/orgScheduler.ts` — background cron/org job scheduler (reuses global cron)
- `process/services/org/orgStorageService.ts` (existing) — SQLite access, extended with run/directive tables
- `process/bridge/orgBridge.ts` (existing) — ipcMain.handle registrations, extended with new commands

**Renderer:**

- `renderer/pages/organization/store/useOrgStore.ts` — read model only (≤ 800 LOC after split), applies events
- `renderer/pages/organization/store/orgEventAdapter.ts` — subscribes to IPC events, dispatches to store
- `renderer/pages/organization/utils/orgDelegationEngine.ts` — removed business logic; thin adapter to IPC commands (or deleted)
- `renderer/pages/organization/store/orgTaskAutoRunner.ts` — removed; scheduler lives in main
- `renderer/pages/organization/store/orgToolExecutor.ts` — removed; tool exec lives in main

**Tests:**

- `tests/unit/process/orgExecutionEngine.test.ts` — depth cap, runaway caps, idempotency
- `tests/unit/process/orgRunManager.test.ts` — crash recovery, resume
- `tests/unit/process/orgCommandHandler.test.ts` — command validation
- `tests/unit/renderer/organization/useOrgStoreReadModel.test.ts` — event application

## 12. Migration & Rollback (summary)

- **Forward:** `localStorage` org keys → SQLite via `org:exportLocalStorage` + validation + backup key.
- **Backward:** If migration fails, SQLite tables empty; renderer keeps `localStorage`; `org:migrationFailed` event with backup key lets an operator restore.
- **No storage key renames** without versioned migration (ground rule 5).

## 13. Open Questions / Deferred

- Approval broker wiring: main `orgExecution` already has an injectable `ApprovalBroker`; production wires it to renderer approval cards via `org:requestApproval` event. Wire in Phase 2 follow-up.
- `orgStorageService.saveFullBundle` remains for the migration path; deprecated afterward in favor of granular commands.
- WebUI (non-Electron) shell: org commands requiring Node return `error: 'only supported in desktop mode'`; WebUI keeps using aioncore HTTP.

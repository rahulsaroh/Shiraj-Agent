# Phase R2 Migration Plan: Main-Process-Only Execution

## Current State

- Renderer has `orgDelegationEngine`, `orgToolExecutor`, `orgTaskAutoRunner` executing delegations
- Main process has `orgExecutionEngine`, `orgRunManager`, `orgScheduler`, `orgBudgetGuard` but not connected to chat flow
- Both have approval logic, task queueing, budget checks

## Goal

Make main process the **single source of truth** for execution:

- Delegation, tool execution, approval gating, queueing, budget checks run **only** in main
- Renderer sends typed commands (`org.runDirective`, `org.approve`, `org.cancel`, `org.resume`)
- Renderer receives typed events (`org.stateChanged`, `org.runProgress`, `org.approvalRequested`)
- `useOrgStore` becomes a read-model that applies events

## Migration Steps

### Step 1: IPC Bridge (✅ Done)

- Added `orgRunDirective`, `orgApprove`, `orgCancel`, `orgResume` to ipcBridge
- Added `orgOnRunProgress`, `orgOnApprovalRequested` event subscriptions
- Added preload types and handlers

### Step 2: Create Event Listener Hook (Renderer)

Create `useOrgRunEvents.ts` that:

- Subscribes to `org:run-progress` and `org:approval-requested`
- Emits Zustand actions to update local state

### Step 3: Modify useOrgStore to Use Main Process

Replace `OrgDelegationEngine` usage with IPC calls:

- `executeDirective()` → `ipcBridge.org.runDirective()`
- `approve()` → `ipcBridge.org.approve()`
- `cancel()` → `ipcBridge.org.cancel()`
- `resume()` → `ipcBridge.org.resume()`

### Step 4: Remove Renderer-Side Execution Logic

Delete (not leave dead copies):

- `orgDelegationEngine.ts` - delegation orchestration
- `orgToolExecutor.ts` - tool execution (keep presentational helpers only)
- `orgTaskAutoRunner.ts` - auto-runner logic
- Keep only: `useOrgStore` (as read-model), presentational components

### Step 5: Persistence migration from localStorage to SQLite

The populated-profile import in `orgStorageService.ts` reconciles records by ID inside the SQLite transaction. An existing canonical hierarchy takes precedence for duplicate department IDs, and the importer skips updates to existing normalized rows. The pre-import SQLite snapshot and submitted legacy bundle remain in the versioned backup directory. Roll back using the snapshot with the app stopped. Databases with different Root CEO IDs or populated department rows without a canonical hierarchy need explicit reconciliation before import. The regression test in `orgPersistence.test.ts` verifies additive import, preservation of existing records, and the pre-import snapshot.

The `org:exportLocalStorage` endpoint in `orgExecutionBridge.ts` uses the transactional import in `orgStorageService.ts`. A marker written in the same transaction makes retries safe. The renderer starts from the returned SQLite snapshot after a successful import if its state remained stable while the import ran.

The Windows test in `tests/e2e/specs/org-command-center.e2e.ts` exercises empty and populated SQLite destinations using disposable profiles. The persistence suite opens the backup and verifies rollback when the marker write fails. Reconciliation for incompatible profiles and removal of the renderer's remaining direct persistence writes are still open.

1. Resolve the active profile and database through the application's profile configuration. Obtain a read-only inventory of the existing Organization bundle in the profile's `Local Storage/leveldb` directory and the configured database. The legacy database path, when applicable, is `<data-directory>/aionui.db`.
2. Stop Organization writes during the import. Take a consistent SQLite backup using the database driver and export the allowlisted Organization localStorage keys to a versioned backup. Record the profile, resolved database, backup files, content hashes, and record counts in a manifest. Leave the original localStorage keys intact.
3. Validate hierarchy, members, projects, conversations, cron jobs, and active scope. Check workspace assignments using the existing main-process scope guard. Exclude approval grants, master-root authority, credentials, and unrelated settings from the migration payload.
4. Import through the main process in one SQLite transaction. Preserve stable IDs and existing database rows on conflicts. Record a completed migration marker in the same transaction. A completed marker makes repeat execution a no-op. Any validation or write error aborts the transaction.
5. Verify row counts and IDs, read the bundle back through normal IPC, and compare Organization and Workplace records before switching the renderer to the database read model. Rehearse verification, interrupted imports, and repeat execution on a copied profile first.

Rollback uses the consistent pre-import SQLite backup with the application stopped. Retain a separate copy of the post-import database before restoring and return the renderer to the original localStorage read path. Confirm records through normal startup before removing a backup. Reconcile any records created after the import before restoring an older backup.

### Step 6: Resumability Implementation

- On startup, call `orgExecutionEngine.recoverInFlightRuns()`
- Show interrupted runs with one-click Resume
- Duplicate delivery never duplicates work (stable task IDs, idempotent handlers)

### Step 7: Limits Enforcement in Main

- `MAX_DELEGATION_DEPTH` and all `SECURITY.md` caps enforced in main
- Tests that exceed each cap

### Step 8: Background Mode

- Runs continue when window closed (Electron app keeps running)
- Controlled by visible setting (tray/background)

### Step 9: Split Oversized Files

The database refactor moves definitions from `packages/desktop/src/process/services/database/migrations.ts` into `migrations/migrationsV1To13.ts`, `migrations/migrationsV14To27.ts`, and `migrations/migrationsV28To40.ts` under the same database directory. The public runner and registration order stay in `migrations.ts`. Git retains the original module for rollback, and reverting the isolated refactor commit restores it. Verify that all 40 definitions are byte-for-byte equivalent before formatting, then run the migration tests against fixtures. This refactor has no schema changes and requires no live database migration.

Break files >800 lines:

- `useOrgStore.ts` → split by domain (hierarchy, projects, tasks, conversations)
- `OrgChatView.tsx` → split by feature
- `OrganizationSiderContent.tsx` → split by section
- `ipcBridge.ts` → split by domain (`ipcBridge/org.ts`, `ipcBridge/conversation.ts`, etc.)
- `SendBox/index.tsx` → split by feature
- `database/migrations.ts` → one file per migration group
- `builtinMcp/orgServer.ts` → split by capability

## Implementation Order

1. **Week 1**: Steps 1-3 (IPC + Event hook + useOrgStore modification)
2. **Week 2**: Steps 4-5 (Remove renderer logic + Migration)
3. **Week 3**: Steps 6-8 (Resumability + Limits + Background)
4. **Week 4**: Step 9 (File splitting)

## Testing Strategy

For each step:

- Unit tests for new IPC methods
- Integration tests for renderer→main→renderer flow
- E2E test: start run, close window, run completes
- E2E test: kill process mid-run, restart, resume completes exactly once
- Cap-exceed tests

## Rollback Plan

Each step is a separate commit. If issues:

- Revert to previous commit
- Renderer still has local execution as fallback (until Step 4)

## Migration readiness

Before importing the active profile, verify the backup, conflict policy, and rollback against a copied profile using the same schema and application build. Record the verification results with the migration manifest.

- Run with backup

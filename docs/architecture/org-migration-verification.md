# Organization localStorage → SQLite Migration Verification (Phase R2)

Status: **rehearsed on disposable profiles via automated tests; the live
profile has not been imported by this verification.** Do not treat this
document as evidence that any real user profile was migrated.

## What migrates

- Source: allowlisted Organization keys in the profile's localStorage,
  exported by the renderer as one bundle (`org:exportLocalStorage` in
  `orgExecutionBridge.ts`).
- Destination: SQLite via `OrgStorageService.importLegacyBundle`
  (`orgStorageService.ts`): hierarchy (Root CEO + departments/teams),
  members, projects, cron jobs, conversations, active scope.
- Schema: database migrations v33–v41. v41 adds the execution-target
  columns on `org_directives` (`target_type`, `target_id`,
  `backend_conversation_id`, `files_json`, `system_prompt`) so interrupted
  runs resume with their original target after a restart.

## Rehearsal procedure (copied / disposable profile only)

1. Resolve the active profile and database through the application profile
   configuration. Inventory the Organization bundle in the copied profile
   and the configured database (`<data-directory>/aionui.db`).
2. Stop Organization writes. `importLegacyBundle` first writes a versioned
   backup directory (`org-import-v1-*`) containing:
   - `local-storage.json` — the submitted legacy bundle (mode `0600`),
   - `aionui.db` — a consistent pre-import SQLite snapshot (`VACUUM INTO`).
3. Import runs in **one SQLite transaction**; a migration marker is written
   in the same transaction. Any validation/write failure aborts and rolls
   back every imported row; a completed marker makes repeat execution a
   no-op (`already-imported`).
4. Conflict policy: existing SQLite rows win by ID (additive merge);
   importing over populated SQLite data without a mergeable bundle is
   rejected (`SQLite data already exists`).
5. Verify by reading the bundle back through the normal store
   (`getFullBundle` / `org:getFullBundle`) and comparing IDs and counts
   before switching the renderer read model to SQLite. The renderer leaves
   the original localStorage keys intact, so the legacy source remains
   available for rollback.

## Rollback

- Stop the application. Keep a copy of the post-import database before
  restoring anything.
- Restore the pre-import snapshot `aionui.db` from the versioned backup
  directory, and return the renderer to the original localStorage read
  path (the keys were never deleted).
- Reconcile any records created after the import before restoring an older
  backup (they exist only in the post-import database).
- Schema rollback: `runMigrations` refuses downgrades in production;
  migration v41's `down` is intentionally a no-op because its columns are
  additive and safe to leave in place.

## Automated evidence

All of the following run against disposable temp databases/profiles —
never the live profile:

| Claim                                                            | Evidence                                                                                                                                   |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Backup artifacts written before import; import is idempotent     | `orgPersistence.test.ts` — "backs up and imports a legacy bundle only once" (asserts backup files and that the backup DB reads back empty) |
| Import never overwrites populated SQLite data                    | "preserves SQLite data if an import would overwrite it"                                                                                    |
| Additive merge preserves existing SQLite project fields          | "adds legacy projects to a populated profile while preserving existing SQLite project fields"                                              |
| Marker failure rolls back all imported rows; retry then succeeds | "rolls back all imported rows if the version marker cannot be committed"                                                                   |
| v41 columns added on a pre-v41 schema and re-run is a no-op      | "migration v41 adds org_directives execution-target columns idempotently"                                                                  |
| Renderer refreshes from SQLite after main mutations              | `orgReadModelRefresh.dom.test.tsx` (`org.stateChanged` → durable bundle applied)                                                           |

Run: `bunx vitest run tests/unit/process/orgPersistence.test.ts tests/unit/renderer/organization/orgReadModelRefresh.dom.test.tsx`

## Not yet verified (explicit gaps)

- **Live-profile import**: no real profile has been imported or rolled back
  with the running Electron app. Rehearse on a copied profile with the
  production build before enabling for users.
- **Windows-closed completion & kill/restart exactly-once at app level**:
  covered at service level only (`orgExecutionEngine.test.ts` spawns a
  worker process, kills it mid-run, restarts, and resumes exactly once;
  dispatching/acknowledged reconciliation is evidence-based). A live
  Electron run that closes every window and a forced-termination restart
  still need a manual/e2e pass before R2 exit.
- Profiles with a different Root CEO ID than the SQLite destination, or
  populated department rows without a canonical hierarchy, need explicit
  reconciliation before import (import refuses rather than guessing).

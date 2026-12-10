# Round 2 starting state audit

- **Date** 2026-12-10
- **Branch** `improve/10-out-of-10`
- **Audited commit** `8f0fcab76`
- **Reference** GitHub `main` was at `7c104f88a` when checked. That commit contains a separate lint and format cleanup. The results below apply to the requested branch.

## Verification of the prompt

| Claim                                                                              | Result    | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ---------------------------------------------------------------------------------- | --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Renderer orchestration files remain                                                | CONFIRMED | Physical line counts from the checked-out files are 3,943 for `useOrgStore.ts`, 3,378 for `orgDelegationEngine.ts`, 3,105 for `OrgChatView.tsx`, 2,516 for `orgToolExecutor.ts`, and 401 for `orgTaskAutoRunner.ts`.                                                                                                                                                                                                                                                                                                                                                                               |
| Main-process execution services exist, with unclear ownership                      | CORRECTED | All four files exist in `process/services/org`. Source tracing shows that the desktop chat send handler calls `executeTurn` in `OrgChatView.tsx:1594`. The renderer agent turn creates an `OrgDelegationEngine` in `agentTurn.ts:154`, and that engine sends messages through conversation IPC. The renderer task runner also imports that engine. Main registers a separate `org:runDirective` handler in `orgExecutionBridge.ts:94`. A renderer call-site search found no invocation of that handler through `runDirective()`. This is source evidence. A live model run was outside this audit. |
| Simulation is wired to a toolbar button                                            | CONFIRMED | `OrgCanvasToolbar.tsx:323` calls `runSimulation()` from the button's click handler.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| About 29 explicit `any` occurrences and four non-test `console.log` calls          | CORRECTED | The quality scanner counted 22 `: any` and `as any` occurrences and zero non-test `console.log` calls. Oxlint separately found 23 explicit-`any` errors, 22 in `AutomationDashboard.tsx` and one in `SpeechTestPanel.tsx`. The scanner and linter recognize different forms.                                                                                                                                                                                                                                                                                                                       |
| Organization has 18 hex colors and one raw button                                  | CORRECTED | The Organization subtree has 22 hex-literal matches in TSX and CSS and two raw `<button>` elements, both in `OrgChatView.tsx` at lines 2422 and 2530.                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Machine-specific paths in the three named files                                    | CORRECTED | `orgScope.ts` still matches the machine-path scan. The scan found no matches in `smoke-installer-report.ps1`. The root audit report has been deleted, and matching references remain in `docs/quality/history` and `PHASE-R1-REPORT.md`.                                                                                                                                                                                                                                                                                                                                                           |
| Requested templates, command palette, onboarding wizard, and axe checks are absent | CONFIRMED | Source and test searches found no requested Org templates, app-wide command palette, onboarding wizard, or Playwright axe checks. The ACP conversation slash-command palette is a separate existing feature.                                                                                                                                                                                                                                                                                                                                                                                       |
| Nine test files fail                                                               | CORRECTED | Nine files failed again, but with a different mix and 52 failing tests versus the baseline's 37. Only the three SendBox files failed in both runs. See the complete list below.                                                                                                                                                                                                                                                                                                                                                                                                                    |

## Check results

| Command                                                                | Result             | Evidence                                                                                                                                                                                            |
| ---------------------------------------------------------------------- | ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bun install --frozen-lockfile`                                        | PASS               | Bun completed installation and rebuilt `better-sqlite3` for Electron 37.10.3.                                                                                                                       |
| `bunx tsc --noEmit`                                                    | FAIL               | Seven diagnostics in `useOrgRunEvents.ts`. Five store methods and `ipcBridge.org.getRunState` are absent from the declared APIs. The hook also declares `void` while returning a recovery function. |
| `bun run lint -- --quiet`                                              | FAIL               | 23 errors and 1,090 warnings.                                                                                                                                                                       |
| `bun run format:check`                                                 | FAIL               | Eight files. See the file list below.                                                                                                                                                               |
| `bun run test --reporter=json --outputFile=<temp-json> --maxWorkers=6` | FAIL               | 9 failed files, 679 passed, and 1 skipped. 52 failed tests, 6,302 passed, and 7 skipped.                                                                                                            |
| `node scripts/check-i18n.js`                                           | PASS with warnings | Exit 0, generated key types in sync, and 369 unknown literal keys reported as warnings.                                                                                                             |
| `bun run quality:report`                                               | PASS               | Metrics recorded below.                                                                                                                                                                             |

Formatting failures were `docs/architecture/PHASE-R2-MIGRATION-PLAN.md`, `docs/architecture/org-execution-trace.md`, `docs/quality/PHASE-R0-REPORT.md`, `docs/quality/PHASE-R1-REPORT.md`, `ipcBridge.ts`, `common/types/platform/electron.ts`, `preload/main.ts`, and `useOrgRunEvents.ts`.

A separate system Node probe attempted to open an in-memory `better-sqlite3` database. It failed before executing the query with `ERR_DLOPEN_FAILED`. The installed binding uses ABI 136 and system Node 26.14.0 requires ABI 147. Passing tests alone therefore cannot prove native SQLite coverage.

## Quality metrics

Comparison uses the checked-in `baseline-metrics.json` and the fresh quality report. This phase changes documentation only.

| Metric                                 |    Baseline | Audited checkout |
| -------------------------------------- | ----------: | ---------------: |
| TS/TSX lines                           |     267,768 |          273,014 |
| TS/TSX files                           |       1,200 |            1,218 |
| Non-test files over 800 lines          |          45 |               46 |
| Non-test `: any` and `as any` matches  |         199 |               22 |
| Non-test `console.log` matches         |         186 |                0 |
| Raw renderer interactive HTML elements |         106 |               84 |
| Renderer hex color matches             |         421 |              393 |
| Non-ASCII emoji in renderer TSX        |         412 |              401 |
| TS/TSX files mentioning AionUi         |         992 |            1,000 |
| TS/TSX files mentioning Shiraj         |          34 |               45 |
| Missing non-reference locale keys      |       2,838 |            3,607 |
| Existing renderer output, bytes        | 155,296,910 |      155,332,400 |

The bundle measurement uses the existing `out/renderer` directory. This audit did not rebuild it.

## Failing tests

Vitest reported the following failing tests. The reason under each file applies to every test listed for that file.

### `tests/unit/feedback/FeedbackReportModal.dom.test.tsx`

The close-button query returned null at line 169.

- calls onCancel when the close button is clicked

### `tests/unit/org/orgCronJobManager.dom.test.tsx`

Testing Library could not find the Automations label at line 153.

- renders Org Automations in the sidebar even when no cron jobs exist yet

### `tests/unit/renderer/conversation/sendBoxActiveFocus.dom.test.tsx`

Mount failed in useJarvisVoice.ts:169 while reading responseStream from an undefined bridge object.

- keeps Enter mapped to Send while Draft box has its own icon action
- restores the input when the parent blocks sending
- uses the platform primary Enter shortcut for Draft box without sending
- focuses the textarea on mount when active is true (desktop)
- focuses on mount when active is omitted (default true, preserves single-conversation behavior)
- does NOT focus on mount when active is false
- does not force focus on mobile even when active
- calls onFocused when the textarea gains focus
- focuses when active transitions false→true
- focuses once textarea becomes enabled while active (warmup recovery)
- does not move the caret if the box is already focused when it becomes active
- never focuses while active stays false

### `tests/unit/renderer/conversation/SendBoxCronPrefill.dom.test.tsx`

Mount failed in useJarvisVoice.ts:169 while reading responseStream from an undefined bridge object.

- preserves the draft, focuses the mounted desktop input, and moves the caret to the end
- does not force focus on mobile
- chains consecutive requests before the controlled value rerenders
- keeps the prefill when the textarea cannot be focused

### `tests/unit/renderer/conversation/sendBoxFolderChip.dom.test.tsx`

Mount failed in useJarvisVoice.ts:169 while reading responseStream from an undefined bridge object.

- renders a chip for a file (baseline — never regressed)
- renders a chip for a subdirectory folder (gate-3)
- renders a chip for a pe ROOT (relative_path = "") — the reported bug (gate-1 + gate-2 + gate-3)
- keeps TWO distinct pe roots as two chips — no collision on the empty path (gate-1 identity + gate-2 key)
- does NOT render a non-file item that carries no chatRef (gate-3 stays narrow)
- add file + subdir + pe root together → three chips, all present
- closing one of two pe roots removes the right one (gate-1 identity in the close handler)

### `tests/unit/renderer/conversation/UiShortcuts.dom.test.tsx`

Mount failed in useOrgStore.ts:1586 while reading onOrgEvent from an undefined Organization bridge object.

- opens global search with Cmd/Ctrl+Shift+F on desktop
- does not replace Monaco find with global search
- keeps global search available while the message input is focused
- does not consume global search when the trigger is disabled
- leaves global search to the browser in WebUI

### `tests/unit/renderer/layout/TeamSiderSection.dom.test.tsx`

Mount failed in useOrgStore.ts:1586 while reading onOrgEvent from an undefined Organization bridge object.

- shows a spinner for a running team in the expanded section
- keeps the regular team icon for an idle team in the expanded section
- keeps an unpinned idle team unpinned
- shows a spinner for a running team in collapsed mode
- keeps the regular team icon for an idle team in collapsed mode
- includes edit option in menu and clicking it opens TeamCreateModal with team data
- includes delete option in menu and triggers removeTeam upon confirm

### `tests/unit/renderer/team/TeamPageCronJobManager.dom.test.tsx`

Mount failed in useOrgStore.ts:1586 while reading onOrgEvent from an undefined Organization bridge object.

- renders CronJobManager in the team member header when the member conversation has a cron job
- re-enables membership controls when ensureSession resolves after runtime pending events

### `tests/unit/renderer/team/TeamPageWarmup.dom.test.tsx`

Mount failed in useOrgStore.ts:1586 while reading onOrgEvent from an undefined Organization bridge object.

- reattaches navigation after switching from single chat to overflowing columns
- rechecks overflow when teammates are added without resizing the viewport
- keeps teammate chats mounted when focusing a member with the sidebar collapsed
- withholds the trigger while the team is warming (isWarmingUp)
- wires the trigger to attachAgent once warming finishes, and reflects runtime status
- falls back to the server capability when the ready runtime event was missed
- keeps the leader reconnect visible but disabled after idle cleanup
- shows the session-stopped reason for teammate actions after idle cleanup
- re-enables the leader reconnect after the idle-cleaned session recovers
- targets the selected teammate through the dedicated context-reset action
- reports completed reset with failed restart as localized partial success
- keeps unsupported teammate context reset visible with a localized disabled reason
- uses the same teammate action menu on mobile

## Release workflow and deferred work

Source inspection of `build-and-release.yml` found Windows and Linux build targets and a unit-test step with `continue-on-error: true`. R0 exercised no tag build. Each failing check above is an input to R1. Later phase exit criteria require their own evidence.

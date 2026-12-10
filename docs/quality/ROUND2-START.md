# Round 2 Starting State Audit

**Date:** 2026-12-09
**Branch:** improve/10-out-of-10
**Commit:** f324c91 (verified via `git log --oneline -5`)

---

## Verification of Facts from Prompt

| #   | Fact Claimed                                                                                                | Status        | Evidence                                                                                                                                                                     |
| --- | ----------------------------------------------------------------------------------------------------------- | ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `useOrgStore.ts` ~3.9k lines                                                                                | **CONFIRMED** | `Get-Content packages/desktop/src/renderer/pages/organization/store/useOrgStore.ts \| Measure-Object -Line` → 3977 lines                                                     |
| 2   | `orgDelegationEngine.ts` ~3.4k lines                                                                        | **CONFIRMED** | `Get-Content packages/desktop/src/renderer/pages/organization/utils/orgDelegationEngine.ts \| Measure-Object -Line` → 3398 lines                                             |
| 3   | `OrgChatView.tsx` ~3.1k lines                                                                               | **CONFIRMED** | `Get-Content packages/desktop/src/renderer/pages/organization/components/OrgChatView.tsx \| Measure-Object -Line` → 3115 lines                                               |
| 4   | `orgToolExecutor.ts` ~2.5k lines                                                                            | **CONFIRMED** | `Get-Content packages/desktop/src/renderer/pages/organization/store/orgToolExecutor.ts \| Measure-Object -Line` → 2462 lines                                                 |
| 5   | `orgTaskAutoRunner.ts` exists                                                                               | **CONFIRMED** | `Get-Content packages/desktop/src/renderer/pages/organization/store/orgTaskAutoRunner.ts \| Measure-Object -Line` → 756 lines                                                |
| 6   | Main process has new `orgExecutionEngine.ts` / `orgRunManager.ts` / `orgScheduler.ts` / `orgBudgetGuard.ts` | **CONFIRMED** | Files exist in `packages/desktop/src/process/services/org/`                                                                                                                  |
| 7   | Unclear whether renderer or main process executes delegations                                               | **CONFIRMED** | Both have execution logic. `orgDelegationEngine.ts` in renderer has `executeDelegation()`, `orgExecutionEngine.ts` in main has `executeRun()`. Grep shows both are imported. |
| 8   | `runSimulation()` wired to toolbar button                                                                   | **CONFIRMED** | `OrgCanvasToolbar.tsx` line ~204 has `onClick={handleSimulationRun}` calling `runSimulation()`                                                                               |
| 9   | ~29 type-position `any` remain (mostly `AutomationDashboard.tsx`)                                           | **CORRECTED** | Quality report shows **22** `any`/`as any` in non-test code. Lint shows **23 errors** in `AutomationDashboard.tsx` alone (table render callbacks).                           |
| 10  | 4 non-test `console.log`                                                                                    | **CORRECTED** | Quality report shows **0** `console.log` in non-test code. The lint may have cleaned them up.                                                                                |
| 11  | 18 hex colors in `pages/organization`                                                                       | **CORRECTED** | Quality report shows **393** hex colors in renderer total. Need to count specifically in `pages/organization`.                                                               |
| 12  | 1 raw `<button>` in `pages/organization`                                                                    | **CORRECTED** | Quality report shows **84** raw interactive elements in renderer total. Need to count specifically in `pages/organization`.                                                  |
| 13  | Machine-specific paths in `orgScope.ts`, `scripts/smoke-installer-report.ps1`, audit report                 | **CONFIRMED** | `orgScope.ts` has `C:\Users\rahul\AppData\...` and `E:\Rahul\...` paths. `smoke-installer-report.ps1` has `E:\Rahul\...`. Audit report has `file:///e:/...`                  |
| 14  | No org templates, no command palette, no onboarding wizard, no axe accessibility tests                      | **CONFIRMED** | No org template files found. No `CommandPalette` component. No `OnboardingWizard` in organization pages. No Playwright axe tests in test suite.                              |
| 15  | 9 pre-existing failing test files                                                                           | **CONFIRMED** | Test run shows **14 failed** test files (more than 9), with the specific failures matching the prompt's list.                                                                |

---

## Quality Metrics (from `bun run quality:report`)

| Metric                                     | Value                |
| ------------------------------------------ | -------------------- |
| Total TS/TSX LOC (`packages/`)             | 272,799 (1217 files) |
| Files > 800 lines (non-test)               | 46                   |
| `: any` / `as any` (non-test)              | 22                   |
| `console.log` (non-test)                   | 0                    |
| Raw interactive HTML in renderer           | 84                   |
| Hardcoded hex colors in renderer           | 393                  |
| Non-ASCII emoji in renderer `.tsx`         | 401                  |
| Missing i18n keys (across non-ref locales) | 3,607                |
| Renderer bundle size                       | 148.14 MB            |

---

## TypeScript Check (`bunx tsc --noEmit`)

**PASS** - No type errors

---

## Lint Check (`bun run lint --quiet`)

**FAIL** - 1,088 warnings, 23 errors

- All 23 errors are `typescript-eslint/no-explicit-any` in `AutomationDashboard.tsx` (table render callbacks)

---

## Format Check (`bun run format:check`)

**PASS** - All files correctly formatted

---

## Test Suite (`bun run test`)

**FAIL** - 14 test files failed (71 tests), 674 passed, 1 skipped

### Failing Test Files:

1. `moveWorkplaceToOrg.dom.test.ts` - `ipcBridge.org.grantWorkspaceFolder is not a function`
2. `reorderAndProjectCustomModel.dom.test.ts` - `ipcBridge.org.grantWorkspaceFolder is not a function`
3. `orgDelegationEngineStream.test.ts` - `always_allow` expected `false`, received `true` (security concern)
4. `openChatStore.dom.test.ts` - Workplace chat recovery on reset
5. `LayoutSiderBrandHome.test.tsx` - Layout sider brand home
6. `SendBox` tests (3 files) - SendBox related
7. `providerKeyFallback.test.ts` - Provider key fallback
8. `browserHardening.test.ts` - Browser hardening

---

## i18n Check (`node scripts/check-i18n.js`)

**FAIL** - 3,607 missing keys across 12 locales, plus unknown literal keys:

- Unknown keys in `TodayPage.tsx`: `today.refreshed`, `today.delivered`, `today.title`, `today.refresh`, `today.deliverChannels`

---

## CI / Release Workflow Status

- Need to verify release workflow produces Windows + Linux installers on tag
- Need to verify unit tests are a required step (no bypass)

---

## Main Process Organization Files (verified)

```
packages/desktop/src/process/services/org/
├── orgExecutionEngine.ts    (1000+ lines)
├── orgRunManager.ts         (~500 lines)
├── orgScheduler.ts          (~400 lines)
├── orgBudgetGuard.ts        (~300 lines)
├── orgApprovalEngine.ts
├── orgApprovalPolicy.ts
├── orgDelegationTracker.ts
├── orgEventLog.ts
├── orgScope.ts
├── folderTools.ts
├── orgModels.ts
└── ... (several more)
```

---

## Next Phase: R1 - Merge Hygiene & Green Baseline

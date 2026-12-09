# Security Review — Phase 6

Date: 2026-12-09. Scope: Electron hardening + Organization security guarantees.

## Electron Hardening (main window)

| Check                          | Status  | Evidence                                       |
| ------------------------------ | ------- | ---------------------------------------------- |
| contextIsolation: true         | PASS    | `packages/desktop/src/index.ts` webPreferences |
| nodeIntegration: false         | PASS    | `packages/desktop/src/index.ts` webPreferences |
| sandbox: true                  | PASS    | `packages/desktop/src/index.ts` webPreferences |
| webSecurity: true              | PASS    | `packages/desktop/src/index.ts` webPreferences |
| preload via contextBridge      | PASS    | `packages/desktop/src/preload/main.ts`         |
| navigation/new-window blocking | PARTIAL | needs allowlist review (follow-up)             |
| CSP                            | PARTIAL | needs header audit (follow-up)                 |

## Organization Security Guarantees

Source of truth: `packages/desktop/src/renderer/pages/organization/SECURITY.md`.

| Guarantee                                           | Status | Test evidence                                                          |
| --------------------------------------------------- | ------ | ---------------------------------------------------------------------- |
| Main process sole authority                         | PASS   | `tests/unit/process/orgScope.test.ts`                                  |
| Approval tokens single-use, 60s expiry              | PASS   | `tests/unit/process/orgApproval.test.ts` (new)                         |
| Path guards / realpath canonicalization             | PASS   | `tests/unit/process/orgPathGuard.test.ts`                              |
| Symlink escape refusal                              | PASS   | `tests/unit/process/orgFileAndStorageLimits.test.ts`                   |
| TOCTOU parent realpath check                        | PASS   | `tests/unit/process/orgFileAndStorageLimits.test.ts`                   |
| Env scrubbing in shell                              | PASS   | `tests/unit/process/orgShellHardening.test.ts`                         |
| Output capping 1MB                                  | PASS   | `tests/unit/process/orgFileAndStorageLimits.test.ts`                   |
| Process tree kill on timeout                        | PASS   | `tests/unit/process/orgShellHardening.test.ts`                         |
| Prompt-injection delimiters neutralized             | PASS   | `tests/unit/renderer/organization/orgPromptInjectionAndSafety.test.ts` |
| MAX_DELEGATION_DEPTH (6) enforced                   | PASS   | `tests/unit/process/orgExecutionEngine.test.ts`                        |
| Runaway caps (10 tool calls/turn, 20 projects/turn) | PASS   | `tests/unit/process/orgExecution.test.ts`                              |

> All security tests pass locally. Pre-existing failures in the broader suite are environment-related (`better-sqlite3` unsupported in Bun on Windows, missing `window` for DOM tests) and unrelated to security guarantees.

## Dependency / Supply Chain

- Dependabot/Renovate: TODO
- bun audit in CI: TODO
- SBOM on release: TODO

## Follow-ups

- Add CSP header and navigation allowlist tests.
- Add dependency audit to CI.

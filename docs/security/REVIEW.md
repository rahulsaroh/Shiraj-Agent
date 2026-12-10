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

## Round 2 verification

Date 2026-12-10. The focused security run passed 63 tests across seven files. The broader Organization, settings, scheduler, and security run passed 107 tests across 11 files. The rows below distinguish test assertions from source inspection.

| Guarantee                                                                    | Result                             | Evidence                                                                                                                                                          |
| ---------------------------------------------------------------------------- | ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Path traversal and symlink handling                                          | PASS, automated                    | `orgFolderTools.test.ts`, `orgFileAndStorageLimits.test.ts`, `orgShellHardening.test.ts`.                                                                         |
| Approval binding, expiry, and reuse                                          | PASS, automated                    | `orgApproval.test.ts` rejects a wrong command, cwd, file path, expired token, and reused token. `orgRemoteApproval.test.ts` exercises remote approval boundaries. |
| Child environment restrictions                                               | PASS, automated                    | `orgShellHardening.test.ts` checks the child environment and token requirements.                                                                                  |
| Prompt delimiter handling                                                    | PASS, automated                    | `orgPromptInjectionAndSafety.test.ts`.                                                                                                                            |
| Main-window isolation, sandbox, and Node integration                         | PASS, source                       | Electron window creation in `packages/desktop/src/index.ts` sets `contextIsolation: true`, `sandbox: true`, and `nodeIntegration: false`.                         |
| Browser hardening                                                            | PASS, automated for existing cases | `browserHardening.test.ts`. A complete CSP, window-open, navigation, and protocol-handler audit remains open.                                                     |
| Native mobile revocation                                                     | PARTIAL                            | `orgMobilePush.test.ts` verifies token removal. The phone-to-desktop flow after revocation remains unverified.                                                    |
| Write-time race, network/process failure recovery, and corrupt conversations | OPEN                               | These acceptance checks require deterministic race and restart tests. Existing unit tests cover some guardrails.                                                  |

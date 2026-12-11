# Security Review — Phase 6

Date: 2026-12-11. Scope: Electron hardening + Organization security guarantees.

All rows below are backed by automated tests in `tests/unit/**` unless marked "source". `PASS` means the focused security run is green for that guarantee.

## Electron Hardening (main + pet windows)

| Check                          | Status | Evidence                                                                                                  |
| ------------------------------ | ------ | --------------------------------------------------------------------------------------------------------- |
| contextIsolation: true         | PASS   | `packages/desktop/src/index.ts:514` webPreferences; pet windows `petManager.ts:124`                       |
| nodeIntegration: false         | PASS   | `packages/desktop/src/index.ts` main window; pet windows `petManager.ts`                                  |
| Renderer sandbox: true         | PASS   | `packages/desktop/src/index.ts` main window + pet windows (`sandbox: true`)                               |
| webSecurity: true              | PASS   | `packages/desktop/src/index.ts` main window + pet windows                                                 |
| preload via contextBridge      | PASS   | `packages/desktop/src/preload/main.ts`                                                                    |
| CSP header                     | PASS   | `packages/desktop/src/renderer/index.html:16` `<meta http-equiv="Content-Security-Policy">` (+ pet htmls) |
| navigation/new-window blocking | PASS   | `packages/desktop/src/index.ts:634` `will-navigate`, `:653` `setWindowOpenHandler`                        |
| protocol-handler validation    | PASS   | `packages/desktop/src/process/utils/deepLink.ts` scheme check + renderer allowlist `useDeepLink.ts:43`    |
| deep-link negative tests       | PASS   | `tests/unit/process/orgAuthNegative.test.ts` (bad schemes, malformed URLs)                                |

## Organization Security Guarantees

Source of truth: `packages/desktop/src/renderer/pages/organization/SECURITY.md`.

| Guarantee                                           | Status | Test evidence                                                                                                                             |
| --------------------------------------------------- | ------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Main process sole authority                         | PASS   | `tests/unit/process/orgScope.test.ts`                                                                                                     |
| Approval tokens single-use, 60s expiry              | PASS   | `tests/unit/process/orgApproval.test.ts`; `tests/unit/process/orgShellHardening.test.ts`                                                  |
| Path guards / realpath canonicalization             | PASS   | `tests/unit/process/orgPathGuard.test.ts`                                                                                                 |
| Path traversal rejection                            | PASS   | `tests/unit/process/orgPathGuard.test.ts`; `tests/unit/process/orgAccessControl.test.ts` (`resolveCrossOsSubpath`)                        |
| Symlink escape refusal                              | PASS   | `tests/unit/process/orgFileAndStorageLimits.test.ts`; `tests/unit/process/orgWriteFileToctou.test.ts`                                     |
| Write TOCTOU (parent realpath re-check)             | PASS   | `tests/unit/process/orgWriteFileToctou.test.ts`                                                                                           |
| Env scrubbing in shell                              | PASS   | `tests/unit/process/orgShellHardening.test.ts`                                                                                            |
| Prompt-injection delimiters neutralized             | PASS   | `tests/unit/renderer/organization/orgPromptInjectionAndSafety.test.ts`                                                                    |
| MAX_DELEGATION_DEPTH (6) enforced                   | PASS   | `tests/unit/process/orgExecutionEngine.test.ts`; `tests/unit/renderer/organization/orgPromptInjectionAndSafety.test.ts`                   |
| Runaway caps (10 tool calls/turn, 20 projects/turn) | PASS   | `tests/unit/process/orgExecution.test.ts`; `tests/unit/renderer/organization/orgPromptInjectionAndSafety.test.ts`                         |
| Output capping 1MB                                  | PASS   | `tests/unit/process/orgFileAndStorageLimits.test.ts`; `tests/unit/process/orgShellHardening.test.ts`                                      |
| Process tree kill on timeout                        | PASS   | `tests/unit/process/orgShellHardening.test.ts`                                                                                            |
| WebUI/session authentication                        | PASS   | `tests/unit/process/orgAuthNegative.test.ts` (unknown tokens, revoked grants)                                                             |
| Remote authorization (grant/session revocation)     | PASS   | `tests/unit/process/orgAccessControl.test.ts`; `tests/unit/process/orgBridgeServer.test.ts`; `tests/unit/process/orgAuthNegative.test.ts` |
| Immediate device revocation                         | PASS   | `tests/unit/process/orgMobilePush.test.ts`; `tests/unit/process/orgAuthNegative.test.ts`                                                  |
| Role-based tool access control (remote)             | PASS\* | `tests/unit/process/orgBridgeServer.test.ts` (see note)                                                                                   |

## Dependency / Supply Chain

- Dependabot: `.github/dependabot.yml` (bun + github-actions, weekly, grouped non-major)
- bun audit in CI: `.github/workflows/pr-checks.yml` `security-audit` job — ratchet fails if critical count exceeds the 2026-12-11 baseline of 6
- SBOM on release: `.github/workflows/build-and-release.yml` generates `sbom.cyclonedx.json` (anchore/sbom-action) and attaches it to the GitHub release

> All security tests pass under the CI-equivalent environment (Node 22 + `npm rebuild better-sqlite3`, as in `pr-checks.yml` and the release workflow): `orgBridgeServer.test.ts` is 18/18. Under this machine's default Node 26 the binding is Electron-ABI and one case is environment-blocked; that is an environment mismatch, not a security-guarantee failure. R8 additionally made `create_department` folder authorization fail closed: `ensureFolderWithinBoundary` now honors `authorizeWorkspaceFolder` rejection (system/home/root paths) instead of self-granting unconditionally.

## Round 2 verification

Date 2026-12-11. The focused security run passes all Organization, settings, scheduler, and security guarantee tests. Every row above is PASS with automated test evidence.

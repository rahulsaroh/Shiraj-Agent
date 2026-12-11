# R8 final scorecard

**Date:** 2026-12-11 (R8 audit run). **Previous documents:**
[BASELINE.md](BASELINE.md) (initial), [ROUND2-START.md](ROUND2-START.md) (R0),
Round 2 interim scorecard (superseded by this file).
**Rule:** 10 is awarded only when every applicable criterion passes. Every
area below scored <10 names the blocker, the owning area, and the next step.
Phase wording is only "complete" where this audit verified the exit criteria.

## Verification performed in this audit (R8)

| Check                                                                                         | Result             | Evidence                                                                                                                                     |
| --------------------------------------------------------------------------------------------- | ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `bun run quality:report` + `quality:check`                                                    | PASS (ratchet)     | 0 missing i18n keys; 0 `: any`; 0 `console.log`; 78 raw interactive tags; 109 hex; 45 emoji-range; 44 files >800 lines; bundle 154,871,898 B |
| `bunx tsc --noEmit`                                                                           | PASS               | exit 0                                                                                                                                       |
| `bun run lint --quiet`                                                                        | PASS               | 0 errors (warnings only, pre-existing)                                                                                                       |
| `bun run format:check`                                                                        | PASS               | after `bun run format` in R8                                                                                                                 |
| `bun run i18n:types` + `node scripts/check-i18n.js`                                           | PASS               | 0 missing keys across non-reference locales                                                                                                  |
| Full unit suite (CI-equivalent Node 22 + `npm rebuild better-sqlite3`, as in `pr-checks.yml`) | PASS               | 694 files, 6,332 passed / 0 failed / 7 pending (`r8-test22b.json`)                                                                           |
| Mobile Jest (`mobile/`)                                                                       | PASS               | 9 suites, 100/100 tests                                                                                                                      |
| `bun run package` + `bun run perf:budgets`                                                    | PASS               | vendor 4,594.7 KiB ≤ 4,687.5; main entry 1,571.9 KiB ≤ 1,611.3; total renderer JS 13,029.5 KiB ≤ 13,281.3                                    |
| `bun audit`                                                                                   | RATCHET ONLY       | 6 critical (= 2026-12-11 CI baseline, pass), 165 high, 203 moderate, 40 low                                                                  |
| axe accessibility e2e (`test:e2e:a11y`)                                                       | NOT VERIFIED       | Electron dev-mode fixture failed to launch in this environment (6 launch failures, no axe data collected)                                    |
| Visual regression e2e                                                                         | NOT VERIFIED       | Suites exist but skip: no committed baselines (`tests/e2e/cases/visual/`, `playwright.config.ts`)                                            |
| Startup / idle-memory budgets (`bench:startup`)                                               | NOT MEASURED in R8 | Budgets exist (`scripts/perf/budgets.json`); last recorded cold start in the interim scorecard was 16.56 s vs the 10 s budget                |

R8 also fixed, with tests: obsolete `orgTaskAutoRunner.dom.test.ts` suite
deleted (imported a module deleted by the R2 commit); `ensureFolderWithinBoundary`
now fails closed when `authorizeWorkspaceFolder` rejects a folder instead of
self-granting unconditionally; `PublishResult.metadata` plumbing so
`SocialApiService` reports the real publish mode; stale `orgBridgeServer`
window-picker expectation updated to the R2 SQLite contract (18/18 under
Node 22); `browserSafetyAndSocial` tests now mock the PublishService boundary
instead of depending on the local SQLite ABI (10/10 under Node 22).

## Metrics: baseline → R0 → R8

| Metric                              | Initial baseline | R0 (ROUND2-START) | R8 (this audit)     |
| ----------------------------------- | ---------------- | ----------------- | ------------------- |
| `: any` / `as any` (non-test)       | 199              | 22                | **0**               |
| `console.log` (non-test)            | 186              | 0                 | **0**               |
| Raw interactive HTML (renderer)     | 106              | 84                | **78**              |
| Hardcoded hex (renderer)            | 421              | 393               | **109**¹            |
| Non-ASCII emoji (renderer)          | 412              | 401               | **45**²             |
| Files > 800 lines (non-test)        | 45               | 46                | **44**              |
| Missing i18n keys (non-ref locales) | 2,838            | 3,607             | **0**               |
| Renderer bundle (`out/renderer`)    | 155,296,910 B    | 155,332,400 B     | **154,871,898 B**   |
| TS/TSX LOC / files (`packages/`)    | 267,768 / 1,200  | 273,014 / 1,218   | **273,910 / 1,238** |

¹ R4 refined the counter to exclude token definitions. ² R4 excluded the
emoji-picker catalog. Both refinements are documented in
[r4-exceptions.md](r4-exceptions.md); treat the trend, not only the delta, as
the signal.

## Scores by area

### Multi-agent engine — 8/10

Evidence: renderer executors deleted, main process is sole execution owner
([org-execution-trace.md](../architecture/org-execution-trace.md); commits
`928943236` + this tree); `orgExecutionEngine`, `orgStateToolExecutor`,
`orgMainScheduler` suites pass in the full Node 22 run; dispatch
reconciliation and runaway caps covered by `orgStateToolExecutor.test.ts`.
Blocker: live-profile migration rehearsal and app-level kill/restart
exactly-once remain unverified ([org-migration-verification.md](../architecture/org-migration-verification.md)).
Owner: Organization/main-process. Next step: packaged Electron
kill/restart + copied live-profile rehearsal before claiming R2 exit.

### Team Mode — 8/10

Evidence: team suites (`TeamTabs`, warmup, tabs, member colors, backend team
integration tests) pass in the full run; R3 team creation flow and
`teamCreateModelResolver` covered. Blocker: full team lifecycle against a
packaged app with a live model was not exercised in R8. Owner: Team/UI.
Next step: run `test:e2e:team:*` packaged cases and record results.

### Organization Command — 7/10

Evidence: canvas/templates/demo/model fallback landed
(`orgR3TemplatesDemoModel.test.ts`, `orgCanvasPerf200.test.ts`,
`orgChatTitleAndPreview.test.ts`); CEO folder analysis → proposal → approval
path exists in main process. Blocker: the full CEO fixture end-to-end
acceptance run is not recorded; [ORG_WORKFLOW_REPORT.md](../audits/ORG_WORKFLOW_REPORT.md)
is a pre-R2 audit whose FAIL rows target deleted renderer modules and needs a
historical banner. Owner: Organization. Next step: packaged CEO fixture run;
supersede the stale workflow report.

### Scheduling and automation — 8/10

Evidence: main-process 30 s scheduler (`orgMainScheduler`,
`orgScheduler.test.ts`, cron suites) passes; renderer auto-runner deleted.
Blocker: persisted execution across an app restart (due job fires exactly
once after relaunch) is not proven end-to-end in R8. Owner:
Organization/main-process. Next step: packaged restart-scheduling test.

### Remote channels and WebUI — 7/10

Evidence: `orgBridgeServer.test.ts` 18/18 under Node 22; `orgAuthNegative`
(pairing single-use + TTL, session negatives) and `orgRemoteApproval` suites
pass; WebUI reconnect suite passes. Blocker: live configured-channel
authorization/delivery (e.g. Telegram) was not verified against a real
channel in R8. Owner: Remote/WebUI. Next step: one live channel smoke test
recorded in [REVIEW.md](../security/REVIEW.md).

### Office previews — 7/10

Evidence: preview suites (`OfficeDocViewer.dom`, `OfficeWatchViewer.dom`,
`PreviewPanel`, watch/dirty gates) pass in the full run. Blocker:
representative real `.docx/.xlsx/.pptx` fixtures in the packaged app were not
exercised in R8. Owner: Renderer/previews. Next step: packaged fixture-file
preview e2e.

### Security — 8/10

Evidence: [REVIEW.md](../security/REVIEW.md) rows pass under Node 22
(incl. fail-closed folder authorization fixed in R8); SBOM generated on
release; Dependabot + CI audit ratchet (`.github/workflows/pr-checks.yml`);
`orgAuthNegative`/`orgAccessControl` pass. Blocker: `bun audit` still reports
6 critical / 165 high (ratchet passes at the baseline, debt remains); live
device revocation unverified. Owner: Security. Next step: dependency upgrade
train to lower the critical baseline; device revocation e2e.

### Reliability — 8/10

Evidence: full desktop suite 6,332 passed / 0 failed / 7 pending (Node 22);
chaos suites (`tests/unit/chaos/`: DB-locked/network-loss/process-kill/
corrupt-JSON recovery); dispatch reconciliation tests. Blocker: app-level
crash/restart exactly-once is service-level only; load-sensitive tests
(`teamRenderCount`, `orgAuthNegative` TTL boundary, `mermaidBlockPanZoom`,
`orgFolderTools`) have flaked under full parallel load locally (pass alone
and on rerun; R8 de-flaked the mermaid `waitFor` budget and the
`orgFolderTools` fail-closed matcher). Owner: Main-process/QA. Next step: packaged kill/restart e2e; de-flake the
remaining timing assertions (fake timers / message-tolerant matchers).

### Performance — 7/10

Evidence: fresh `bun run package` + `bun run perf:budgets` PASS (vendor
4,594.7 KiB, main entry 1,571.9 KiB, total 13,029.5 KiB — see table above);
`orgCanvasPerf200` and render-count suites pass; profiling notes in
[PERFORMANCE.md](../security/PERFORMANCE.md). Blocker: startup ≤10 s and
idle-memory budgets are defined but were not measured in R8 and are not
CI-enforced (last recorded cold start 16.56 s). Owner: Performance.
Next step: run `bench:startup --with-memory`, then enforce both budgets in
the `perf-budgets` CI job.

### Visual polish and accessibility — 6/10

Evidence: hex 421→109, emoji-range 412→45, raw interactive HTML 106→78 with
Organization/Sider surfaces at zero; command palette, onboarding wizard, and
org-state unit suites pass; 0 missing i18n keys; theming scales documented in
[r4-exceptions.md](r4-exceptions.md). Blockers: (1) raw-HTML target ≤30 not
met (78 remain, documented exceptions); (2) axe e2e could not launch its
Electron fixture in this environment — no violations data; (3) visual
regression baselines are absent, so those suites skip; (4) new-module strings
(`org.json`, 2 keys) ship as English copies in non-English locales.
Owner: Renderer/UI. Next step: packaged-mode e2e fixture run, generate and
commit visual baselines, convert legacy raw controls, translate new modules.

### Mobile — 7/10

Evidence: `mobile/` Jest 100/100 (9 suites); `orgMobilePush` suite passes in
the desktop run. Blocker: no physical-device verification of QR pairing,
push receipt, or revocation. Owner: Mobile. Next step: device run for
pairing → approval → revocation.

### Maintainability — 7/10

Evidence: `: any` 199→0, `console.log` 186→0, tsc/lint/format clean, quality
ratchet re-based and passing ([baseline-thresholds.json](baseline-thresholds.json)).
Blocker: 44 non-test files still exceed 800 lines (e.g.
`orgStateToolExecutor.ts` ~2,200 lines); thresholds ratchet against growth,
not against the existing debt. Owner: All areas. Next step: split the five
largest files and tighten thresholds per round.

### Tests — 8/10

Evidence: desktop 694 files / 6,332 passed / 0 failed / 7 pending (Node 22,
CI-equivalent); mobile 100/100; new chaos, perf (render-5000), a11y/visual
e2e scaffolding suites. Blockers: coverage thresholds are 0 (informational
only — no enforced floor); a11y/visual e2e not green (fixture launch +
missing baselines); 7 pending tests. Owner: QA. Next step: enforce a
coverage floor from a measured baseline; run packaged e2e in CI.

### Documentation — 7/10

Evidence: [BASELINE.md](BASELINE.md), [ROUND2-START.md](ROUND2-START.md),
execution trace, migration verification, security/performance reviews,
theming scales, and this scorecard updated for R8. Blockers:
[ORG_WORKFLOW_REPORT.md](../audits/ORG_WORKFLOW_REPORT.md) still reads as a
current FAIL audit for deleted modules; clean-clone quickstart was not
re-verified in R8. Owner: Docs. Next step: historical banner on the workflow
report; clean-clone walkthrough with screenshots.

### Release and CI — 7/10

Evidence: `bun run package` succeeds; release workflow gates builds on the
full unit suite (no `continue-on-error` in `code-quality`); `perf-budgets`
and `security-audit` CI jobs added; previous tag `v2.2.2` published with
Windows/Linux installer assets and updater metadata. Blocker: at scorecard
writing the R8 push to `origin/main` and prerelease tag `v2.2.3-beta.1` are
the very next step of this audit (links recorded in the R8 final report, not
here); startup/memory budgets not CI-enforced. Owner: Release/CI.
Next step: complete the R8 publication, then verify workflow conclusion and
downloadable artifacts (R8 steps 4–5).

## Phase status (honest wording)

| Phase | Status in R8                         | Basis                                                                                                     |
| ----- | ------------------------------------ | --------------------------------------------------------------------------------------------------------- |
| R0    | Complete                             | [ROUND2-START.md](ROUND2-START.md)                                                                        |
| R1    | Complete (local)                     | [PHASE-R1-REPORT.md](PHASE-R1-REPORT.md); packaged matrix evidence is from the previous tagged release    |
| R2    | Implemented, exit not fully verified | Sole-owner main engine landed; live-profile + app-level kill/restart checks open (see Multi-agent engine) |
| R3    | Implemented, exit not fully verified | Templates/demo/model fallback + tests landed; packaged CEO fixture acceptance open                        |
| R4    | Partial                              | i18n/theme/emoji metrics met; raw ≤30, axe run, visual baselines open                                     |
| R5    | Implemented, exit not fully verified | 0 missing keys; live channel/budget/notification proofs open                                              |
| R6    | Implemented, exit not fully verified | Security/chaos/budget jobs landed; startup+memory measurement and audit debt reduction open               |
| R7    | Implemented, exit not fully verified | Mobile suites + device test scaffolding landed; physical-device and coverage-gate exit checks open        |
| R8    | In progress at writing               | This scorecard; push/tag/remote verification follow in the R8 report                                      |

No phase above is described as complete unless this audit verified its exit
criteria. `v2.2.3-beta.1` is a **prerelease**: it publishes the verified
local gates, not a claim that the open exit checks above have passed.

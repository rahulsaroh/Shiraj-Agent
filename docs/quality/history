# Shiraj Agent — Phase-Wise Improvement Prompt (Target: 10/10 in every area)

## How to use this file

1. Paste **Section A (Master Brief)** and **Phase 0** into your coding agent (Antigravity / Claude Code) first.
2. When Phase 0 is reported done, paste **one phase at a time**. Do not paste everything at once; agents degrade on huge prompts.
3. After each phase, require the **Phase Report** (format in Section A) before moving on.
4. Phase 9 re-scores the app with evidence, so the 10/10 claim is measured, not assumed.

"10/10" is defined below as **measurable exit criteria**. Where something cannot reach 10 (for example, upstream engine code you do not own), the criteria describe the best achievable bar.

---

# SECTION A — MASTER BRIEF (paste first, every session)

You are a senior staff engineer improving **Shiraj Agent** (v2.2.2), an Electron + React 19 + Bun desktop/WebUI multi-agent workplace. It is a fork of AionUi (Apache-2.0) with an added **Organization Command** feature (Root CEO, departments, teams, projects, org canvas, command center). There is also an Expo mobile companion in `mobile/`.

## Ground rules (non-negotiable)

1. **Read before writing.** Read `AGENTS.md`, `CONTRIBUTING.md`, `docs/architecture/overview.md`, `packages/desktop/src/renderer/pages/organization/SECURITY.md`, `docs/DEEP_APP_AUDIT.md`, `docs/ENHANCEMENT_REPORT.md`, `ORG_WORKFLOW_REPORT.md` and `Future Plans/*` before changing anything.
2. **Follow AGENTS.md exactly:** Arco components only (no raw `<button>`, `<input>`, `<select>`), `@icon-park/react` icons, UnoCSS utilities or CSS Modules, semantic color tokens (no hardcoded hex), strict TypeScript with no `any`, `type` over `interface`, path aliases, i18n keys for every user-facing string (13 locales live in `packages/desktop/src/renderer/services/i18n/locales/`), and no more than ~10 direct children per directory.
3. **Two process types, never mixed.** Main (`packages/desktop/src/process/`) has no DOM. Renderer (`.../renderer/`) has no Node APIs. Cross-process calls go through the IPC bridge (`preload/`, `common/adapter/ipcBridge.ts`).
4. **Never weaken security.** Every guarantee in `SECURITY.md` must still hold after your changes (main process is the sole trusted authority, approval tokens are single-use, path guards, sandboxed shell env, prompt-injection wrapping, runaway caps). Any change touching these gets a test proving the guarantee still holds.
5. **No big-bang rewrites.** Small, reversible commits (one logical change each). Keep the app buildable and tests green after every commit.
6. **Backward compatibility for user data.** Do not rename storage keys (`aionui:org-*`, `aionui:org-ui`, SQLite tables, IPC channel names) without a versioned migration and a rollback path. Rebrand user-visible strings first and internal identifiers last, only with migrations.
7. **Do not invent.** If a file, command or behavior is not in the repo, say so and ask. Discover real commands from `package.json` and `justfile` (do not assume them).
8. **Evidence over claims.** Every "done" must cite a command output, test name or screenshot path.

## Definition of Done for every task

- `tsc` clean, lint clean (oxlint), format clean (oxfmt/prettier per repo config).
- Existing tests pass; new tests added for changed behavior (project target: ≥ 80% coverage; org code must meet ≥ 85%).
- New strings have i18n keys in all locale files (placeholders in non-English locales are acceptable only if the repo's i18n skill allows it; follow `.claude/skills/i18n/SKILL.md`).
- Dark and light theme both checked.
- Docs updated if behavior changed.

## Phase Report format (output after each phase)

```
PHASE N REPORT
- Commits: <hash + one-line message each>
- Files changed: <count, key files>
- Exit criteria: <each criterion → PASS/FAIL + evidence>
- Metrics before → after: <see metric table in Phase 0>
- Risks / follow-ups: <honest list>
- Not done / deferred: <honest list>
```

---

# PHASE 0 — Baseline, Metrics & Safety Net

**Goal:** Know the exact starting point so every later claim is measurable.

**Tasks**

1. Create branch `improve/10-out-of-10`. Run install, typecheck, lint, unit tests, and (if feasible) the e2e smoke suite. Record all failures that exist **before** you touch anything.
2. Produce `docs/quality/BASELINE.md` with a metric table. Compute each metric with a script (save scripts in `scripts/quality/`):
   - Total TS/TSX LOC; count of files > 800 lines (list them)
   - Count of `: any` / `as any`
   - Count of `console.log` outside tests
   - Count of raw interactive HTML elements (`<button`, `<input>`, `<select`, `<textarea`) in renderer
   - Count of hardcoded hex colors in `.tsx`/`.css` under renderer
   - Count of non-ASCII emoji used as UI icons in renderer
   - Unit test count, org test count, coverage % (overall and for `renderer/pages/organization` + `process/services/org`)
   - Files that still contain `AionUi` vs `Shiraj` (user-visible vs internal)
   - Number of i18n keys missing per locale
   - Cold-start time and renderer bundle size (use the repo's build tooling)
3. Add a `bun run quality:report` (or equivalent script) that regenerates this table. Later phases compare against it.
4. Add a CI job (or extend the existing workflow in `.github/`) that runs the report and fails if **any** metric regresses versus the committed baseline thresholds (ratchet).

**Exit criteria:** BASELINE.md committed; report script works; ratchet CI in place; list of pre-existing failures documented.

---

# PHASE 1 — Repo Hygiene, Branding & Licensing (Target: Maintainability 10/10 foundation)

**Goal:** A clean, honest, professional repository.

**Tasks**

1. **Delete junk:** `fix.ps1`, `fix_import.ps1` (broken one-off patch scripts). Check `start-aionui.cmd/.ps1` and `Makefile`; rename or remove if they reference missing files (`start-aionui.bat` may not exist).
2. **Remove machine-specific paths** from all docs and plans (for example `C:\Users\...`, `E:\Rahul\...`, `file:///e:/...`). Replace with repo-relative paths. Move `ORG_WORKFLOW_REPORT.md`, `Future Plans/`, `DEEP_APP_AUDIT.md` and `ENHANCEMENT_REPORT.md` under `docs/` with a short index in `docs/README.md`. Mark stale reports with a "Status: superseded by <doc>" header rather than deleting history.
3. **Licensing/attribution:** keep `LICENSE` and any upstream NOTICE/copyright headers intact (Apache-2.0). Add an "Acknowledgements / Built on AionUi" section to `readme.md` linking the upstream project and stating what is Shiraj-original (Organization Command, etc.). Add a `NOTICE` file if missing.
4. **Staged rebranding plan** (write `docs/branding-migration.md`, then execute only stage 1 and 2):
   - Stage 1: user-visible strings, window titles, app name, installer names, README, i18n values.
   - Stage 2: docs, comments, log prefixes.
   - Stage 3 (deferred, needs migrations): storage keys, IPC channels, DB names, protocol handlers. Do not execute without a migration plan and my explicit approval.
5. **Logging:** introduce (or reuse, if one exists) a single logger utility with levels; replace all non-test `console.log` with it. Keep `console.warn/error` only where the repo convention allows. Add an lint rule forbidding `console.log`.
6. **Type safety:** eliminate every `any`/`as any` in non-test code, prioritizing `process/` and `common/` first. Use `unknown` + type guards or proper types. Enable the strictest oxlint rule available for `no-explicit-any` as an error, and add the ratchet.
7. Confirm `.gitignore` covers build artifacts and local agent folders; confirm no secrets in repo (run a secret scanner such as gitleaks in CI).

**Exit criteria:** zero `any` in non-test code; zero `console.log` in non-test code; zero machine-specific paths; README has upstream credit; secret scan in CI passes; BASELINE metrics improved and ratcheted.

---

# PHASE 2 — Architecture: Move Organization Orchestration to the Main Process (Target: Org reliability 10/10)

**Problem found in audit:** `orgDelegationEngine.ts` (~3.3k lines), `orgToolExecutor.ts` (~2.4k), `orgTaskAutoRunner.ts` and `useOrgStore.ts` (~3.8k) live in the **renderer** and persist through `localStorage` mirrored over IPC. Closing the window stops everything, which contradicts the "24/7 automation" promise.

**Goal:** The main process owns org state and execution. The renderer is a thin view that subscribes to state.

**Tasks**

1. **Design doc first** (`docs/architecture/org-main-process.md`): data flow diagram, IPC contract (commands vs. event stream), persistence schema, migration plan, failure modes. Get my approval before implementing.
2. **Persistence:** move org hierarchy, projects, tasks, conversations, and run state to SQLite in main (extend `process/services/database/`). Write a one-time, idempotent, versioned migration from `localStorage`/`org_state` keys with automatic backup and a rollback path. The renderer must never be the source of truth.
3. **Execution engine in main:** relocate delegation, tool execution and the task runner into `process/services/org/`. Preserve all `SECURITY.md` guarantees (they largely already live in main; keep them as the only enforcement point).
4. **IPC contract:** typed commands (`org.createDepartment`, `org.runDirective`, etc.) and a typed event stream (`org.stateChanged`, `org.runProgress`, `org.approvalRequested`). The renderer store becomes a read-model that applies events; no business logic in `useOrgStore`.
5. **Background execution:** runs continue when the window is closed (tray/background mode) with a clear user setting, plus keep-awake integration that already exists for cron.
6. **Resumability and idempotency:** every directive/task gets a stable ID; on crash or restart, in-flight runs are detected and either resumed or marked `interrupted` with a one-click "Resume". Duplicate delivery must not duplicate work.
7. **Enforce limits in code:** `MAX_DELEGATION_DEPTH` (6) must be enforced in the engine (the audit found it was defined but not enforced). Add the other runaway caps from `SECURITY.md` with tests.
8. **Split giant files** (`useOrgStore`, `orgDelegationEngine`, `OrgChatView`, `orgToolExecutor`, `OrganizationSiderContent`, `ipcBridge.ts`, `SendBox/index.tsx`, `migrations.ts`) so no file exceeds **800 lines** and each has a single responsibility. Pure refactors go in separate commits from behavior changes.

**Exit criteria:** closing the window does not stop a running org task (demonstrated by an integration test or recorded manual script); kill -9 mid-run then restart shows the run as resumable; no org business logic remains in `renderer/**/store` or `utils/orgDelegationEngine`; no file > 800 lines in the org area; all `SECURITY.md` guarantees have passing tests; migration tested with a real exported fixture.

---

# PHASE 3 — Make the Intended Workflow Real (Target: Organization feature 10/10)

**Goal:** Deliver the workflow I originally specified, end to end, working through the Root CEO chat.

**Intended workflow:** I give the Root CEO a master folder → it analyzes it and proposes departments → I approve → each department head analyzes its subfolder and creates one project per app/channel → each project has a project head I can chat with and its own team → one shared member pool (no duplicates; a department roster is the union of its projects' members) → tasks spanning departments can run in parallel → agents may run shell commands only inside their assigned folder → models come from Settings (connected accounts and custom models).

**Tasks**

1. **CEO folder analysis:** use the existing `scanFolder.ts` / `projectDiscovery.ts`. The CEO produces a **proposal** (departments, projects, suggested members) rendered with the existing `OrgProposalCard`. Nothing is created until I approve; support editing the proposal before approval.
2. **Chat-driven creation:** the Root CEO chat must actually create and modify departments, teams and projects via validated tool calls (the audit found "analyze my folders and suggest departments" did nothing). Each tool call is schema-validated and goes through main-process approval policy.
3. **Department heads and project heads** behave exactly like Workplace Team Mode leads: chatting with a lead lets me recruit members and delegate. Reuse Team Mode code paths instead of duplicating.
4. **Shared member pool:** one agent can serve multiple projects; roster views are derived, never duplicated. Show cross-department members in the bottom strip of the canvas (dashed connectors).
5. **Parallel cross-department execution** using the existing `parallelScheduler.ts`, with concurrency limits and per-agent locks so two agents never write the same file simultaneously.
6. **Remove the fake `runSimulation()`** ("Simulate CEO Delegation") or rename it to a clearly labeled **Demo mode** that never touches real data. Add a confirmation dialog to "Reset Default Org" that shows exactly what will be deleted and offers an export first.
7. **Templates:** one-click org templates for my real use cases: _YouTube Channel Factory_, _App Builder Studio_, _Digital Product Studio_, _Social Media Desk_, _Personal Life Coaches_. Templates create departments, roles and recommended skills; they never overwrite existing data.
8. **Models:** member/model pickers read from Settings providers (connected accounts and custom models) with capability badges and automatic fallback if a model is unavailable.

**Exit criteria:** an automated end-to-end test (fake ACP CLI from `tests/fixtures/fake-acp-cli`) that: gives the CEO a fixture folder → proposal appears → approve → departments/projects exist → a task is delegated and executes inside the project folder → a path-escape attempt is blocked. The "Not working" verdict from `ORG_WORKFLOW_REPORT.md` is re-run and updated to "Working" with evidence per step 1–6.

---

# PHASE 4 — Automation, Budgets, Notifications & Observability (Target: Automation 10/10)

**Goal:** Real organization-level automation with cost safety and full visibility.

**Tasks**

1. **Org scheduler in main:** replace the single `cronSchedule` object with a list of org jobs per department/project (cron with timezone, interval, one-time). Persist, run when the window is closed, handle missed runs on wake (configurable: run-once-on-resume or skip). Reuse the global cron engine rather than building a second one; make Org Automations a filtered view of it with an org-job type.
2. **Budget guardrails:** per-org, per-department and per-agent budgets with soft warning (80%) and **hard pause** (100%) enforced in main before a model call is made. Pause reason is visible and resumable. Cost ledger accuracy test using recorded token usage fixtures.
3. **Run history & timeline:** every run records who/what/when/tools/cost/result. UI: replayable timeline per task with filters, plus export (JSON/Markdown).
4. **Notification center:** approvals, failures, budget alerts, job completion, mentions. Deliver in-app, desktop notification, and via the existing channels (Telegram/Slack/Discord). Per-event opt-in settings.
5. **Today Digest:** make the digest org-aware (what each department did, spend, blocked items, pending approvals) and schedulable to a channel.
6. **Health dashboard:** single page showing runtimes, MCP servers (with latency), gateway, browser automation, scheduler, DB, disk, and last errors with remediation hints.

**Exit criteria:** an org job fires with the window closed (integration test with fake clock); budget hard-stop blocks the next model call (test); a failed run triggers a Telegram/Slack notification via a mock channel (test); health dashboard shows red/green for each subsystem with at least one remediation hint.

---

# PHASE 5 — Visual Design System & UX Polish (Target: Visual polish 10/10)

**Goal:** Enterprise-grade, consistent, accessible UI in light and dark.

**Tasks**

1. **Fix every AGENTS.md violation in the UI:** replace raw `<button>`/inputs with Arco components; replace emojis used as icons with `@icon-park/react`; replace hardcoded hex colors with semantic tokens (add missing tokens to `uno.config.ts` / CSS variables, never inline hex). Ratchet counts to zero.
2. **Implement `Future Plans/Sidebar Redesign Plan.md`:** segmented Workplace | Organization toggle; lightweight indented tree (no heavy card per department); clear Dept → Teams/Projects → Chats hierarchy; larger search with icon; calm "Talk to Root CEO" command bar with `Ctrl+K` hint (no rainbow gradients).
3. **Org canvas redesign** to match the reference "AI Organization Structure" image: CEO on top, departments, projects, teams, bottom strip of shared members with dashed connectors; **working members glow** (subtle, respects `prefers-reduced-motion`); minimap, zoom/fit controls, auto-layout, collapse/expand, keyboard navigation of nodes. Performance target: 60 fps panning with 200 nodes.
4. **Command palette (`Ctrl/Cmd+K`)** unifying navigation, slash commands, settings, recent chats, "Talk to CEO", "New task". Plus the **shortcuts cheat sheet** (`Ctrl/Cmd+/`).
5. **Onboarding wizard:** first-run flow (provider keys, default agent, theme, WebUI password, pick master folder → CEO proposal). Skippable and re-runnable from Settings.
6. **Empty states, skeletons and error states** on every page with one-click starter actions.
7. **Accessibility:** WCAG 2.2 AA: visible focus rings, ARIA labels on icon-only buttons, contrast ≥ 4.5:1 in both themes, full keyboard operability, screen-reader names on canvas nodes, reduced-motion support. Add automated axe checks to e2e.
8. **Visual regression tests:** Playwright screenshots (light/dark, 260 px sidebar and 400 px, canvas, command center, chat) stored under `tests/screenshots/` with a diff threshold in CI.
9. **Consistency pass:** one spacing scale, one radius scale, one elevation scale, one type scale documented in `docs/theming/`.

**Exit criteria:** raw-element, hardcoded-hex and emoji-icon counts are 0; axe reports 0 serious/critical violations on core pages; visual regression suite green; before/after screenshots committed in the phase report.

---

# PHASE 6 — Reliability, Performance & Security Hardening (Target: Reliability and Security 10/10)

**Tasks**

1. **Streaming resilience:** retry with exponential backoff and resume on agent stream interruption; idempotent send (client message ID + dedup); offline queue that flushes on reconnect; crash-safe draft persistence.
2. **Structured errors:** typed error codes with user-actionable remediation text; no raw stack traces in UI; error boundary per page with "copy diagnostics".
3. **Conversation integrity:** validate and auto-repair truncated/corrupt history on load; automatic backups (extend `autoBackupService`) with restore UI and a tested restore path.
4. **Performance budgets:** measure and enforce cold-start time, renderer bundle size, memory after 1 hour idle, and chat render time for 5,000 messages (virtualize lists). Fail CI on regression beyond agreed thresholds.
5. **Security review:** verify Electron hardening (`contextIsolation: true`, `nodeIntegration: false`, sandboxed renderer, restricted `webSecurity` use, CSP, navigation/new-window blocking, protocol handler validation) and document the results. Add tests for: path traversal, symlink escape, TOCTOU on writes, approval token reuse/expiry/binding, env scrubbing, prompt-injection delimiter neutralization, WebUI auth, and remote-channel authorization (who may command the agent via Telegram/Slack).
6. **Dependency and supply-chain hygiene:** enable Dependabot/Renovate, `bun audit` (or equivalent) in CI, lockfile integrity check, SBOM generation on release.
7. **Telemetry:** opt-in only, anonymized, documented in-app; includes a local-only mode.

**Exit criteria:** security test suite green and documented in `docs/security/REVIEW.md` with a pass/fail table; chaos tests (kill network mid-stream, kill process mid-run, corrupt a conversation file) all recover; performance budgets enforced in CI.

---

# PHASE 7 — Mobile Companion Parity (Target: Mobile 10/10 for its scope)

**Goal:** The phone is a real remote control for the organization.

**Tasks**

1. **Approvals inbox** on mobile: approve/deny risky commands and file reads with full context (command, directory, requesting agent), using the same single-use token flow as desktop.
2. **Org status:** departments, running tasks, spend vs. budget, blocked items, health summary.
3. **Create and monitor tasks:** send a directive to the Root CEO, view live progress and results.
4. **Push notifications** for approvals, failures, budget alerts (Expo notifications; the desktop sends via the existing remote server).
5. **Secure pairing:** QR-code pairing, per-device revocation, TLS or tunnel guidance in docs, short-lived session tokens.
6. **Offline-tolerant UI** with clear connection state, and i18n reuse from `mobile/src/i18n`.
7. Mobile tests: jest unit tests for services/hooks plus a basic e2e flow (pair → view status → approve).

**Exit criteria:** pair, approve a command and create a task entirely from the mobile app against a dev desktop instance (recorded steps + test); device revocation immediately blocks the device (test).

---

# PHASE 8 — Testing, CI/CD, Docs & Release (Target: Tests, Docs, Delivery 10/10)

**Tasks**

1. **Coverage:** overall ≥ 80%, `process/services/org` and `renderer/pages/organization` ≥ 85%, security-critical files (`orgApproval*`, `folderTools`, `orgScope`, `pathGuard`) ≥ 95% with mutation-style negative tests.
2. **E2E (Playwright):** golden paths: onboarding, CEO proposal → approve, delegated task, approval dialog, scheduled job, budget pause, remote channel message, theme switching, keyboard-only navigation.
3. **CI pipeline:** typecheck, lint, format, unit, integration, e2e (headless), coverage gate, bundle-size gate, secret scan, dependency audit, visual regression. All required on PRs. Preserve the Windows/Linux release workflow (commit `75a9979`).
4. **Docs:** user guide (Organization quick start with screenshots), architecture docs updated for the main-process org engine, security docs, troubleshooting, and a contributor "first PR" guide. README refreshed with real screenshots and an honest feature matrix.
5. **Release hygiene:** semantic versioning, generated CHANGELOG, signed installers where possible, auto-update channel, rollback instructions, migration notes per release.

**Exit criteria:** CI green from a clean clone using only documented commands; a tagged pre-release builds installers for all supported platforms; docs reviewed by following the quick start from scratch.

---

# PHASE 9 — Independent Re-Audit & Scorecard

**Goal:** Prove (or honestly disprove) 10/10 per area.

**Tasks**

1. Re-run the Phase 0 metric report and compare with BASELINE.md.
2. Re-run the Organization QA workflow (steps 1–6) from `ORG_WORKFLOW_REPORT.md` and update it with evidence.
3. Produce `docs/quality/SCORECARD.md` scoring each area 0–10 **with evidence links** (command output, test names, screenshots). Areas: Multi-agent engine, Team Mode, Organization Command, Scheduled tasks and automation, Remote channels/WebUI, Office previews, Security, Reliability, Performance, Visual polish and accessibility, Mobile, Code maintainability, Tests, Docs, Release/CI.
4. For any area below 10, list exactly what blocks it, whether it is within our control (versus upstream), and a concrete next step. **Do not inflate scores.** A score of 10 requires every exit criterion for that area to be PASS with evidence.

**Exit criteria:** SCORECARD.md committed; every score justified; remaining gaps tracked as issues.

---

# Appendix — Reusable follow-up prompts

**If the agent drifts or over-reaches:**
"Stop. Re-read Section A ground rules. List which rule you were about to violate, revert any uncommitted unrelated changes, and continue only with the current phase's tasks."

**If tests break:**
"Do not delete or weaken tests. Identify whether the test or the code is wrong, explain with evidence, fix the root cause, and add a regression test."

**Before any destructive or risky step (migration, rename, deletion):**
"Show me the plan, the rollback procedure and the exact files affected. Wait for my approval before executing."

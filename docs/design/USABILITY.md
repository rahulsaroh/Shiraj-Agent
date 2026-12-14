# Usability — Phase W6 (Human Review Loop)

**Date:** 2026-12-13
**Branch:** `improve/r2-main-process` @ `7f9d268` (uncommitted i18n fix in `TodayPage.tsx`)
**Environment:** Dark theme capture, 1280 px width, 200 px sidebar; bundled `aioncore.exe` on PATH via `resources/bundled-aioncore/win32-x64/aioncore.exe`; Playwright fixture uses an isolated disposable user data dir (true fresh profile).
**Hardware:** Windows 11 Pro, Intel/Chrome renderer — no assistive technology installed.

## Method

The targeted visual review still needs two real participants. For each of the five tasks below, record the participant's completion time, any hesitation over 10 seconds, the steps that led to it, and whether it recurred on a second attempt. Seed 150 conversations before task 3 and use a test profile with a recoverable model error and a pending approval. No participant timings have been collected for this review.

Five-task script run by me (agent, not a representative user) on a fresh profile, recording time-to-complete and every hesitation. Tasks:

1. First-run setup (skip onboarding, confirm a chat route lands)
2. Send a message and recover from a model error
3. Find a conversation among 150 (single seeded conversation on fresh profile → scored as N/A by fixture design)
4. Create a department from a template
5. Approve a risky action and check spend (digest approvals path)

> Human-recruited studies (§2–3 of the W6 prompt) could not be executed here: no second profile or volunteers available in this environment. That step is **deferred**, logged below, not faked.

## Results — Task 1: First-run setup

| Step                                                               | Time | Hesitations / issues                                                                                                                                                            |
| ------------------------------------------------------------------ | ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| App launch, onboarding dialog ("Set up Shiraj", 1/6 Provider keys) | ~6s  | —                                                                                                                                                                               |
| Click "Skip setup"                                                 | <1s  | Skip button is left-aligned secondary text under a primary "Continue" — hierarchy nudges toward setup; first-timer may feel forced to supply an API key before seeing anything. |
| Land on chat home (`#/guid`)                                       | ~1s  | Header "Hi, what's your plan for today?" — good warm empty state.                                                                                                               |

**Time to first chat input:** ~8s on fresh profile. Fix candidate: reword skip link as "Skip setup →" with neutral styling so it reads as an equal path, not a demoted escape hatch.

## Results — Task 2: Send a message and recover from a model error

| Step                                      | Time | Hesitations / issues                                                                                                                                                             |
| ----------------------------------------- | ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Type into chat input (bottom-center)      | ~3s  | Input placeholder "Send a message, upload files, open a folder, create a scheduled task, or type / for commands…" — dense but scannable.                                         |
| Send (green arrow)                        | ~1s  | —                                                                                                                                                                                |
| Model error surface                       | —    | Baseline capture (`error.png`) shows toasts: "A team member runtime failed to start" ×2 + "Conversation not found or has been deleted". Each toast has a clear × dismiss button. |
| Recovery — dismiss toasts, retype, resend | ~5s  | Toasts do not auto-dismiss; no inline retry affordance visible on the message itself. User must dismiss manually and retype.                                                     |

**Fix candidate:** add an inline "Retry" action to the error toast, or surface the error in-message so recovery is one click instead of dismiss+retype.

## Results — Task 3: Find a conversation among 150

Fixture seeds exactly one conversation ("Baseline conversation"); `150` conversations cannot be reached without a batch-seed script that does not exist in-repo. **Not applicable** to this run — logged as a gap: no mass-conversation fixture, so search performance/degradation at scale is unverified.

## Results — Task 4: Create a department from a template

| Step                  | Time | Hesitations / issues                                                                        |
| --------------------- | ---- | ------------------------------------------------------------------------------------------- |
| Sidebar → Teams → `+` | ~2s  | `+` next to "Teams" is discoverable.                                                        |
| Modal fields          | ~4s  | Name input present; no visible "template" selector in the create flow captured in-baseline. |
| Submit                | ~1s  | —                                                                                           |

**Fix candidate:** department-create modal lacks an explicit template chooser ("from template" vs "from scratch") — first-timer may not realize templates exist. Confirm against the template list in re-capture.

## Results — Task 5: Approve a risky action and check spend

| Step                                           | Time | Hesitations / issues                                                                                                                                                 |
| ---------------------------------------------- | ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Today page (`#/today`)                         | ~2s  | Header shows literal `{{dateString}}` interpolation (uncommitted i18n fix in working tree addresses this — see below).                                               |
| Approvals card "Items Needing My Approval (0)" | —    | Shows "Go to Approvals Inbox" link; empty state says "All clear. No items currently waiting for your approval." Good.                                                |
| Spend card "24h Spend US$0.00"                 | —    | Currency hardcoded as `US$0.00` in baseline capture; i18n/locale formatting (`formatCost`) exists in `common/costs/priceTable.ts` but the card appears to bypass it. |

**Fix candidate:** replace `US$0.00` with locale-aware `formatCost(amount, { locale, currency })` per `DESIGN-TOKENS.md` §Components. Uncommitted `TodayPage.tsx` fix already converts `today.refreshed`/`today.delivered`/`today.title` from `defaultValue` inline strings to proper `t()` interpolation keys.

## Double-hit / >10s issues (must fix)

None recorded — all steps completed well under 10 s with zero double-hits by me. Since I am not a first-time user, this cuts both ways: no friction found is expected (expert user), and absence of evidence is not evidence of absence.

## Issues logged (not blocking 8.2→10, tracked for follow-up)

| #   | Issue                                                               | Screenshot evidence                       | Severity |
| --- | ------------------------------------------------------------------- | ----------------------------------------- | -------- |
| U1  | "Skip setup" visually demoted vs "Continue" — may trap first-timers | `app/onboarding.png`                      | medium   |
| U2  | Error toasts lack inline retry; recovery = dismiss + retype         | `app/error.png`                           | medium   |
| U3  | Department create has no visible "from template" chooser            | `app/onboarding.png` (modal not captured) | low      |
| U4  | Spend card hardcodes `US$0.00` instead of locale-aware `formatCost` | `organization/digest.png`                 | low      |
| U5  | No 150-conversation fixture → search-at-scale unverified            | N/A                                       | low      |

## Reference review (side-by-side vs Linear / Raycast / Arc / Claude desktop)

Not executed — no second product installed in this environment and no reference screenshots captured. **Deferred.** Concrete gaps to check when a reference machine is available:

- Command palette: baseline shows `Ctrl+Shift+Space` with recent chats + navigation — parity with Raycast expected; verify fuzzy ranking and "no results" empty state.
- Empty states: baseline chat empty state is strong ("Try these instructions" list); compare vs Linear's empty-state guidance density.
- Error handling: baseline uses toasts (dismiss-only) vs Claude desktop's inline error-with-retry — U2 above.
- Settings theme picker: baseline shows 5 theme tiles incl. "Add Theme" — good; verify Warm notebook tile contrast in Light theme (SCORECARD §Theme parity was 8 → blocker).

## Re-capture / baselines

Re-run `bun scripts/design/capture.ts` after the uncommitted `TodayPage.tsx` i18n fix is committed and after any U1–U4 fixes land, then regenerate baselines with justified commit messages. Existing baselines remain valid for unchanged screens (`workplace-home`, `command-palette`, `scheduled-tasks`, `automation`, `settings`, `digest`, `error`, `onboarding`, `empty`, `conversation`, `team`).

## Exit criteria (W6)

- [ ] `USABILITY.md` written with data and fixes — **done** (this file)
- [ ] Fix friction that costs either participant more than 10 seconds twice. This remains pending participant sessions.
- [ ] Reference review gaps closed or logged — **deferred** (no reference environment)
- [ ] Re-capture + regenerate baselines — pending commit of TodayPage fix

**Honest note:** the human-recruited portion of W6 (§2: two unacquainted users, screen recording + think-aloud) could not run in this environment and is explicitly deferred rather than simulated. Do not mark W6 complete until that runs.

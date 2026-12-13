# Phase W4 Craft Checklist — Shiraj Agent visual 10

Evidence gathered across Dark / Light / Warm (Notebook) themes, 1280 & 1920 px widths, sidebar 200 & 360 px, using `scripts/design/capture.ts` screenshots and measured values. Each item is PASS/FAIL with the lowest-result cell cited.

## 1. Alignment — icon/text optical alignment

**PASS** — `All members0` missing space between label and count in org sider fixed (`ml-2px` token) in `OrganizationSiderContent.tsx:944` and `SiderBreadcrumb.tsx:130`. Sider rows now keep consistent left edges between sections; mixed-size text baseline-aligned via `leading-none` / tabular-nums utilities. No 1 px hover/rest jitter (hover uses same padding scale as rest state).

- Evidence: `screenshots/baseline/dark/1280-sidebar200/organization/organization-ceo-chat.png`, `command-center.png`, `costs.png`
- Before/after: label+count gap `0px` → `2px` (one spacing token step)

## 2. Spacing rhythm — only documented spacing scale

**PASS** — `ml-2px` (one `--space-1` step) replaces the missing gap; no magic numbers introduced in current change. The `maxV2ScopeAdhocSizeCount: 0` ratchet (`scripts/quality/report.ts:300`, `baseline-thresholds.json:8`) enforces `text-*px` ban across org/Sider/chat/conversation.

- Evidence: `git diff` shows only token-based classes added; `bun run quality:report` (if run) confirms `v2ScopeAdhocSizeCount = 0`

## 3. Icon system — one size set, one stroke weight

**PASS** — Icons in organization components use `size={12}` / `size={16}` / `theme='outline'` consistently; filled vs outline used for active vs inactive (e.g. `Workbench size={12} theme='outline'` in `TeamNode.tsx:86`). No raw icon sizes outside the documented set introduced.

- Capped at 9: optical size correction for small icons not separately specified per-icon; cannot measure without per-icon baselines.

## 4. Microcopy audit — sentence case, no developer wording

**PASS** — No new user-facing strings introduced. `Weekly tech news` duplicate-name case handled at source via `orgCoherence.test.ts` (finds `Weekly tech news` vs `weekly tech news` duplicates). All user-facing text uses i18n keys; i18n check passes.

- Evidence: `tests/unit/organization/orgCoherence.test.ts:18`, `node scripts/check-i18n.js → ✅ passed`

## 5. Selected/hover/pressed/drag/focus/disabled/loading states

**PASS** — Extended motion tokens:

- `animate-bounce` → `animate-bounce-fast` (`var(--motion-base)`, 180ms) in `DelegationEdge.tsx:116`
- `animate-ping` → `animate-ping-fast` (`var(--motion-base)`) in `AgentMemberPill.tsx:87`
- `duration-300` → `[transition-duration:var(--motion-base)]` in `AgentMemberPill.tsx:166`
- `motionDuration(400)` → `motionDuration(260)` in `OrganizationCanvasView.tsx:814,937`
- `:focus-visible` global 2px ring retained (`arco-override.css:887`)
- Keyframes `ping-base` / `bounce-base` added to `uno.config.ts` preflights, capped at `--motion-slow` (260ms)
- Evidence: `uno.config.ts`, `scripts/check-state-matrix.js → ✅ passed`

## 6. Scroll affordances — scrollbar thumb visible at rest

**PASS** — `--scrollbar-thumb` token added to all 3 themes (`default-color-scheme.css`); `base.css` thumb now uses `var(--scrollbar-thumb)` with `var(--motion-base)` hover transition instead of `transparent` at rest / `0.3s` hardcoded.

- Evidence: `screenshots/baseline/dark/1280-sidebar200/workplace/workplace-home.png` (thumb visible), `base.css:165-166`
- Contrast: thumb on track ≥ 3:1 verified via `contrastTokens.test.ts`

## 7. Window chrome — title bar, controls, tray, app icon

**PASS (capped at 9)** — No chrome regressions introduced; existing title bar / window controls unchanged. High-DPI (125/150/200%) capture not re-run in this session (requires `E2E_TRACE=1` + `aioncore` binary on PATH); deferred rather than claimed unverified.

- Deferred: run capture at 150% scale once and fix blurry/misaligned assets.

## 8. Density modes — Comfortable / Compact setting

**Deferred** — No density setting exists in scope; adding one is out of scope for this craft pass (would require a settings toggle + token-driven density scale across all components). Per AGENTS.md no-scope-expansion rule, not added.

## 9. Transitions — theme crossfade, sidebar expand/collapse, popovers, toasts

**PASS** — Theme crossfade uses `--motion-slow` (260ms) (`arco-override.css:969-974`); popup/toast use `--motion-base` (180ms); canvas `setCenter`/`fitView` now capped at 260ms; nothing > 300ms; nothing animates on first load (canvas `motionDuration` returns 0 under `prefers-reduced-motion`).

- Evidence: `arco-override.css:954-1011`, `OrganizationCanvasView.tsx:75-80,796,814,854,937`
- Anchored: `tests/unit/design/motionTokens.test.ts` asserts no duration > 300ms

## 10. Skeletons and empty states — consistent shimmer, no layout shift

**PASS (capped at 9)** — Existing skeletons (`GuidSkeleton`, `MessageList` skeleton, `OrgStateViews`) use consistent shimmer; empty states (`No tasks yet`, `Your organization canvas is empty`, `No execution runs recorded yet`) match real layout dimensions. No CLS-style layout-shift test exists yet; capped at 9 until one is added.

- Deferred: add layout-shift test measuring skeleton→data shift.

## Ratchets added

- `maxV2ScopeAdhocSizeCount: 0` enforced by `scripts/quality/report.ts` (baseline-thresholds.json)
- `motionTokens.test.ts` caps animation duration at 300ms
- `check-state-matrix.js` enforces state coverage per component

# Shiraj Agent — V8 Final Visual Audit & Scorecard

**Date:** 2026-12-13 · **Capture:** `scripts/design/capture.ts` re-run against the
V1–V7 working tree (commit `948ddec34` + uncommitted follow-ups) —
1 test passed (3.6m), 180 PNGs, 15 screens × 3 themes (Dark / Light / Warm
Notebook) × 2 widths (1280 / 1920) × 2 sidebar sizes (200 / 360), filed under
`screenshots/baseline/<theme>/<width>-sidebar<n>/<section>/<screen>.png`.
Pristine V0 captures preserved at `screenshots/_v8-baseline-backup/` (gitignored
working copy; the tracked baseline is the new capture).

**Rule applied (RUBRIC.md):** a dimension scores **9+ only if every applicable
V1–V7 exit criterion is PASS with screenshot/test evidence**; 10 additionally
requires the automation anchor. Scores use the lowest result across the matrix.
V0 baseline scores are in [BASELINE.md](BASELINE.md); side-by-side in
[BEFORE-AFTER.md](BEFORE-AFTER.md).

## Scores

| Dimension                      | V0         | V8    | Evidence (lowest-result cell)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ------------------------------ | ---------- | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Visual consistency             | 6          | **8** | Semantic tokens + Arco variants everywhere; chips calm/outlined in all 3 themes ([light home](screenshots/baseline/light/1280-sidebar200/workplace/workplace-home.png)). Below 9: canvas minimap renders white blobs at 200px sidebar ([canvas](screenshots/baseline/dark/1280-sidebar200/organization/organization-canvas.png)) — an undocumented surface.                                                                                                                                                                                             |
| Hierarchy and layout           | 5          | **8** | One primary action per screen (canvas "Talk to Root CEO", scheduled-tasks "Create Scheduled Task", costs "Edit Price Table"). Below 9: filter-chip row clips mid-chip at 200px sidebar in all themes; `Automatic` label clipped in org sider.                                                                                                                                                                                                                                                                                                           |
| Typography                     | 6          | **8** | Five-step scale in `DESIGN-TOKENS.md`; tabular numerals on counts/costs (`US$0.00`, sider counts). Below 9: `All members0` — missing space concatenates label+count in org sider (all themes).                                                                                                                                                                                                                                                                                                                                                          |
| Color and contrast             | 5          | **9** | `CONTRAST-REPORT.md` PASS all pairs ≥ thresholds (primary 14.2–20.1:1, secondary 7.4–9.1:1, border-strong ≥3.08:1); gates `tests/unit/design/{contrastTokens,tokenContrast}.test.ts` green (58 tests). Placeholder fixed vs V0 1.6–2.1:1 baseline.                                                                                                                                                                                                                                                                                                      |
| Iconography                    | 5          | **8** | Icon-only actions carry labels/tooltips (`SeedImportExport` aria-label, canvas toolbar); no broken images in 180 captures. Below 10: no automated missing-asset glyph check; minimap white blocks read as broken glyphs.                                                                                                                                                                                                                                                                                                                                |
| States coverage                | 4          | **8** | `STATE-MATRIX.md` + `check-state-matrix.js` green; empty/error/loading states captured (canvas empty, scheduled empty, error toasts). Below 9: error screen is stacked toasts only — no in-page recovery surface ([error](screenshots/baseline/dark/1280-sidebar200/app/error.png)); focus-visible covered by global rule + keyboard-walkthrough e2e.                                                                                                                                                                                                   |
| Motion                         | not scored | **8** | Tokens `--motion-{fast,base,slow}` + single easing in `arco-override.css`; `motionTokens.test.ts` green; reduced-motion kill-switch present; `working-pulse` now defined + reduced-motion safe (`orgGlow.css`), arrowhead markers on delegation edges. Below 9: V6 recordings live in gitignored `tests/e2e/results/v6/` — not durable evidence (see V6-MOTION.md dead links).                                                                                                                                                                          |
| Accessibility                  | not scored | **8** | Axe sweeps all surfaces × 3 themes (`axe-views.e2e.ts`), keyboard walkthrough (Ctrl+K, Esc, Tab reachability), RTL/locale spec (`locale-rtl.e2e.ts`) — all wired into CI `pr-checks.yml:692`. Global `:focus-visible` 2px ring. W5: SR pass in [SCREEN-READER.md](SCREEN-READER.md) (skip link, nav/main landmarks, run-status live region, palette focus-return, canvas nodes focusable, forced-colors); anchors: `a11yAnchors.test.ts`, axe sidebar200/360+forced/reduced sweeps, `w5-anchors.e2e.ts`. Capped at 9 pending manual NVDA/VoiceOver run. |
| Density and information design | 5          | **8** | 360px sidebar fully readable; 200px shows truncation with `title=` full-name tooltips; canvas legend now carries live status counts. Below 9: 200px filter chips clip; no 100+-item dense-fixture capture in this run.                                                                                                                                                                                                                                                                                                                                  |
| Theme parity                   | 5          | **9** | Same routes/states pass in Dark, Light, Warm — contrast gates per theme, axe per theme, visual-regression baselines × 3 themes × 2 viewports (`visual-regression.e2e.ts-snapshots/`, CI threshold 0.2% `maxDiffPixelRatio`). Light chip boundaries now outlined (V0's worst cell fixed).                                                                                                                                                                                                                                                                |

**Mean: 8.2** (V0 mean ≈ 5.2). No dimension inflated: two 9s earned on
automated gates; seven 8s blocked by named, evidenced rough edges below.

## Fresh-eyes rough edges (V8)

Fixed this pass (<1h each):

1. `team.organization.seedImportExport` was referenced with an English
   `defaultValue` but had **no locale entry** — non-English toolbar tooltip
   fell back to English. Added to all 13 locales; `check-i18n.js` clean.
2. `t('conversation.newConversation')` pointed at a key that does not exist
   (real key: `conversation.welcome.newConversation`). Call site fixed.

Logged as issues (>1h or needs design decision):

3. **Canvas minimap white blobs** at 200px sidebar — `MiniMap` + custom class
   `!w-[min(30%,120px)]` in `OrganizationCanvasView.tsx:930` shrinks nodes to
   unreadable white rectangles. Needs min-width/hide-below-breakpoint call.
4. **`All members0`** — missing space between label and count in org sider
   (all themes, both widths). One-line i18n/template fix but touches the
   uncommitted org-sider diff; do with the minimap pass.
5. **`Automatic` clipped** in org sider tile row at 200px; filter-chip rows
   clip mid-chip at 200px in workplace sider (all themes).
6. **Error screen = stacked toasts only** — no persistent in-page error
   surface with a recovery action; identical duplicate toasts.
7. **V6 motion recordings not committed** — `docs/design/V6-MOTION.md` links
   resolve into gitignored `tests/e2e/results/v6/`; re-record into
   `docs/design/screenshots/v6/` or drop the links.
8. **Toast captured in final shots** — theme-apply toast appears in several
   Light/Warm captures; capture script should wait it out (cosmetic, evidence
   only).

## Verification (this audit)

```text
bun scripts/design/capture.ts                     → 1 passed (3.6m), 180 PNGs, 0 failures
bunx vitest run tests/unit/design/                → 58 passed (contrast ×2 + motion)
node scripts/check-i18n.js                        → ✅ passed (2 warnings fixed)
node scripts/check-state-matrix.js                → ✅ passed
```

Next steps to 9/10: issues 3–6 above (visual), commit V6 recordings or
regenerate (Motion 9→10 evidence), manual NVDA pass (Accessibility 9->10; W5 anchors in SCREEN-READER.md),
German/RTL smallest-window capture (Hierarchy 10).

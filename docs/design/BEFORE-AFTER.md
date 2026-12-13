# Before / After — V0 baseline vs V8 final

Pristine V0 captures (commit `ad3f4999a`) are kept in
`screenshots/_v8-baseline-backup/`; final captures in `screenshots/baseline/`.
All 180 cells changed (expected: V1–V7 restyle). Scores per
[SCORECARD.md](SCORECARD.md); V0 scores per [BASELINE.md](BASELINE.md).

## Workplace home — Dark, 1280 / sidebar 200

| Before (V0)                                                                                  | After (V8)                                                                       |
| -------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| ![before](screenshots/_v8-baseline-backup/dark/1280-sidebar200/workplace/workplace-home.png) | ![after](screenshots/baseline/dark/1280-sidebar200/workplace/workplace-home.png) |

Changes: filter chips calm (filled `All`, outlined inactive — was low-contrast
grey blocks); active agent chip carries the accent; composer placeholder now
readable (V0 measured 2.06:1 Dark / 1.63:1 Light / 1.90:1 Warm → token-gated
≥4.5:1); disabled Send boundary token-gated ≥3:1 (V0: 1.02–1.11:1).

## Workplace home — Light (V0's worst theme-parity cell)

| Before (V0)                                                                                   | After (V8)                                                                        |
| --------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| ![before](screenshots/_v8-baseline-backup/light/1280-sidebar200/workplace/workplace-home.png) | ![after](screenshots/baseline/light/1280-sidebar200/workplace/workplace-home.png) |

Changes: inactive chips now have visible boundaries in Light (V0: "much harder
to distinguish" — BASELINE.md theme-parity note); border-strong token ≥3:1 in
all themes per `CONTRAST-REPORT.md`.

## Organization canvas — empty state, Dark

| Before (V0)                                                                                          | After (V8)                                                                               |
| ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| ![before](screenshots/_v8-baseline-backup/dark/1280-sidebar200/organization/organization-canvas.png) | ![after](screenshots/baseline/dark/1280-sidebar200/organization/organization-canvas.png) |

Changes: primary action is now "Talk to Root CEO" (was "Use a template");
legend carries live status counts (`0 Working · 0 Idle · 0 Blocked`);
`working-pulse` defined in `orgGlow.css` (was referenced but undefined — no
pulse at all); delegation edges have arrowhead markers; status counts in the
sider density row. Remaining: minimap renders white blobs at 200px sidebar
(logged issue #3 in SCORECARD.md).

## Costs — Dark & Light

| Dark (V8)                                                                 | Light (V8)                                                                  |
| ------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| ![dark](screenshots/baseline/dark/1280-sidebar200/organization/costs.png) | ![light](screenshots/baseline/light/1280-sidebar200/organization/costs.png) |

Changes: amounts format via `Intl.NumberFormat` USD (`US$0.00` — was a
hardcoded `¥`/`￥` glyph that rendered wrong in most locales); tabular
numerals; empty state copy intact.

## Error surface — Dark

| Before (V0)                                                                   | After (V8)                                                        |
| ----------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| ![before](screenshots/_v8-baseline-backup/dark/1280-sidebar200/app/error.png) | ![after](screenshots/baseline/dark/1280-sidebar200/app/error.png) |

Unchanged in kind: stacked toasts only, no in-page recovery surface. Logged as
issue #6 — the one V1–V7 criterion still open, capping States coverage at 8.

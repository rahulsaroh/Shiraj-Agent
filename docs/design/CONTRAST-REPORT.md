# V7 Contrast Audit Report

Generated from `tests/unit/design/contrastTokens.test.ts` (WCAG 2.1 relative
luminance, token pairs parsed from `default-color-scheme.css` + notebook
inline tokens in `builtinThemes.ts`). Re-run the unit test to regenerate:

```bash
bunx vitest run tests/unit/design/contrastTokens.test.ts --reporter=verbose
```

Thresholds: normal text ≥ 4.5:1 (AA), primary text ≥ 7:1 (AAA, project
target), UI boundaries ≥ 3:1. Disabled text is WCAG-exempt; it is reported
with a 1.5:1 floor so it cannot silently regress to invisible. Placeholder
color maps to `--text-secondary` (`arco-override.css`), hence the explicit
placeholder row.

## Results — all PASS

| Pair                                            | light      | dark       | notebook   | Min         |
| ----------------------------------------------- | ---------- | ---------- | ---------- | ----------- |
| primary text on bg-base                         | 18.76:1    | 20.11:1    | 14.23:1    | 7:1         |
| primary text on surface-1                       | 17.85:1    | 19.70:1    | 14.72:1    | 7:1         |
| secondary text on bg-base                       | 7.84:1     | 9.05:1     | 7.39:1     | 4.5:1       |
| secondary text on surface-1                     | 7.46:1     | 8.87:1     | 7.64:1     | 4.5:1       |
| tertiary text on bg-base                        | 5.47:1     | 6.48:1     | 5.03:1     | 4.5:1       |
| success text on bg-base                         | 5.45:1     | 12.05:1    | 4.87:1     | 4.5:1       |
| warning text on bg-base                         | 5.02:1     | 11.20:1    | 4.62:1     | 4.5:1       |
| danger text on bg-base                          | 5.74:1     | 6.30:1     | 5.95:1     | 4.5:1       |
| accent label on filled accent                   | 5.45:1     | 11.32:1    | 6.50:1     | 4.5:1       |
| primary text on user-message bg                 | 17.10:1    | 16.69:1    | 12.34:1    | 4.5:1       |
| placeholder (secondary) on input fill           | 7.38:1     | 8.54:1     | 6.84:1     | 4.5:1       |
| border-strong on bg-base (UI boundary)          | 4.73:1     | 4.13:1     | 3.08:1     | 3:1         |
| **disabled text on bg-base (exempt, reported)** | **2.24:1** | **3.00:1** | **2.63:1** | floor 1.5:1 |

## Notes

- Fixed during this audit: notebook `--success-text` was 4.48:1 on warm
  paper (`#5f7a2e`); darkened to `#5a7429` → 4.87:1.
- Tightest non-exempt margins: notebook warning text (4.62:1) and
  notebook border-strong (3.08:1). Watch these if tokens change.
- New token `--warning-ink` (dark text for warning fill) added to all 3
  scheme blocks in `default-color-scheme.css` (light `#201503`, dark `#201503`,
  notebook `#c47200`) plus per-theme `--color-warning-light-*` tints in
  `arco-override.css`; DelegationEdge in-flight chip text uses
  `text-[var(--warning-ink)]`.
- Dark/notebook primary-colored text root cause (this audit): `ConfigProvider
  theme={{ primaryColor: '#4E5969' }}` in `main.tsx` compiled Arco
  `--arcoblue-*` to inline styles on `<body>` that beat every stylesheet,
  rendering text as fixed gray #4E5969 (2.01–2.83:1 on dark). Removed the
  `theme` prop; arco-override.css now remaps arcoblue per theme
  (notebook arcoblue-6 darkened #b35917 → #964810 brand-hover).
- `bg-warning/10` alpha-drop made warnings solid on dark/notebook (no-model
  banner white on #ffb300 = 1.79:1); banner now uses `bg-warning-light-1`
  tint (defined per-theme). `border-warning/30` left cosmetic.
- `.chat-filter-chip[aria-pressed='true']` (layout.css) switched from solid
  primary to `background: var(--accent-soft); color: var(--brand-hover)`
  (`!important` beats Arco `.arco-btn-text`).
- Axe e2e settle: mid-animation composite colors caused spurious contrast
  failures; `waitForModalSettle()` waits for modal opacity 1, no animation,
  and `document.getAnimations()` running KeyframeEffects === 0 before
  sampling.
- Ratios are computed from token hex values; anti-aliasing and
  sub-pixel rendering can reduce effective contrast slightly in the
  running app. Axe color-contrast checks run in the e2e suite cover
  the rendered result.

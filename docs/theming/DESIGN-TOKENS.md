# Design Tokens (V2)

Canonical token reference for the design-system foundation. Tokens are
declared in `packages/desktop/src/renderer/styles/themes/default-color-scheme.css`
(per-theme) and `packages/desktop/src/renderer/styles/arco-override.css`
(theme-independent), and exposed as UnoCSS utilities from `uno.config.ts`.
The dev-only token sheet at `/test/components` (`TestShowcase.tsx`) renders
every token in the active theme.

## Typography

One font stack, locally available (no runtime fetch): `--font-sans` prefers a
locally installed Inter/Geist, then the system stack. Code uses `--font-mono`.

| Utility     | Token var     | Size / line-height | Use              |
| ----------- | ------------- | ------------------ | ---------------- |
| `text-xs`   | `--text-xs`   | 12 / 16 px         | captions, counts |
| `text-sm`   | `--text-sm`   | 13 / 20 px         | dense UI text    |
| `text-base` | `--text-base` | 14 / 22 px         | default body/UI  |
| `text-lg`   | `--text-lg`   | 16 / 24 px         | emphasized UI    |
| `text-xl`   | `--text-xl`   | 24 / 32 px         | display headings |

Ad-hoc `text-*px` sizes are banned in org/Sider/chat/conversation (ratchet:
`maxV2ScopeAdhocSizeCount: 0`). Counts, times and costs use tabular numerals:
`tabular-nums` utility or the `numeric` shortcut.

Per-region app font settings (`--app-font-size` etc. from user prefs) still
apply at the app root; the scale above is the component-level system.

## Spacing, radius, elevation

| Family    | Tokens                                                                                                  |
| --------- | ------------------------------------------------------------------------------------------------------- |
| Spacing   | `--space-1..8` = 4 / 8 / 12 / 16 / 24 / 32 px                                                           |
| Radius    | `--radius-sm` 6px · `--radius-md` 10px · `--radius-lg` 16px · `--radius-full` → `rounded-sm/md/lg/full` |
| Elevation | `--shadow-1` (resting cards) · `--shadow-2` (floating/overlay) → `shadow-1/shadow-2`                    |

## Color (per theme, hand-tuned)

Each theme defines: `--accent` (strong), `--accent-soft`, `--accent-text`
(text on filled accent), `--text-primary/secondary/tertiary`,
`--surface-1/2/3`, `--border-subtle`, `--border-strong`,
`--success-text/warning-text/danger-text/info-text`, `--neutral-400/500/600`.

| Theme         | Accent    | Accent text | Notes                                                                        |
| ------------- | --------- | ----------- | ---------------------------------------------------------------------------- |
| Light         | `#007a3d` | `#ffffff`   | Darkened from `#00b359` (2.77:1) — light accent must be **darker** than dark |
| Dark          | `#00e676` | `#05140b`   | Neon emerald on near-black surfaces                                          |
| Warm Notebook | `#964810` | `#ffffff`   | Warm brown-orange on paper surfaces                                          |

Utilities: `text-accent`, `bg-accent-soft`, `text-success-text` (etc.),
`bg-surface1/2/3`, `border-border-strong` (via `border-strong` color map),
`text-t-primary/secondary/tertiary`.

**Contrast gate:** `tests/unit/design/tokenContrast.test.ts` fails CI when any
text token drops below 4.5:1 on its surface, `--border-strong` below 3:1, or
filled-accent text below 4.5:1 — in all three themes. `--border-subtle` is a
decorative divider and is exempt from the 3:1 rule by design.

## Components

Shared wrappers all route through these tokens: Arco `Button` (filled
primary = the one primary action per context), `icon-btn` shortcut (neutral
icon button: secondary → primary on hover; gear/play/etc.), `Tag`/chip
styles, `Input`, `Tabs`, `ListRow`. Currency renders via
`formatCost(amount, { locale, currency })` in
`packages/desktop/src/common/costs/priceTable.ts` — locale-aware, ₹ for
Indian locales, never a hardcoded ¥/$ symbol.

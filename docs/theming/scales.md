# Design Scales Reference / 设计尺度参考

This document records the spacing, radius, elevation, and typography scales used across the
renderer. Color tokens are documented separately in [tokens.md](./tokens.md) and are not
repeated here.

> 本文档记录渲染层使用的间距、圆角、阴影层级与字体尺度。颜色 Token 见
> [tokens.md](./tokens.md),不在此重复。

## Status of each scale / 各尺度现状

| Scale         | Tokenized?                                | Source of truth                                                        |
| ------------- | ----------------------------------------- | ---------------------------------------------------------------------- |
| Color         | Yes — CSS variables                       | `styles/themes/default-color-scheme.css`, see [tokens.md](./tokens.md) |
| Typography    | Yes — per-region CSS variables            | `packages/desktop/src/common/config/fontSizes.ts` (+ families/weights) |
| Elevation     | Partially — overlay shadow variable       | `--aion-overlay-shadow` in `styles/arco-override.css`                  |
| Spacing       | No — UnoCSS pixel utilities by convention | `uno.config.ts` (UnoCSS) + component class usage                       |
| Border radius | No — pixel values by convention           | Arco overrides + component class usage                                 |

Spacing and radius intentionally stay utility-driven in this codebase: there are no
`--space-*` or `--radius-*` variables, and new code should not invent parallel variables.
The steps below are the values already in widespread use; prefer them over ad-hoc numbers.

## Spacing / 间距

UnoCSS pixel utilities (`gap-8px`, `p-12px`, `mt-16px`, …) are the spacing API. Use the
4px-based step ladder instead of arbitrary values:

| Step | Value | Typical use                         |
| ---- | ----- | ----------------------------------- |
| xs   | 4px   | Icon-to-label gaps, chip padding    |
| sm   | 8px   | Control gaps, list row gaps         |
| md   | 12px  | Card/section padding, toolbar gaps  |
| lg   | 16px  | Panel padding, form field gaps      |
| xl   | 24px  | Section separation, modal body gaps |
| 2xl  | 32px  | Page-level block separation         |
| 3xl  | 40px  | Empty/loading/error state padding   |
| 4xl  | 48px+ | Hero/empty-state breathing room     |

Half-steps (6px, 10px, 14px, 20px) exist in dense chrome (tree rows, canvas nodes) and are
acceptable there; avoid introducing new odd values in new surface-level components.

## Border radius / 圆角

| Step | Value       | Typical use                                    |
| ---- | ----------- | ---------------------------------------------- |
| none | 0           | Full-bleed panels, table shells                |
| xs   | 4px         | `kbd` hints, tiny chips, badges                |
| sm   | 6px         | Menu rows, small buttons                       |
| md   | 8px         | Buttons, inputs, cards (Arco default surfaces) |
| lg   | 10–12px     | Drawers, popovers, canvas chrome, modal cards  |
| xl   | 16px        | Large overlays (Arco override `16px` surfaces) |
| full | 50% / 999px | Avatars, status dots, pills                    |

In UnoCSS: `rounded-4px`, `rounded-6px`, `rounded-8px`, `rounded-10px`, `rounded-full`.

## Elevation / 阴影层级

Resting surfaces are separated by background steps (`--bg-base` → `--bg-1` → `--bg-2`) and
`--border-base` hairlines, **not** by shadows. Reserve shadows for floating layers:

| Level    | Treatment                                                                                               | Use                                          |
| -------- | ------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| Resting  | No shadow; `bg-1`/`bg-2` fill + border                                                                  | Cards, panels, list rows                     |
| Raised   | `shadow-sm` (UnoCSS)                                                                                    | Hoverable cards, sticky toolbars             |
| Floating | `var(--aion-overlay-shadow)` — light `0 8px 24px rgba(15,23,42,.12)`, dark `0 12px 32px rgba(0,0,0,.6)` | Modals, dropdowns, popovers (Arco overrides) |
| Canvas   | `shadow-lg` on canvas chrome only                                                                       | Organization canvas toolbar/minimap          |

New floating surfaces should reuse `--aion-overlay-shadow` (via Arco overlay overrides)
rather than introducing one-off shadow values.

## Typography / 字体

Sizes are configurable per region in **Settings → Appearance**; the specs live in
`packages/desktop/src/common/config/fontSizes.ts` and are applied as CSS variables:

| Region   | CSS variable       | Default | Range   | Use                    |
| -------- | ------------------ | ------- | ------- | ---------------------- |
| app      | `--app-font-size`  | 14px    | 12–22px | UI chrome              |
| chat     | `--chat-font-size` | 14px    | 12–22px | Chat composition area  |
| markdown | `--md-font-size`   | 13px    | 12–22px | Rendered markdown body |
| code     | `--code-font-size` | 12px    | 10–18px | Code blocks            |

Within components, UnoCSS text utilities follow this ladder (relative to the region base):

| Utility                 | Size    | Typical use                        |
| ----------------------- | ------- | ---------------------------------- |
| `text-11px`/`text-12px` | 11–12px | Captions, hints, tertiary metadata |
| `text-13px`             | 13px    | Secondary body, list rows          |
| `text-14px`             | 14px    | Primary body, inputs               |
| `text-15px`/`text-16px` | 15–16px | Section titles, modal titles       |
| `text-20px`+            | 20px+   | Page heroes, empty-state titles    |

Weights: `font-medium` (500) for emphasis labels, `font-semibold` (600) for section/modal
titles, `font-bold` (700) sparingly for canvas titles. Font family and weight overrides are
per-region as well (`fontFamilies.ts` / `fontWeights.ts`); the empty-string sentinel means
"built-in default stack".

Text color always comes from semantic tokens (`text-t-primary`, `text-t-secondary`,
`text-t-tertiary`, `text-t-disabled`) — see [tokens.md](./tokens.md).

## Motion / 动效

- Canvas/programmatic transitions must respect `prefers-reduced-motion`:
  CSS animations in `pages/organization/orgGlow.css` already disable under the media query;
  JS-driven React Flow animations use zero duration when the preference is set
  (`OrganizationCanvasView`).
- Interaction transitions: 150–300ms ease for opacity/highlight changes; avoid animating
  layout properties.

## Related / 相关

- Color tokens: [tokens.md](./tokens.md)
- R4 quality metrics and documented exceptions: `docs/quality/r4-exceptions.md`
- UnoCSS theme wiring: `uno.config.ts`

# V6 — Restrained Motion

## Motion tokens

Defined once in `packages/desktop/src/renderer/styles/arco-override.css` (`:root`):

| Token           | Value                          | Use                                                         |
| --------------- | ------------------------------ | ----------------------------------------------------------- |
| `--motion-fast` | `120ms`                        | hover / press feedback                                      |
| `--motion-base` | `180ms`                        | default transitions, message appear, Arco popup open, toast |
| `--motion-slow` | `260ms`                        | sidebar expand/collapse, theme crossfade                    |
| `--motion-ease` | `cubic-bezier(0.4, 0, 0.2, 1)` | the one standard easing curve                               |

Hard rule: no motion longer than 300 ms. Apply via `var(--motion-*)` in `transition` / `animation` shorthands — no raw durations in new/changed styles.

## Where applied

- **Sidebar expand/collapse** — `Sider.module.css` `.animate-expand` / `.animate-collapse` now use `--motion-base` / `--motion-fast` + `--motion-ease`.
- **Hover / press** — sider rows, filter chips, new-chat icon, search field, tree nodes, modal close button: all migrated to `--motion-fast`.
- **Menu / popover open** — `.arco-trigger-popup` animation duration pinned to `var(--motion-base)` / `var(--motion-ease)`.
- **Message appear** — `.message-item` gets `message-appear` (fade + 4 px rise, `--motion-base`). Suppressed on initial load via `.no-motion` on the scroller (`MessageList.tsx`), so a restored session does not replay the rise per message.
- **Toast** — `.arco-message` animation duration pinned to `var(--motion-base)`.
- **Theme switch crossfade** — `applyTheme.ts` adds `html.theme-crossfade` for 260 ms (`--motion-slow`) when switching an already-applied theme; CSS crossfades `background-color`, `border-color`, `color`, `fill`, `stroke`. Startup applies the theme synchronously before first paint (inline script in `index.html`), so there is no flash of the wrong theme at boot.

## Reduced motion

`@media (prefers-reduced-motion: reduce)` in `arco-override.css` zeroes all `animation-duration` / `transition-duration` globally (`0.01ms !important`) and forces `scroll-behavior: auto`. Additionally:

- theme crossfade is disabled (`transition: none` on `html.theme-crossfade`),
- message appear degrades to opacity-only (`message-appear-fade`, no `translateY`),
- sidebar expand/collapse and per-class gates in `Sider.module.css` / `layout.css` set `animation/transition: none`.

Nothing animates layout on initial load (crossfade skipped on first apply; `.no-motion` on first message render).

## Tests

`tests/unit/design/motionTokens.test.ts` — 12 tests, all green:

- token values + single easing curve, no duration > 300 ms,
- global reduced-motion gate zeroes durations,
- theme-crossfade rule present and disabled under reduced motion,
- Arco popup/toast scoped to tokens,
- message-appear keyframes (4 px rise), `.no-motion` initial-load suppression, opacity-only reduced-motion override,
- every in-scope style file with animated classes carries a reduced-motion gate.

Run: `bunx vitest run tests/unit/design/motionTokens.test.ts`

## Capture artifacts

Per-interaction recordings + stills (webm via CDP screencast, png stills) in `tests/e2e/results/v6/`:

| Interaction            | Video                    | Still                                                                       |
| ---------------------- | ------------------------ | --------------------------------------------------------------------------- |
| Theme switch           | `v6/theme-switch.webm`   | `v6/theme-switch.png`                                                       |
| Sidebar + hover        | `v6/sidebar-toggle.webm` | `v6/sidebar-toggle.png`, `v6/sidebar-hover.png`, `v6/sidebar-collapsed.png` |
| Message appear + toast | `v6/message-appear.webm` | `v6/message-appear.png`, `v6/toast.png`, `v6/message-list.png`              |

Regenerate: `E2E_TRACE=1 npx playwright test tests/e2e/cases/visual/v6-motion-capture.e2e.ts`

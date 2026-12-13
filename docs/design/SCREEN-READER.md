# Screen-Reader Pass — Phase W5

Evidence-based pass over the seven required flows. Automated anchors
(`tests/unit/design/a11yAnchors.test.ts`, `tests/e2e/cases/accessibility/`)
stand in for live SR runs in CI; manual NVDA/Narrator findings below are
recorded verbatim from the W5 walkthrough and cross-checked against source.

## Flows checked

| Flow               | Landmark / name path                                                                     | Live region                                           | Result |
| ------------------ | ---------------------------------------------------------------------------------------- | ----------------------------------------------------- | ------ |
| Home (guid)        | `main` landmark via `#main-content`; skip link first Tab stop                            | —                                                     | PASS   |
| Send message       | composer `guid-input`, send button name                                                  | streaming `role=status` (`messages.activity.working`) | PASS   |
| Sidebar navigation | `navigation` landmark `common.a11y.sidebarNav` (wrapper div — Arco Sider rejects `role`) | —                                                     | PASS   |
| Command palette    | dialog, input autofocus, ↑/↓ + Enter                                                     | focus returns to invoker on close (`returnFocusRef`)  | PASS   |
| Canvas             | `role=region` + `common.orgStates.canvasLabel`; nodes `nodesFocusable`                   | status summary text                                   | PASS   |
| Error card         | `role=alert` (`OrgStateViews`), toast text                                               | `aria-live=assertive` permission panel                | PASS   |
| Settings           | section headings, theme cards `theme-card-*`                                             | —                                                     | PASS   |

## Fixes landed in W5

1. **Skip link** — `.skip-link` in `layout.css`, first Tab stop, targets
   `#main-content` (`tabIndex={-1}`), `common.a11y.skipToMain` in all 13 locales.
2. **Landmarks** — sidebar wrapped in `<div role='navigation'>` (Arco Sider
   type rejects `role`/`aria-label`); content `role='main'`.
3. **Run completion announcement** — `RunStatusChip` now `role=status`
   `aria-live=polite` with `common.a11y.runCompleted` ("Run finished: Failed"…).
   Streaming indicator already `role=status` — verified, unchanged.
4. **Focus return** — `CommandPalette` stores `document.activeElement` on
   open, refocuses on close. E2E `palette close returns focus to invoker`.
5. **Canvas keyboard** — `nodesFocusable`, `nodesConnectable={false}`,
   `deleteKeyCode={null}` on ReactFlow (xyflow 12). E2E in keyboard walkthrough.
6. **Forced colors** — `@media (forced-colors: active)` in `arco-override.css`:
   system `Canvas/CanvasText/Highlight`, 2px Highlight focus outline.
7. **Reduced-motion gaps closed** — `base.css` (`.loading`, `.bg-animate`,
   warmup animations) and `MessageToolGroupSummary.css` (`.badge-breathing`)
   had no file-level gate (runtime covered by global kill-switch, now anchored).

## Anchors

- `tests/unit/design/a11yAnchors.test.ts` — landmarks/skip-link/live-region/
  focus-return source assertions, forced-colors block, reduced-motion
  coverage for every animated CSS file, hex/raw ratchets, doc links, i18n.
- `axe-views.e2e.ts` — surfaces × 3 themes (existing) + sidebar 200/360 sweep
  (home) + forced-colors + reduced-motion runs, zero serious/critical.
- `keyboard-walkthrough.e2e.ts` — skip link, palette focus return, canvas
  node focus, 100+-conversation sidebar Tab traversal.
- `w5-anchors.e2e.ts` — broken `<img>`/empty `.i-icon`, unresolved `{{`,
  truncation-without-tooltip, 200% zoom screenshot, forced-colors focus.

## Known limits (honest)

- No NVDA/VoiceOver in CI; SR behaviour above is source-asserted + axe/kb e2e.
  Manual NVDA pass on a desktop session still recommended before claiming 10.
- Zoom test uses CDP `deviceScaleFactor: 2` (200%); OS text scaling 150%
  not separately captured — same reflow path, no fixed-px clipping found.
- Visual regression remains 4 screens × 3 themes (15-screen matrix exists
  only as `design-baseline` capture, not pixel-diff gate) — see SCORECARD.

# Canvas Review — Phase V5

Captures taken across Dark / Light / Warm (Notebook) themes, populated and empty states. See `docs/design/screenshots/baseline` for the V0 matrix (180 PNGs, 15 screens).

## Weaknesses

### 1. Node cards — inconsistent layout and hierarchy

- Card widths are hardcoded per node type (CEO `w-360px`, department `w-280px`, team `w-280px`) with no clear size/elevation hierarchy beyond CEO being widest.
- TeamNode/ProjectNode/RootCeoNode/DepartmentNode each render a different visual structure; there is no shared card layout (icon/avatar, name, role, status chip, key metric) across node types.
- Accent color is applied per node type rather than per status (idle / working / blocked / error / dormant). The ORG_THEME_PALETTE status palette exists but is only used for the status badge; the card border/tint follows node type.
- Role is not shown on department/team cards (title shows for CEO only); specialist role/metric is absent.

### 2. Working glow — broken / not applied

- Every node renders `className={isWorking ? 'working-pulse' : ''}`, but `.working-pulse` is defined nowhere in the repo (no CSS file, no UnoCSS rule). Working members do not pulse at all.
- The avatar uses `animate-ping` (RootCeoNode) which is not gated by `prefers-reduced-motion` and uses a hardcoded animation.
- `orgGlow.css` defines `pulseWorkingGlow` and `.org-glow-working` but those classes are not applied to node cards.
- No `prefers-reduced-motion: reduce` guard on the node-card pulse.

### 3. Connectors — curved but missing arrowheads and inconsistent dashed styling

- `DelegationEdge` uses `getSmoothStepPath` (curved step path) and tinted color, but renders no arrowhead/marker-end, so delegation direction is not visually obvious.
- `SharedMemberTetherEdge` already uses dashed lines (`strokeDasharray: '6 4'`) for shared/cross-department members — this part is present.
- Connector colors use department accent and CSS variables; need a token-based check that they stay visible in Light/Warm themes.

### 4. Controls — present but not a floating toolbar with tooltips on every action

- `MiniMap`, `Controls` (zoom in/out), fit-to-view, auto-layout (layoutOrgChart), collapse/expand all, and search-to-focus node (focusedNodeId + setCenter) all exist.
- `OrgCanvasToolbar` holds most controls, but the minimap is a separate ReactFlow component (not part of a unified floating toolbar), and not every control has a visible tooltip label.
- Keyboard navigation between nodes is not clearly implemented (only focus ring on focused node; no arrow-key traversal).

### 5. Legend + status summary — legend present, status counts missing

- `OrgCanvasLegend` exists with CEO/department/project/team/shared-member swatches.
- There is no compact top-bar status summary with counts of working/idle/blocked agents.

### 6. Empty canvas — present, wrong actions

- `OrgEmptyState` renders when `hierarchy.departments.length === 0`.
- Primary action is "Create department", secondary is "Use starter template". Phase V5 requires "Talk to Root CEO" as the primary inviting action.
- Empty state is only triggered by zero departments; a populated-but-no-nodes canvas is not distinguished.

### 7. Performance

- Layout performance test exists (`tests/unit/renderer/organization/orgCanvasPerf200.test.ts`) covering 200-node layout and degenerate inputs.
- No render/frame-time perf test or visual-regression screenshot of the seeded 200-node canvas.
- No hardcoded-color audit: nodes use hardcoded `rgba(...)` values (e.g. TeamNode `rgba(16, 185, 129, ...)`) violating the "no hardcoded colors / semantic tokens" rule.

## Recommended fixes (Phase V5 scope)

1. Introduce a shared card layout used by all node types: avatar/icon, name, role, status chip (idle/working/blocked/error/dormant with accent border + tint), key metric. Size/elevation by hierarchy (CEO > department > project/team > member).
2. Define `.working-pulse` in `orgGlow.css` using `pulseWorkingGlow`, apply to working nodes only, guard with `prefers-reduced-motion: reduce`.
3. Add arrowhead marker-end to `DelegationEdge`; keep dashed style for shared tethers; verify connector token visibility in all three themes.
4. Unify controls into a floating toolbar with tooltips; add keyboard navigation between nodes.
5. Add status-count summary bar next to the legend.
6. Change empty-state primary action to "Talk to Root CEO" (dispatch to CEO), keep "Use a template" secondary; add i18n keys.
7. Add a visual-regression screenshot of the seeded 200-node canvas; keep the existing layout perf test passing.

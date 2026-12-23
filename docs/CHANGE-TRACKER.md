# AionUi Change Tracker

Ongoing log of features, modifications, bug fixes, and configuration changes applied to this repository.

## Change Log

| #   | Date       | Category         | Summary                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Verification |
| --- | ---------- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------ |
| 1   | 2026-12-23 | Feature          | Added built-in **Shiraj Agent: Glass Sky** light theme with preview asset, stylesheet, cover mapping, and theme registration.                                                                                                                                                                                                                                                                                                                                                        | Completed    |
| 2   | 2026-12-23 | Fix              | Fixed teammate model auto-switching to vendor default during task delegation.                                                                                                                                                                                                                                                                                                                                                                                                        | Completed    |
| 3   | 2026-12-23 | Fix              | Disabled automatic rectification memory prepending on the first conversation turn.                                                                                                                                                                                                                                                                                                                                                                                                   | Completed    |
| 4   | 2026-12-23 | Fix              | Enforced team leader delegation to teammates instead of self-execution on actionable tasks.                                                                                                                                                                                                                                                                                                                                                                                          | Completed    |
| 5   | 2026-12-23 | Fix              | Fixed `auto_compact` metric bug (`context_tokens` logged as `originalChars`), added RTK gain delta syncing with a persisted watermark, and extended `DuplicateResultDetector` into Org fallback history reconstruction.                                                                                                                                                                                                                                                              | Completed    |
| 6   | 2026-12-23 | Config           | Installed global RTK rules/hooks (`rtk 0.48.0`) for Claude Code, Codex CLI, Gemini CLI, and Pi coding agent (Cursor already registered; Antigravity is project-scoped).                                                                                                                                                                                                                                                                                                              | Completed    |
| 7   | 2026-12-23 | Config / Feature | Installed Graphify (`graphifyy` / `graphify 0.9.132`) locally via `uv tool install graphifyy`, built the local AST-only code graph (`graphify-out/`, 3,173 code files, 29,244 nodes, 65,778 edges, 1,109 communities — gitignored, 0 LLM cost), refined the Local Code Graph (Graphify) rule in `AGENTS.md`, and installed Husky git hooks (`post-commit`, `post-checkout`, `post-merge`, `post-rewrite`) + merge driver via `graphify hook install`. No always-on MCP server added. | Completed    |

## Entry Details

### 1. Built-in Theme: Shiraj Agent: Glass Sky

- **Date**: 2026-12-23
- **Category**: Feature
- **Summary**: Added the built-in light theme `Shiraj Agent: Glass Sky`, including preview artwork, CSS stylesheet, cover registration, and theme test updates.
- **Files Changed**:
  - `packages/desktop/src/renderer/assets/themes/shiraj-clouds-preview.png` _(added)_
  - `packages/desktop/src/renderer/styles/themes/shiraj-glass-sky.css` _(added)_
  - `packages/desktop/src/common/theme/constants.ts`
  - `packages/desktop/src/renderer/pages/settings/AppearanceSettings/themeCovers.ts`
  - `packages/desktop/src/renderer/theme/builtinThemes.ts`
  - `vitest.config.ts`
  - `tests/unit/theme/applyTheme.dom.test.ts`
- **Verification**: Completed on team task board (Task `01a2a380-310e-7a83-b998-cb59b59dfe81`).

### 2. Teammate Model Auto-Switch Fix on Delegation

- **Date**: 2026-12-23
- **Category**: Fix
- **Summary**: Prevented teammate model auto-switching to the vendor default when tasks are delegated.
- **Files Changed**:
  - `packages/desktop/src/renderer/pages/team/admin/runtimeHealth.ts`
  - `packages/desktop/src/renderer/pages/team/hooks/useTeamSession.ts`
  - `packages/desktop/src/renderer/pages/team/components/TeamChatView.tsx`
  - `packages/desktop/src/renderer/pages/team/TeamPage.tsx`
  - `packages/desktop/src/renderer/pages/team/hooks/TeamPermissionContext.tsx`
  - `tests/unit/modelCapacity.test.ts`
- **Verification**: Completed.

### 3. Disable Automatic Rectification Memory Prepending

- **Date**: 2026-12-23
- **Category**: Fix
- **Summary**: Disabled automatic prepending of rectification memory on the first turn in chat send flows.
- **Files Changed**:
  - `packages/desktop/src/renderer/components/chat/SendBox/index.tsx`
  - `packages/desktop/src/renderer/pages/organization/components/OrgChatView.tsx`
- **Verification**: Completed.

### 4. Enforce Team Leader Delegation

- **Date**: 2026-12-23
- **Category**: Fix
- **Summary**: Updated team knowledge and chat prompt rules so the team leader delegates actionable tasks to teammates via `team_task_create(owner=...)` instead of executing them directly.
- **Files Changed**:
  - `packages/desktop/src/renderer/pages/organization/store/orgTeamKnowledge.ts`
  - `packages/desktop/src/renderer/pages/team/components/TeamChatView.tsx`
  - `tests/unit/renderer/team/TeamChatView.dom.test.tsx`
- **Verification**: Completed on team task board (Task `01a2a3c9-5a65-7b20-85a6-d089bed5bee4`).

### 5. Token Optimization Metrics, RTK Watermark Sync, & Duplicate Detection

- **Date**: 2026-12-23
- **Category**: Fix
- **Summary**: Fixed the `auto_compact` metric bug where `context_tokens` was logged as `originalChars`, added RTK gain delta syncing with a persisted watermark, and extended `DuplicateResultDetector` into Org fallback history reconstruction.
- **Files Changed**:
  - `packages/desktop/src/renderer/hooks/agent/useAutoCompaction.ts`
  - `packages/desktop/src/common/costs/optimization/savingsStore.ts`
  - `packages/desktop/src/common/costs/optimization/types.ts`
  - `packages/desktop/src/common/config/configKeys.ts`
  - `packages/desktop/src/common/config/storage.ts`
  - `packages/desktop/src/process/backend/tokenOptimization/rtkAdapter.ts`
  - `packages/desktop/src/process/backend/tokenOptimization/mainOptimizer.ts`
  - `packages/desktop/src/process/bridge/systemSettingsBridge.ts`
  - `packages/desktop/src/renderer/pages/organization/utils/agentTurn.ts`
  - `tests/unit/costs/tokenOptimizationEngine.test.ts`
- **Verification**: Completed.

### 6. Global RTK Rules & Hooks Installation

- **Date**: 2026-12-23
- **Category**: Config
- **Summary**: Installed global RTK rules and hooks (`rtk 0.48.0`) for Claude Code, Codex CLI, Gemini CLI, and Pi coding agent. Cursor was already registered; Antigravity remains project-scoped.
- **Files Changed**: External global CLI configuration files managed by `rtk init -g` (no repository source files modified).
- **Verification**: Completed on team task board (Task `01a2a3e7-e84e-7403-8d72-cdb1d8bdd3a0`).

### 7. Graphify CLI + Git Hooks Setup

- **Date**: 2026-12-23
- **Category**: Config / Feature
- **Summary**: Installed Graphify (`graphifyy` / `graphify 0.9.132`) locally via `uv tool install graphifyy`, built the local AST-only code graph (`graphify-out/`, 3,173 code files, 29,244 nodes, 65,778 edges, 1,109 communities — gitignored, 0 LLM cost), refined the Local Code Graph (Graphify) rule in `AGENTS.md`, and installed Husky git hooks (`post-commit`, `post-checkout`, `post-merge`, `post-rewrite`) + merge driver via `graphify hook install`. No always-on MCP server added.
- **Files Changed**:
  - `AGENTS.md`
  - `.husky/post-commit`
  - `.husky/post-checkout`
  - `.husky/post-merge`
  - `.husky/post-rewrite`
  - `graphify-out/` _(generated, gitignored)_
- **Verification**: `graphify hook status` confirmed all 4 hooks installed + merge driver registered; `graphify explain "mainTokenOptimizer"` and `graphify path "TeamChatView" "buildOrgTeamKnowledge"` verified. Completed on team task board (Task `01a2a3f7-f862-7fc1-ab0d-e41cc1a9dc6b`).

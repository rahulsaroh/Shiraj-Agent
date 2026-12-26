# AionUi Change Tracker

Ongoing log of features, modifications, bug fixes, and configuration changes applied to this repository.

## Change Log

| #   | Date       | Category         | Summary                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Verification |
| --- | ---------- | ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| 1   | 2026-12-23 | Feature          | Added built-in **Shiraj Agent: Glass Sky** light theme with preview asset, stylesheet, cover mapping, and theme registration.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Completed    |
| 2   | 2026-12-23 | Fix              | Fixed teammate model auto-switching to vendor default during task delegation.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Completed    |
| 3   | 2026-12-23 | Fix              | Disabled automatic rectification memory prepending on the first conversation turn.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Completed    |
| 4   | 2026-12-23 | Fix              | Enforced team leader delegation to teammates instead of self-execution on actionable tasks.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Completed    |
| 5   | 2026-12-23 | Fix              | Fixed `auto_compact` metric bug (`context_tokens` logged as `originalChars`), added RTK gain delta syncing with a persisted watermark, and extended `DuplicateResultDetector` into Org fallback history reconstruction.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Completed    |
| 6   | 2026-12-23 | Config           | Installed global RTK rules/hooks (`rtk 0.48.0`) for Claude Code, Codex CLI, Gemini CLI, and Pi coding agent (Cursor already registered; Antigravity is project-scoped).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Completed    |
| 7   | 2026-12-23 | Config / Feature | Installed Graphify (`graphifyy` / `graphify 0.9.132`) locally via `uv tool install graphifyy`, built the local AST-only code graph (`graphify-out/`, 3,173 code files, 29,244 nodes, 65,778 edges, 1,109 communities — gitignored, 0 LLM cost), refined the Local Code Graph (Graphify) rule in `AGENTS.md`, and installed Husky git hooks (`post-commit`, `post-checkout`, `post-merge`, `post-rewrite`) + merge driver via `graphify hook install`. No always-on MCP server added.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Completed    |
| 8   | 2026-12-26 | Feature          | Track B Phase 1 (Unified Personal Data Layer & Core Connector Fixes): added SQLite migration v52 (`eco_health_daily_logs` biometric columns, `eco_social_channels` `'facebook'` platform support, and 8 triage/personal-data tables incl. `web_notification_mirror` providers), pure triage common module (types, fail-closed policy evaluator, digest/TTS rules), main-process `TriageRepository` and `TriageAuditService`, multi-account Gmail + refresh token flow, Instagram `igUserId` vault isolation, `'facebook'` social platform support, `orgMainScheduler` `connector_sync`/`briefing` handlers, and `useDashboardsStore` canonical `ecosystemBridge` IPC alignment.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Completed    |
| 9   | 2026-12-26 | Feature          | Track A (Unified Life Ecosystem Card & Docked 1:1 Org Chat): added the single-screen `Life` cockpit (`LifeEcosystemView`, KPI summary strip, composable widgets with `DailyInboxDigestWidget` slot, in-place `LifeDrilldownDrawer`, catalog modal, undo/redo layout persistence), set `life` as default Organization view with primary sidebar `Life` card and collapsible/reorderable secondary views, added `OrgCardShell` docked 1:1 chat panel (left/right flip, resize, collapse rail, single-person target picker, live screen context, 1-click Undo receipts) across Org screens, added `organize_org_card_layout` and `organize_sidebar_cards` MCP tools, added 13-locale i18n (`ecosystem.json` + `org.json`), and updated `docs/quality/FEATURE-REGISTRY.md`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Completed    |
| 10  | 2026-12-26 | Feature          | Track B Social Browser (In-App Multi-Account Social Browser, Notification Capture & Guardrailed Reply Execution): added per-account persistent Electron browser tabs (`persist:social-<provider>-<accountId>`) for WhatsApp Web, Instagram, Facebook, and Messenger with allowlisted notification capture (`socialBrowserPreload.ts` → `eco_inbox_events` via `TriageRepository`), title unread-badge tracking, safe draft prefill (`SafeDraftPrefillDrawer`), and guardrailed approved send + whitelisted auto stock replies (explicit ban-risk consent, recipient verification, challenge/login-wall detection, rate limits 1/contact/24h & 10/account/hr, per-account kill switch, auto-trip breaker, audit log), wired `/social-browser` route, 13-locale `socialBrowser` i18n namespace, and `docs/quality/FEATURE-REGISTRY.md` row.                                                                                                                                                                                                                                                                                                                                                                                                       | Completed    |
| 11  | 2026-12-26 | Feature          | Track B Phase 2+3 (Read-Only Multi-Account Adapters, 2-Stage Triage Classifier & Daily Personal Digest): added Microsoft Graph OAuth (`microsoftOAuthService.ts`), read-only mail adapters (Gmail, Outlook, TLS IMAP + notification parser), `FacebookPageConnector`, Instagram `igUserId` inbox/DM/comments/mentions sync, `POST /api/org-remote/companion/v1/health-connect` batch route + biometric payload fields, `TriageIngestService`, 2-stage `TriageClassifierService` (deterministic rules + zero-tool batched micro-LLM under `orgBudgetGuard`), `PersonalDigestService` (rollups + daily digest incl. `web_notification_mirror` accounts + Notification Center triage events), default `orgMainScheduler` `connector_sync`/`briefing` wiring, Morning Briefing digest attachment + `MorningBriefingView` digest card, 6 ecosystem IPC methods (`getDailyPersonalDigest`, `refreshDailyPersonalDigest`, `listConnectedAccounts`, `listInboxEvents`, `recordInboxFeedback`, `syncConnectedAccount`), Jarvis `personalDigest` voice command (bracket-free TTS), 13-locale `ecosystem.json` keys, and `docs/quality/FEATURE-REGISTRY.md` row.                                                                                           | Completed    |
| 12  | 2026-12-26 | Fix              | Track A QA Fixes (`Agent Reliability Engineer`): prevented docked 1:1 chat from hijacking `orgViewMode` (`openChat` `{ scope: 'organization', select: false }`), kept `OrgChatView` mounted across left/right dock flips and collapse/expand via a single stable panel slot + `.shellDockLeft`/`.hiddenKeepMounted`, localized `WidgetErrorBoundary` retry/fallback labels via i18n (`common.retry`, `common.unknownError`), delegated `?tab=` resolution to `resolveLegacyTabToWidgetId` with `daily_inbox_digest` `legacyTab: 'inbox'`, mirrored `useLifeLayoutStore` undo stack to `localStorage`, and added `trackAQaVerification.dom.test.tsx`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Completed    |
| 13  | 2026-12-26 | Fix              | Track B Phase 1 QA Fixes (`QA Engineer`): made migration v52 and `TriageRepository.ensureSchema` FK-safe, prevented Gmail refresh-token JSON leakage and added expired-token fail-fast, enforced `NEVER_AUTO_CATEGORIES` + `whitelist_auto` restrictions, hardened OTP regex, made `group_chat` hard-never, fixed sender spoofing in `matchesSenderPattern`, added outbox CAS claim + stuck-sending grace and atomic send-quota reservation, disabled matching connected accounts on credential deletion, switched Google OAuth env lookup to lazy helpers, normalized `instagram:` prefixes, and added empty-slug fallback in onboarding.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Completed    |
| 14  | 2026-12-26 | Fix              | Social Browser QA Fixes (`UI/UX Engineer`): eliminated notification origin spoofing via private `MessageChannel` + authoritative `WebContents.getURL()`, blocked host control IPC channels from social partitions, forced `isAutoStockReply: false` on `EXECUTE_APPROVED_SEND`, synced auto-trip and challenge halt states to SQLite, required active conversation chat header for recipient verification (no generic `pageTitle` fallback), applied UnoCSS semantic token fixes across Social Browser views, and added `socialBrowserBridge.test.ts`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Completed    |
| 15  | 2026-12-26 | Feature          | Track B Phase 5a (Connected Accounts Hub): added main-process `ConnectedAccountService` (account enable/pause, removal with vault cleanup, and IMAP/Outlook/Facebook Page/Instagram/Health Connect onboarding), exposed 7 account lifecycle IPCs (`setConnectedAccountEnabled`, `removeConnectedAccount`, `connectImapAccount`, `connectOutlookAccount`, `connectFacebookPageAccount`, `connectInstagramAccount`, `connectHealthAccount`), added `ConnectedAccountsHub` and `AddConnectedAccountModal` mounted in `ConnectorsHubView` and Settings → Tools (`?tab=accounts`), added 13-locale `ecosystem.connectors.accounts.*` keys, updated `docs/quality/FEATURE-REGISTRY.md`, and added unit + DOM tests.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Completed    |
| 16  | 2026-12-26 | Fix              | Track B Phase 2+3 QA Fixes (`QA Engineer`), Social Browser UI Polish & Phase 5a QA Fixes (`UI/UX Engineer`): extracted shared `gmailTokenResolver.ts` (`gmailAdapter` + `freelanceConnector`), added Gmail 404 `historyId` cursor reset, IMAP CRLF injection guard + `LOGIN` 401 + `UIDVALIDITY`/incremental slice fixes, Outlook 410 delta reset + lazy `MICROSOFT_CLIENT_ID`/`TENANT_ID`, Facebook/Instagram `Bearer` headers + token safety/redaction, Stage-2 classifier spend ledger recording + prompt tag sanitization + unified fallback, `PersonalDigestService` date-scoped outbox counts + singleton `orgNotificationCenter`, `TriageIngestService` status/timestamp accuracy, iterative nested bracket stripping, `MorningBriefingView` container-query grid fix, Social Browser UI polish (`aria-label`s, per-row `clearSessionOnDelete`, `Message.useMessage()` + 2 DOM tests), and Phase 5a / `mobileAndIntegrations` QA fixes (`DockedOrgChatPanel` `globalNavigate`, `mobileAndIntegrations.dom.test.tsx` `importOriginal` mocks, `ConnectedAccountsHub` per-card Social Browser button + IPC error catches, `AddConnectedAccountModal` `finally` secret scrubbing + re-auth field lock, `ToolsSettings` `useEffect` dep fix). | Completed    |
| 17  | 2026-12-26 | Feature / Fix    | Track B Phase 4 (`Agent Reliability Engineer`) & Phase 4 QA Fixes (`QA Engineer`): added `TriageDraftService`, `TriageSendService` (Gmail, MS Graph, TLS SMTP w/ RFC 3834 headers, Facebook Page, Instagram Business), `TriageKillSwitchService` (L1–L4), `triageBridge` + preload/ipcBridge + `validateRemoteTriageApproval`, `TriageApprovalQueuePanel` mounted in Life `DailyInboxDigestWidget` & `ApprovalsInboxPage`, 13-locale `triage.json`, Telegram `/triage` commands, Social Browser QA follow-ups, plus Phase 4 QA hardening (fail-closed `verifyApprovedOutbox` + replay protection, shared Gmail token resolver + Outlook/FB expiry fail-fast + `access_token` redaction, SMTP CRLF/NUL/whitespace guard, drafter spend ledger + closing-tag sanitization, bidirectional L1 `PAUSE_ALL` ↔ Social Browser sync, atomic `editAndApproveOutbox`, canonical `EcoDailyPersonalDigest` mapping in `DailyInboxDigestWidget`, singleton `orgNotificationCenter` fallback, Telegram bracket-word stripping) and `docs/quality/FEATURE-REGISTRY.md` row.                                                                                                                                                                                    | Completed    |
| 18  | 2026-12-26 | Feature / Fix    | Pop-out Card Windows (`System Architect`, `Agent Reliability Engineer`, `UI/UX Engineer`) & QA Fixes (`QA Engineer`): added main-process `OrgCardWindowService` + `orgCardWindowTypes` (route allowlist) + `orgCardWindowBridge` + preload/`ipcBridge`/`electron.ts` + `mainWindowLifecycle` cleanup, Social Browser multi-window host support (`socialBrowserBridge` + `socialBrowserManager`), renderer pop-out chrome/store, WebUI `FloatingCardPopoutHost`, `MinimizedPopoutDock`, `Layout.tsx` pop-out mode, `OrganizationSiderContent` pop-out default + status dots + inline option, `LifeWidgetFrame` widget pop-out, 13-locale `org.popout.*`, plus 8 QA fixes (TS narrowing, `?view=` clobber fix, `?widget=` `focusFilter` reset, Social Browser non-active `setBounds` anti-hijack, query-value URI scheme rejection, fullscreen→maximize + disk bounds persistence, Jarvis popout close, floating maximize/fullscreen mutual exclusion & listener cleanup), and updated `docs/quality/FEATURE-REGISTRY.md`.                                                                                                                                                                                                                        | Completed    |
| 19  | 2026-12-26 | Fix              | P0 Life Pop-out Background Chat Hijack & Side-by-Side Preservation Fix (`UI/UX Engineer`, `System Architect`, `QA Engineer`): isolated docked chat in `OrgChatView` (`effectiveSideBySide = isSideBySidePane                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |              | isDocked`), added pop-out context isolation + hydration gating + non-reordering `openChat(select: false)`+ Workplace-scope org thread sync + side-by-side preservation across`useOrgStore`/`DockedOrgChatPanel`/`LifeEcosystemView`, added `PopoutCardContext`+ pop-out runtime hook skipping in`Layout.tsx`/`main.tsx`, wired `initMainAdapterWithWindow`+ post-await destroyed guard in`orgCardWindowService.ts`, added sidebar `stopPropagation`+ prominent Pop-out & Back controls, and added regression tests in`orgCardPopout.dom.test.tsx`, `organizationSiderOpenChat.dom.test.tsx`, and `orgCardWindowService.test.ts`. | Completed |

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

### 8. Track B Phase 1: Unified Personal Data Layer, Triage Foundation & Core Connector Fixes

- **Date**: 2026-12-26
- **Category**: Feature
- **Summary**: Implemented Phase 1 of the Unified Personal Data Layer and Daily Triage architecture (`System Architect`):
  - **SQLite Migration v52 (`CURRENT_DB_VERSION = 52`)**: Added 4 nullable biometric columns (`resting_hr`, `hrv_ms`, `weight_kg`, `body_fat_pct`) to `eco_health_daily_logs`, idempotently recreated `eco_social_channels` to allow `'facebook'` in the `platform` `CHECK` constraint, and created 8 new tables (`eco_connected_accounts`, `eco_inbox_events`, `triage_policy_rules`, `triage_reply_outbox`, `triage_rate_limits`, `eco_account_daily_rollups`, `eco_daily_personal_digest`, `triage_audit_log`) including `web_notification_mirror` read-only providers (`whatsapp_web`, `instagram_web`, `facebook_web`, `messenger_web`) for the personal in-app Social Browser.
  - **Triage Common Module**: Added pure shared types (`packages/desktop/src/common/triage/types.ts`), fail-closed 8-gate policy evaluator + deterministic pre-filter (`triagePolicyEvaluator.ts`), and daily rollup / bracket-free Jarvis TTS digest formatters (`triageDigestRules.ts`).
  - **Triage Repository & Audit Service**: Added main-process `TriageRepository` (connected accounts, deduped `insertInboxEvent`, policy rules, fail-closed outbox state machine, persistent rate-limit/quota reservations, daily rollups/digests) and secret-redacting `TriageAuditService`.
  - **Multi-Account Gmail + Refresh Token & Connector Fixes**: Added `refreshGoogleAccessToken`, `GOOGLE_BASE_IDENTITY_SCOPES`, `GOOGLE_SERVICE_SCOPE_MAP`, `resolveGoogleOAuthScopes`, and `expiresIn`/`grantedScopes` in `googleOAuthService.ts`; updated `FreelanceConnector` (`resolveGmailAccessToken`) to resolve and auto-refresh multi-account `gmail:<email>` JSON secrets while preserving `gmail:default` backward compatibility; keyed `InstagramConnector` vault entries by `instagram:<igUserId>` with isolated per-account lookup and messaging/comments scopes; passed `restingHr` through `HealthSyncConnector`; extended onboarding credential storage (`onboardingTypes.ts`, `onboardingService.ts`, `OnboardingAccountActions.tsx`) for multi-account Gmail refresh tokens, `igUserId` slugs, and Facebook platform registration.
  - **Facebook Platform Support**: Added `'facebook'` to `EcoSocialPlatform` (`common/ecosystem/types.ts`), `SocialPlatform` (`renderer/pages/organization/dashboards/types.ts`), and `eco_social_channels`.
  - **Scheduler `connector_sync` & `briefing` Handlers**: Extended `OrgQueuedJobKind` with `'connector_sync'` and `'briefing'` and implemented `registerConnectorSyncHandler`, `registerBriefingJobHandler`, `executeOrgQueuedJob`, `tickConnectedAccountSyncs`, and default `connector_sync`/`briefing` execution in `orgMainScheduler.ts`.
  - **Dashboard Store IPC Alignment**: Aligned `useDashboardsStore.ts` to canonical `ecosystemBridge` channels (`logHabitCompletion`, `listFreelanceLeads`, etc.) with legacy fallback compatibility.
- **Files Changed**:
  - `packages/desktop/src/common/triage/index.ts` _(added)_
  - `packages/desktop/src/common/triage/types.ts` _(added)_
  - `packages/desktop/src/common/triage/triagePolicyEvaluator.ts` _(added)_
  - `packages/desktop/src/common/triage/triageDigestRules.ts` _(added)_
  - `packages/desktop/src/process/services/database/migrations/migrationsV52.ts` _(added)_
  - `packages/desktop/src/process/services/database/migrations.ts` _(modified)_
  - `packages/desktop/src/process/services/database/schema.ts` _(modified)_
  - `packages/desktop/src/process/services/triage/index.ts` _(added)_
  - `packages/desktop/src/process/services/triage/triageRepository.ts` _(added)_
  - `packages/desktop/src/process/services/triage/triageAuditService.ts` _(added)_
  - `packages/desktop/src/common/ecosystem/types.ts` _(modified)_
  - `packages/desktop/src/common/ecosystem/onboardingTypes.ts` _(added in working tree; extended for Facebook & structured secrets)_
  - `packages/desktop/src/process/services/ecosystem/ecosystemRepository.ts` _(modified)_
  - `packages/desktop/src/process/services/ecosystem/onboardingService.ts` _(added in working tree; extended for multi-account Gmail refreshToken & connected accounts)_
  - `packages/desktop/src/process/services/ecosystem/orgJobQueueService.ts` _(modified)_
  - `packages/desktop/src/process/services/oauth/googleOAuthService.ts` _(modified)_
  - `packages/desktop/src/process/services/connectors/freelanceConnector.ts` _(modified)_
  - `packages/desktop/src/process/services/connectors/instagramConnector.ts` _(modified)_
  - `packages/desktop/src/process/services/connectors/healthSyncConnector.ts` _(modified)_
  - `packages/desktop/src/process/services/org/orgMainScheduler.ts` _(modified)_
  - `packages/desktop/src/renderer/components/onboarding/OnboardingAccountActions.tsx` _(added in working tree; extended for refreshToken & `igUserId` keying)_
  - `packages/desktop/src/renderer/pages/organization/dashboards/types.ts` _(modified)_
  - `packages/desktop/src/renderer/pages/organization/dashboards/useDashboardsStore.ts` _(modified)_
  - `tests/unit/common/triage/triagePolicyEvaluator.test.ts` _(added)_
  - `tests/unit/process/triage/triageRepository.test.ts` _(added)_
  - `tests/unit/process/triage/phase1ConnectorFixes.test.ts` _(added)_
  - `tests/unit/renderer/organization/useDashboardsStoreBridge.dom.test.ts` _(added)_
  - `tests/unit/process/ecosystem/ecosystemRepository.test.ts` _(modified)_
  - `tests/unit/process/ecosystem/onboardingService.test.ts` _(added in working tree; covers `gmail:<email>` refreshToken & `igUserId`)_
- **Verification**: Implementation completed on team task board (Task `01a2affa-16d5-79a3-8757-2bf06e749453`); QA verification in progress (Task `01a2b009-cb10-7471-baa2-00e5914250e7`). Unit test coverage added in `tests/unit/common/triage/triagePolicyEvaluator.test.ts`, `tests/unit/process/triage/triageRepository.test.ts`, `tests/unit/process/triage/phase1ConnectorFixes.test.ts`, `tests/unit/renderer/organization/useDashboardsStoreBridge.dom.test.ts`, and `tests/unit/process/ecosystem/ecosystemRepository.test.ts`.

### 9. Track A: Unified Life Ecosystem Card, Docked 1:1 Org Chat Panel & Layout MCP Tools

- **Date**: 2026-12-26
- **Category**: Feature
- **Summary**: Implemented the unified Organization Life cockpit and docked 1:1 chat experience (`UI/UX Engineer`):
  - **Unified `Life` Ecosystem Card & Default View**: Added `LifeEcosystemView` with sticky header, KPI `LifeSummaryStrip`, composable `LifeWidgetFrame` cards (`lifeWidgetRegistry.tsx`, including the `DailyInboxDigestWidget` slot ready for `eco_daily_personal_digest`), in-place `LifeDrilldownDrawer`, `LifeWidgetCatalogModal` presets, and undo/redo layout persistence (`lifeLayoutRules.ts`, `useLifeLayoutStore.ts`). Added `'life'` as the default Organization view mode in `useOrgStore.ts` and `organization/index.tsx` (preserving `?tab=*` widget deep links) and promoted `Life` as the primary card in `OrganizationSiderContent.tsx` with a collapsible/reorderable secondary views strip.
  - **Docked 1:1 Organization Chat Panel (`OrgCardShell`)**: Added `OrgCardShell`, `DockedOrgChatPanel`, `DockedTargetPicker`, `DockedContextChip`, `LayoutActionReceiptCard`, `useDockedOrgChatStore`, and `useOrgCardContextStore` (left/right docking flip, resize handle, collapse rail, single teammate/person picker, toggleable live screen context injection via `OrgChatView` `variant="docked"` + `extraSystemContext`, and 1-click Undo receipts). Wrapped Life, Org views (`organization/index.tsx`), `/today`, `/org-health`, `/automation`, and `/costs` with `OrgCardShell`.
  - **Chat-Driven Layout MCP Tools**: Added `cardCommandProtocol.ts`, registered `organize_org_card_layout` and `organize_sidebar_cards` in `orgServer.ts`, and implemented serialized execution + `org.layoutChanged` event emission with undoable receipts in `orgStateToolExecutor.ts`.
  - **13-Locale i18n & Feature Registry**: Added `life.*` keys across all 13 `ecosystem.json` locale files, `dockedChat.*` keys across all 13 `org.json` locale files, regenerated `i18n-keys.d.ts`, and added two Verified rows to `docs/quality/FEATURE-REGISTRY.md`.
- **Files Changed**:
  - `packages/desktop/src/common/lifeos/lifeLayoutRules.ts` _(added)_
  - `packages/desktop/src/common/lifeos/cardCommandProtocol.ts` _(added)_
  - `packages/desktop/src/process/resources/builtinMcp/orgServer.ts` _(modified)_
  - `packages/desktop/src/process/services/org/orgStateToolExecutor.ts` _(modified)_
  - `packages/desktop/src/renderer/pages/organization/ecosystem/dashboards/Life/index.ts` _(added)_
  - `packages/desktop/src/renderer/pages/organization/ecosystem/dashboards/Life/LifeEcosystemView.tsx` _(added)_
  - `packages/desktop/src/renderer/pages/organization/ecosystem/dashboards/Life/LifeEcosystem.module.css` _(added)_
  - `packages/desktop/src/renderer/pages/organization/ecosystem/dashboards/Life/LifeSummaryStrip.tsx` _(added)_
  - `packages/desktop/src/renderer/pages/organization/ecosystem/dashboards/Life/LifeWidgetFrame.tsx` _(added)_
  - `packages/desktop/src/renderer/pages/organization/ecosystem/dashboards/Life/LifeDrilldownDrawer.tsx` _(added)_
  - `packages/desktop/src/renderer/pages/organization/ecosystem/dashboards/Life/LifeWidgetCatalogModal.tsx` _(added)_
  - `packages/desktop/src/renderer/pages/organization/ecosystem/dashboards/Life/lifeWidgetRegistry.tsx` _(added)_
  - `packages/desktop/src/renderer/pages/organization/ecosystem/dashboards/index.ts` _(modified)_
  - `packages/desktop/src/renderer/pages/organization/ecosystem/store/useLifeLayoutStore.ts` _(added)_
  - `packages/desktop/src/renderer/pages/organization/ecosystem/store/useDockedOrgChatStore.ts` _(added)_
  - `packages/desktop/src/renderer/pages/organization/ecosystem/store/useOrgCardContextStore.ts` _(added)_
  - `packages/desktop/src/renderer/pages/organization/ecosystem/store/index.ts` _(modified)_
  - `packages/desktop/src/renderer/pages/organization/rightSidebar/DockedOrgChat/index.ts` _(added)_
  - `packages/desktop/src/renderer/pages/organization/rightSidebar/DockedOrgChat/OrgCardShell.tsx` _(added)_
  - `packages/desktop/src/renderer/pages/organization/rightSidebar/DockedOrgChat/DockedOrgChatPanel.tsx` _(added)_
  - `packages/desktop/src/renderer/pages/organization/rightSidebar/DockedOrgChat/DockedOrgChat.module.css` _(added)_
  - `packages/desktop/src/renderer/pages/organization/rightSidebar/DockedOrgChat/DockedTargetPicker.tsx` _(added)_
  - `packages/desktop/src/renderer/pages/organization/rightSidebar/DockedOrgChat/DockedContextChip.tsx` _(added)_
  - `packages/desktop/src/renderer/pages/organization/rightSidebar/DockedOrgChat/LayoutActionReceiptCard.tsx` _(added)_
  - `packages/desktop/src/renderer/components/layout/Sider/OrganizationSiderContent.tsx` _(modified)_
  - `packages/desktop/src/renderer/pages/organization/index.tsx` _(modified)_
  - `packages/desktop/src/renderer/pages/organization/store/useOrgStore.ts` _(modified)_
  - `packages/desktop/src/renderer/pages/organization/components/OrgChatView.tsx` _(modified)_
  - `packages/desktop/src/renderer/pages/organization/AutomationDashboard.tsx` _(modified)_
  - `packages/desktop/src/renderer/pages/organization/OrgHealthDashboard.tsx` _(modified)_
  - `packages/desktop/src/renderer/pages/costs/CostsPage.tsx` _(modified)_
  - `packages/desktop/src/renderer/pages/today/TodayPage.tsx` _(modified)_
  - `packages/desktop/src/renderer/services/i18n/i18n-keys.d.ts` _(modified)_
  - `packages/desktop/src/renderer/services/i18n/locales/{de-DE,en-US,es-ES,fa-IR,fr-FR,ja-JP,ko-KR,pt-BR,ru-RU,tr-TR,uk-UA,zh-CN,zh-TW}/ecosystem.json` _(13 files modified)_
  - `packages/desktop/src/renderer/services/i18n/locales/{de-DE,en-US,es-ES,fa-IR,fr-FR,ja-JP,ko-KR,pt-BR,ru-RU,tr-TR,uk-UA,zh-CN,zh-TW}/org.json` _(13 files modified)_
  - `docs/quality/FEATURE-REGISTRY.md` _(modified)_
  - `tests/unit/common/lifeos/lifeLayoutRules.test.ts` _(added)_
  - `tests/unit/process/orgLayoutToolExecutor.test.ts` _(added)_
  - `tests/unit/renderer/ecosystem/lifeEcosystemView.dom.test.tsx` _(added)_
  - `tests/unit/renderer/organization/dockedOrgChat.dom.test.tsx` _(added)_
  - `tests/unit/renderer/organization/organizationSiderOpenChat.dom.test.tsx` _(modified)_
- **Verification**: Track A build recorded on team task board (Task `01a2affa-15fd-73a3-a29e-a27074b3a706`) and registered as Verified in `docs/quality/FEATURE-REGISTRY.md` with unit/DOM test coverage in `tests/unit/common/lifeos/lifeLayoutRules.test.ts`, `tests/unit/process/orgLayoutToolExecutor.test.ts`, `tests/unit/renderer/ecosystem/lifeEcosystemView.dom.test.tsx`, `tests/unit/renderer/organization/dockedOrgChat.dom.test.tsx`, and `tests/unit/renderer/organization/organizationSiderOpenChat.dom.test.tsx`.

### 10. Track B: In-App Social Browser, Notification Capture & Guardrailed Reply Execution

- **Date**: 2026-12-26
- **Category**: Feature
- **Summary**: Implemented the local in-app Social Browser hub for personal multi-account messaging (`Agent Reliability Engineer`):
  - **Multi-Account Persistent Browser Tabs & Partition Isolation**: Added `SocialBrowserManager`, `accountStore.ts`, `rules.ts`, and `SocialBrowserHub` / `AccountSidebar` / `AddAccountModal` using isolated persistent Electron session partitions (`persist:social-<provider>-<accountId>`) across WhatsApp Web, Instagram, Facebook, and Messenger, with add/remove/rename, reload, per-account mute, global pause, and `mainWindowLifecycle.ts` window binding.
  - **Allowlisted Notification Capture & SQLite v52 Persistence**: Added `socialBrowserPreload.ts` (registered in `electron.vite.config.ts`) and `notificationCapture.ts` to grant notification permissions strictly for allowlisted origins, intercept Web `Notification` / ServiceWorker `showNotification`, truncate snippets (280 chars), parse unread badge counts from page titles, deduplicate events, and persist into `eco_inbox_events` + `triage_*` tables via `inboxSink.ts` and `triageStore.ts`.
  - **Safe Draft Prefill & Guardrailed Reply Execution**: Added `draftPrefill.ts` + `SafeDraftPrefillDrawer.tsx` (navigates and prefills the composer for manual send) plus `sendPolicy.ts`, `sendExecution.ts`, and `SendPolicyConsentModal.tsx` implementing approved send and whitelisted auto stock replies with explicit ban-risk consent (`BAN_RISK_CONSENT_VERSION`), intended-recipient verification, site challenge/login-wall detection, risk-flag blocking, rate caps (1/contact/24h, 10/account/hr), auto-trip failure breaker (threshold 3), per-account kill switch, and queryable audit logs.
  - **IPC Bridge, Routing, 13-Locale i18n & Feature Registry**: Wired `socialBrowserBridge.ts`, `bridge/index.ts`, `preload/main.ts`, `common/types/platform/electron.ts`, `/social-browser` in `Router.tsx` and `navigation.ts`, added the `socialBrowser` i18n namespace across `i18n-config.json`, all 13 locales (`socialBrowser.json` + `index.ts`), and `i18n-keys.d.ts`, and registered the Verified row in `docs/quality/FEATURE-REGISTRY.md`.
- **Files Changed**:
  - `packages/desktop/src/common/socialBrowser/index.ts` _(added)_
  - `packages/desktop/src/common/socialBrowser/types.ts` _(added)_
  - `packages/desktop/src/common/socialBrowser/ipcContract.ts` _(added)_
  - `packages/desktop/src/common/socialBrowser/rules.ts` _(added)_
  - `packages/desktop/src/common/socialBrowser/sendPolicy.ts` _(added)_
  - `packages/desktop/src/preload/socialBrowserPreload.ts` _(added)_
  - `packages/desktop/electron.vite.config.ts` _(modified)_
  - `packages/desktop/src/preload/main.ts` _(modified)_
  - `packages/desktop/src/common/types/platform/electron.ts` _(modified)_
  - `packages/desktop/src/process/bridge/socialBrowserBridge.ts` _(added)_
  - `packages/desktop/src/process/bridge/index.ts` _(modified)_
  - `packages/desktop/src/process/utils/mainWindowLifecycle.ts` _(modified)_
  - `packages/desktop/src/process/services/socialBrowser/index.ts` _(added)_
  - `packages/desktop/src/process/services/socialBrowser/socialBrowserManager.ts` _(added)_
  - `packages/desktop/src/process/services/socialBrowser/accountStore.ts` _(added)_
  - `packages/desktop/src/process/services/socialBrowser/notificationCapture.ts` _(added)_
  - `packages/desktop/src/process/services/socialBrowser/inboxSink.ts` _(added)_
  - `packages/desktop/src/process/services/socialBrowser/draftPrefill.ts` _(added)_
  - `packages/desktop/src/process/services/socialBrowser/sendExecution.ts` _(added)_
  - `packages/desktop/src/process/services/socialBrowser/triageStore.ts` _(added)_
  - `packages/desktop/src/renderer/pages/organization/socialBrowser/index.ts` _(added)_
  - `packages/desktop/src/renderer/pages/organization/socialBrowser/SocialBrowserPage.tsx` _(added)_
  - `packages/desktop/src/renderer/pages/organization/socialBrowser/SocialBrowserHub.tsx` _(added)_
  - `packages/desktop/src/renderer/pages/organization/socialBrowser/AccountSidebar.tsx` _(added)_
  - `packages/desktop/src/renderer/pages/organization/socialBrowser/AddAccountModal.tsx` _(added)_
  - `packages/desktop/src/renderer/pages/organization/socialBrowser/SafeDraftPrefillDrawer.tsx` _(added)_
  - `packages/desktop/src/renderer/pages/organization/socialBrowser/SendPolicyConsentModal.tsx` _(added)_
  - `packages/desktop/src/renderer/pages/organization/socialBrowser/useSocialBrowser.ts` _(added)_
  - `packages/desktop/src/renderer/components/layout/Router.tsx` _(modified)_
  - `packages/desktop/src/renderer/utils/navigation.ts` _(modified)_
  - `packages/desktop/src/common/config/i18n-config.json` _(modified)_
  - `packages/desktop/src/renderer/services/i18n/i18n-keys.d.ts` _(modified)_
  - `packages/desktop/src/renderer/services/i18n/locales/{de-DE,en-US,es-ES,fa-IR,fr-FR,ja-JP,ko-KR,pt-BR,ru-RU,tr-TR,uk-UA,zh-CN,zh-TW}/socialBrowser.json` _(13 files added)_
  - `packages/desktop/src/renderer/services/i18n/locales/{de-DE,en-US,es-ES,fa-IR,fr-FR,ja-JP,ko-KR,pt-BR,ru-RU,tr-TR,uk-UA,zh-CN,zh-TW}/index.ts` _(13 files modified)_
  - `docs/quality/FEATURE-REGISTRY.md` _(modified)_
  - `tests/unit/common/socialBrowser/socialBrowserRules.test.ts` _(added)_
  - `tests/unit/process/socialBrowser/socialBrowserManager.test.ts` _(added)_
  - `tests/unit/process/socialBrowser/socialBrowserPersistence.test.ts` _(added)_
  - `tests/unit/renderer/socialBrowser/SocialBrowserHub.dom.test.tsx` _(added)_
- **Verification**: Implemented under Task `01a2affa-1853-7e61-85d8-7c27875c1f1a` and registered as Verified in `docs/quality/FEATURE-REGISTRY.md` with unit, SQLite v52 persistence, and DOM test coverage in `tests/unit/common/socialBrowser/socialBrowserRules.test.ts`, `tests/unit/process/socialBrowser/socialBrowserManager.test.ts`, `tests/unit/process/socialBrowser/socialBrowserPersistence.test.ts`, and `tests/unit/renderer/socialBrowser/SocialBrowserHub.dom.test.tsx`.

### 11. Track B Phase 2+3: Read-Only Multi-Account Adapters, 2-Stage Triage Classifier & Daily Personal Digest

- **Date**: 2026-12-26
- **Category**: Feature
- **Summary**: Implemented Phase 2 (read-only multi-account ingestion) and Phase 3 (2-stage classifier, daily personal digest, briefing/Jarvis/IPC surfaces) of the Unified Personal Data Layer (`System Architect`):
  - **Microsoft OAuth & Read-Only Mail / Social Adapters**: Added `microsoftOAuthService.ts` (`MICROSOFT_MAIL_SCOPES`, browser OAuth login + refresh token flow), read-only mail adapters under `connectors/mail/` (`gmailAdapter.ts`, `outlookAdapter.ts`, `imapAdapter.ts` TLS read-only fetcher, `mailNotificationParser.ts` address/social-mirror parser, `types.ts`, `index.ts`), `facebookPageConnector.ts` (Page messages & comments), and `instagramConnector.ts` (`syncAccountInboxActivity` for per-`igUserId` DMs, comments, and mentions).
  - **Health Connect Batch HTTP Route**: Added `POST /api/org-remote/companion/v1/health-connect` in `orgRemoteServer.ts` (enforcing `telemetry:write` companion grant scope and mirroring into `companionSync`) and extended `HealthConnectPayload` / `HealthSyncConnector` with `hrvMs`, `weightKg`, and `bodyFatPct`.
  - **Triage Ingest, 2-Stage Classifier & Personal Digest Services**: Added `TriageIngestService` (routing Gmail/Outlook/IMAP/Instagram/Facebook syncs through `ConnectorRuntime` breakers and `ConnectorCredentialVault`), `TriageClassifierService` (deterministic pre-filter rules first, then zero-tool batched micro-LLM pass of `CLASSIFIER_BATCH_SIZE = 15` under `orgBudgetGuard` cap), and `PersonalDigestService` (persisting `eco_account_daily_rollups` + `eco_daily_personal_digest` including `web_notification_mirror` Social Browser accounts, and emitting triage alerts via `orgNotificationCenter`).
  - **Notification Center, Scheduler & Morning Briefing Integration**: Added `triage_digest_ready`, `triage_urgent_message`, `triage_approval_needed`, and `triage_auth_expired` event types/defaults in `orgNotificationCenter.ts`; wired default `orgMainScheduler.ts` `connector_sync` handler to `triageIngestService.syncAccount` and default `briefing` handler to `personalDigestService` + `morningBriefingService`; attached cached `personalDigest` (<5ms offline-first SQLite read) and bracket-free spoken summary in `morningBriefingService.ts`.
  - **6 New Ecosystem IPC Methods**: Exposed `ecosystem:getDailyPersonalDigest`, `ecosystem:refreshDailyPersonalDigest`, `ecosystem:listConnectedAccounts`, `ecosystem:listInboxEvents`, `ecosystem:recordInboxFeedback`, and `ecosystem:syncConnectedAccount` across `ecosystemBridge.ts`, `preload/main.ts`, `common/types/platform/electron.ts`, and `common/adapter/ipcBridge.ts`.
  - **Renderer Digest Card, Jarvis Command, 13-Locale i18n & Feature Registry**: Added the Personal Inbox & Social Digest card (Mail, Messaging, Facebook/Instagram + per-account tags) to `MorningBriefingView.tsx`, added the `'personalDigest'` Jarvis command in `capabilities.ts` and `useJarvisController.ts` (bracket-free TTS), added 11 `briefing.personalDigest*` keys across all 13 `ecosystem.json` locale files + `i18n-keys.d.ts`, and registered the Verified Personal Data Layer & Triage Digest row in `docs/quality/FEATURE-REGISTRY.md`.
- **Files Changed**:
  - `packages/desktop/src/process/services/oauth/microsoftOAuthService.ts` _(added)_
  - `packages/desktop/src/process/services/connectors/mail/index.ts` _(added)_
  - `packages/desktop/src/process/services/connectors/mail/types.ts` _(added)_
  - `packages/desktop/src/process/services/connectors/mail/mailNotificationParser.ts` _(added)_
  - `packages/desktop/src/process/services/connectors/mail/gmailAdapter.ts` _(added)_
  - `packages/desktop/src/process/services/connectors/mail/outlookAdapter.ts` _(added)_
  - `packages/desktop/src/process/services/connectors/mail/imapAdapter.ts` _(added)_
  - `packages/desktop/src/process/services/connectors/facebookPageConnector.ts` _(added)_
  - `packages/desktop/src/process/services/connectors/instagramConnector.ts` _(modified)_
  - `packages/desktop/src/process/services/connectors/healthSyncConnector.ts` _(modified)_
  - `packages/desktop/src/process/services/triage/triageIngestService.ts` _(added)_
  - `packages/desktop/src/process/services/triage/triageClassifierService.ts` _(added)_
  - `packages/desktop/src/process/services/triage/personalDigestService.ts` _(added)_
  - `packages/desktop/src/process/services/triage/index.ts` _(added in Phase 1; extended with Phase 2+3 exports)_
  - `packages/desktop/src/process/services/org/orgRemoteServer.ts` _(modified)_
  - `packages/desktop/src/process/services/org/orgNotificationCenter.ts` _(modified)_
  - `packages/desktop/src/process/services/org/orgMainScheduler.ts` _(modified)_
  - `packages/desktop/src/process/services/ecosystem/morningBriefingService.ts` _(modified)_
  - `packages/desktop/src/process/bridge/ecosystemBridge.ts` _(modified)_
  - `packages/desktop/src/common/adapter/ipcBridge.ts` _(modified)_
  - `packages/desktop/src/preload/main.ts` _(modified)_
  - `packages/desktop/src/common/types/platform/electron.ts` _(modified)_
  - `packages/desktop/src/renderer/pages/organization/ecosystem/briefing/MorningBriefingView.tsx` _(modified)_
  - `packages/desktop/src/renderer/pages/jarvis/capabilities.ts` _(modified)_
  - `packages/desktop/src/renderer/pages/jarvis/useJarvisController.ts` _(modified)_
  - `packages/desktop/src/renderer/services/i18n/i18n-keys.d.ts` _(modified)_
  - `packages/desktop/src/renderer/services/i18n/locales/{de-DE,en-US,es-ES,fa-IR,fr-FR,ja-JP,ko-KR,pt-BR,ru-RU,tr-TR,uk-UA,zh-CN,zh-TW}/ecosystem.json` _(13 files modified)_
  - `docs/quality/FEATURE-REGISTRY.md` _(modified)_
  - `tests/unit/process/triage/phase2Adapters.test.ts` _(added)_
  - `tests/unit/process/triage/phase3ClassifierAndDigest.test.ts` _(added)_
- **Verification**: Implemented under Task `01a2b009-ca9c-7882-86c8-d59aca394695` and registered as Verified in `docs/quality/FEATURE-REGISTRY.md` with unit test coverage in `tests/unit/process/triage/phase2Adapters.test.ts` and `tests/unit/process/triage/phase3ClassifierAndDigest.test.ts`.

### 12. Track A QA Fixes: Docked Chat Stream Stability, `orgViewMode` Guard, Widget Error i18n & Deep-Link / Undo Persistence

- **Date**: 2026-12-26
- **Category**: Fix
- **Summary**: Follow-up reliability and UX fixes for Track A (`Agent Reliability Engineer`):
  - **Docked Chat View Isolation**: Updated `DockedOrgChatPanel.tsx` to pass `{ scope: 'organization', select: false }` to `openChat` so opening or switching 1:1 docked chats never hijacks `orgViewMode`.
  - **Mounted Stream Preservation on Flip & Collapse**: Kept `DockedOrgChatPanel` in a single stable slot inside `OrgCardShell.tsx` (flipping sides via CSS `.shellDockLeft` `flex-direction: row-reverse`) and hid the embedded `OrgChatView` with `.hiddenKeepMounted` when collapsed so active streams remain mounted without dropping.
  - **Localized `WidgetErrorBoundary`**: Wired `WidgetErrorBoundary` in `LifeWidgetFrame.tsx` to use i18n keys (`common.retry` and `common.unknownError`) instead of hardcoded fallback text.
  - **Unified `?tab=` Deep-Link Resolution**: Delegated `?tab=` validation in `organization/index.tsx` to `resolveLegacyTabToWidgetId` and mapped `daily_inbox_digest` with `legacyTab: 'inbox'` in `lifeLayoutRules.ts`.
  - **Undo Stack LocalStorage Mirror**: Mirrored `useLifeLayoutStore` `undoStack` to `localStorage` (`LIFE_LAYOUT_UNDO_STORAGE_KEY`) and hydrated it on startup so 1-click layout undo survives reload.
  - **QA Verification Test Suite**: Added `tests/unit/renderer/organization/trackAQaVerification.dom.test.tsx` covering stream preservation on flip/collapse, `openChat` `select: false`, `org.layoutChanged` 1-click Undo receipts, per-widget `WidgetErrorBoundary` isolation + retry, and `DailyInboxDigestWidget` fallback/live counts.
- **Files Changed**:
  - `packages/desktop/src/common/lifeos/lifeLayoutRules.ts` _(added in Track A; updated `daily_inbox_digest` `legacyTab: 'inbox'` + `resolveLegacyTabToWidgetId`)_
  - `packages/desktop/src/renderer/pages/organization/index.tsx` _(modified)_
  - `packages/desktop/src/renderer/pages/organization/ecosystem/dashboards/Life/LifeWidgetFrame.tsx` _(added in Track A; updated `WidgetErrorBoundary` i18n props)_
  - `packages/desktop/src/renderer/pages/organization/ecosystem/store/useLifeLayoutStore.ts` _(added in Track A; mirrored `undoStack` to `localStorage`)_
  - `packages/desktop/src/renderer/pages/organization/rightSidebar/DockedOrgChat/DockedOrgChatPanel.tsx` _(added in Track A; `openChat` `select: false` + `.hiddenKeepMounted`)_
  - `packages/desktop/src/renderer/pages/organization/rightSidebar/DockedOrgChat/OrgCardShell.tsx` _(added in Track A; single stable panel slot + `.shellDockLeft`)_
  - `packages/desktop/src/renderer/pages/organization/rightSidebar/DockedOrgChat/DockedOrgChat.module.css` _(added in Track A; `.shellDockLeft` & `.hiddenKeepMounted`)_
  - `tests/unit/renderer/organization/trackAQaVerification.dom.test.tsx` _(added)_
- **Verification**: Verified via `tests/unit/renderer/organization/trackAQaVerification.dom.test.tsx`.

### 13. Track B Phase 1 QA Fixes: FK-Safe v52, Policy Hardening, Atomic Outbox/Quota & Connector Fixes

- **Date**: 2026-12-26
- **Category**: Fix
- **Summary**: Hardening and bug fixes from Track B Phase 1 QA verification (`QA Engineer`):
  - **FK-Safe Migration v52 & `ensureSchema`**: Toggled `PRAGMA foreign_keys = OFF` around `eco_social_channels` table recreation in `migrationsV52.ts` (throwing cleanly if an active transaction prevents toggling) and guarded `TriageRepository.ensureSchema` with FK-safe save/restore.
  - **Fail-Closed Policy & Anti-Spoofing Hardening**: Added `NEVER_AUTO_CATEGORIES` and restricted `whitelist_auto` rules (both in `triagePolicyEvaluator.ts` and `TriageRepository.upsertPolicyRule`) so `urgent` and `needs_reply` can never be auto-sent; hardened `OTP_PATTERN_RE`; elevated `group_chat` to hard-never; fixed sender-name spoofing in `matchesSenderPattern`.
  - **Atomic Outbox CAS & Send Quota**: Hardened `tryClaimOutboxForSend` compare-and-swap + `recoverStuckSendingRecords` grace window and made `checkAndReserveSendQuota` atomic in `triageRepository.ts`.
  - **Gmail Refresh Leak, Lazy Env & Expired Token Fail-Fast**: Isolated `JSON.parse` in `FreelanceConnector.resolveGmailAccessToken` so refresh/vault failures never fall through or leak JSON/`refreshToken` as a `Bearer` header, added expired-token fail-fast when no `refreshToken` is available, and converted `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` in `googleOAuthService.ts` to lazy runtime env lookups (`getGoogleClientId`/`getGoogleClientSecret`).
  - **Account Lifecycle & Multi-Account Normalization**: Updated `onboardingService.deleteConnectorCredential` to disable the corresponding `eco_connected_accounts` row, normalized `instagram:` prefixes across `instagramConnector.ts`, and added an empty-slug `'default'` fallback for Instagram onboarding in `OnboardingAccountActions.tsx`.
- **Files Changed**:
  - `packages/desktop/src/process/services/database/migrations/migrationsV52.ts` _(updated)_
  - `packages/desktop/src/process/services/triage/triageRepository.ts` _(updated)_
  - `packages/desktop/src/common/triage/triagePolicyEvaluator.ts` _(updated)_
  - `packages/desktop/src/process/services/connectors/freelanceConnector.ts` _(modified)_
  - `packages/desktop/src/process/services/oauth/googleOAuthService.ts` _(modified)_
  - `packages/desktop/src/process/services/ecosystem/onboardingService.ts` _(updated)_
  - `packages/desktop/src/process/services/connectors/instagramConnector.ts` _(modified)_
  - `packages/desktop/src/renderer/components/onboarding/OnboardingAccountActions.tsx` _(updated)_
  - `tests/unit/common/triage/triagePolicyEvaluator.test.ts` _(updated)_
  - `tests/unit/process/triage/triageRepository.test.ts` _(updated)_
  - `tests/unit/process/triage/phase1ConnectorFixes.test.ts` _(updated)_
- **Verification**: Completed under QA Task `01a2b009-cb10-7471-baa2-00e5914250e7` with expanded unit tests in `triagePolicyEvaluator.test.ts`, `triageRepository.test.ts`, and `phase1ConnectorFixes.test.ts`.

### 14. Social Browser QA Fixes: Origin Spoofing Mitigation, Partition IPC Isolation, SQLite Halt Sync & Token Fixes

- **Date**: 2026-12-26
- **Category**: Fix
- **Summary**: Security, persistence, and styling fixes from Social Browser QA verification (`UI/UX Engineer`):
  - **Notification Origin Spoofing Fix**: Replaced page-spoofable notification forwarding with a private `MessageChannel` bridge (`rules.ts`, `socialBrowserPreload.ts`) and validated partition notifications against the authoritative `event.sender.getURL()` / `WebContents.getURL()` in `socialBrowserBridge.ts` and `socialBrowserManager.ts`.
  - **Host IPC Partition Isolation & Approved-Send Guard**: Blocked social partition `webContents` (`manager.isPartitionWebContents(event.sender.id)`) from invoking host control IPC channels and forced `isAutoStockReply: false` on `SOCIAL_BROWSER_CHANNELS.EXECUTE_APPROVED_SEND` in `socialBrowserBridge.ts`.
  - **SQLite Sync for Auto-Trip & Challenge Halt**: Synced auto-trip breaker and challenge/login-wall halt states to SQLite via `triageStore` in `socialBrowserManager.ts`.
  - **Header-Only Recipient Verification**: Hardened `sendExecution.ts` so recipient verification strictly requires the active conversation chat header title and never falls back to a generic `pageTitle`.
  - **UnoCSS Semantic Token Fixes & Bridge Tests**: Replaced non-semantic styling across `SocialBrowserHub.tsx`, `AccountSidebar.tsx`, `SafeDraftPrefillDrawer.tsx`, and `SendPolicyConsentModal.tsx` with semantic UnoCSS tokens, and added `tests/unit/process/socialBrowser/socialBrowserBridge.test.ts`.
- **Files Changed**:
  - `packages/desktop/src/common/socialBrowser/rules.ts` _(updated)_
  - `packages/desktop/src/preload/socialBrowserPreload.ts` _(updated)_
  - `packages/desktop/src/process/bridge/socialBrowserBridge.ts` _(updated)_
  - `packages/desktop/src/process/services/socialBrowser/socialBrowserManager.ts` _(updated)_
  - `packages/desktop/src/process/services/socialBrowser/sendExecution.ts` _(updated)_
  - `packages/desktop/src/renderer/pages/organization/socialBrowser/SocialBrowserHub.tsx` _(updated)_
  - `packages/desktop/src/renderer/pages/organization/socialBrowser/AccountSidebar.tsx` _(updated)_
  - `packages/desktop/src/renderer/pages/organization/socialBrowser/SafeDraftPrefillDrawer.tsx` _(updated)_
  - `packages/desktop/src/renderer/pages/organization/socialBrowser/SendPolicyConsentModal.tsx` _(updated)_
  - `tests/unit/process/socialBrowser/socialBrowserBridge.test.ts` _(added)_
  - `tests/unit/common/socialBrowser/socialBrowserRules.test.ts` _(updated)_
  - `tests/unit/process/socialBrowser/socialBrowserManager.test.ts` _(updated)_
  - `tests/unit/renderer/socialBrowser/SocialBrowserHub.dom.test.tsx` _(updated)_
- **Verification**: Verified via `socialBrowserBridge.test.ts`, `socialBrowserRules.test.ts`, `socialBrowserManager.test.ts`, and `SocialBrowserHub.dom.test.tsx`.

### 15. Track B Phase 5a: Multi-Account Connected Accounts Hub & Account Lifecycle IPCs

- **Date**: 2026-12-26
- **Category**: Feature
- **Summary**: Implemented the user-facing Connected Accounts Hub and account lifecycle management (`System Architect`):
  - **Main-Process `ConnectedAccountService`**: Added `connectedAccountService.ts` (exported via `triage/index.ts`) supporting enable/pause toggles (`setAccountEnabled`), account removal with credential vault cleanup (`removeConnectedAccount`), and structured connection flows for IMAP (`connectImapAccount`), Outlook (`connectOutlookAccount`), Facebook Pages (`connectFacebookPageAccount`), Instagram (`connectInstagramAccount`), and Health Connect (`connectHealthAccount`), backed by 5 new input types in `common/triage/types.ts`.
  - **7 Account Lifecycle IPCs**: Added `ecosystem:setConnectedAccountEnabled`, `ecosystem:removeConnectedAccount`, `ecosystem:connectImapAccount`, `ecosystem:connectOutlookAccount`, `ecosystem:connectFacebookPageAccount`, `ecosystem:connectInstagramAccount`, and `ecosystem:connectHealthAccount` across `ecosystemBridge.ts`, `preload/main.ts`, `common/types/platform/electron.ts`, and `common/adapter/ipcBridge.ts`.
  - **Connected Accounts Hub UI & Settings Entry Point**: Added `ConnectedAccountsHub.tsx` and `AddConnectedAccountModal.tsx` (exported from `connectors/index.ts`), mounted `<ConnectedAccountsHub />` inside `ConnectorsHubView.tsx`, and added a deep-linkable Connected Accounts tab (`?tab=accounts`) in `ToolsSettings/index.tsx`.
  - **13-Locale i18n, Feature Registry & Tests**: Added `ecosystem.connectors.accounts.*` translation keys across all 13 `ecosystem.json` locale files + `i18n-keys.d.ts`, updated the Unified Personal Data Layer row in `docs/quality/FEATURE-REGISTRY.md`, and added `connectedAccountService.test.ts` and `connectedAccountsHub.dom.test.tsx`.
- **Files Changed**:
  - `packages/desktop/src/common/triage/types.ts` _(extended with 5 `Connect*AccountInput` types)_
  - `packages/desktop/src/process/services/triage/connectedAccountService.ts` _(added)_
  - `packages/desktop/src/process/services/triage/index.ts` _(extended with `connectedAccountService` export)_
  - `packages/desktop/src/process/bridge/ecosystemBridge.ts` _(modified)_
  - `packages/desktop/src/common/adapter/ipcBridge.ts` _(modified)_
  - `packages/desktop/src/preload/main.ts` _(modified)_
  - `packages/desktop/src/common/types/platform/electron.ts` _(modified)_
  - `packages/desktop/src/renderer/pages/organization/ecosystem/connectors/ConnectedAccountsHub.tsx` _(added)_
  - `packages/desktop/src/renderer/pages/organization/ecosystem/connectors/AddConnectedAccountModal.tsx` _(added)_
  - `packages/desktop/src/renderer/pages/organization/ecosystem/connectors/index.ts` _(modified)_
  - `packages/desktop/src/renderer/pages/organization/ecosystem/connectors/ConnectorsHubView.tsx` _(modified)_
  - `packages/desktop/src/renderer/pages/settings/ToolsSettings/index.tsx` _(modified)_
  - `packages/desktop/src/renderer/services/i18n/i18n-keys.d.ts` _(modified)_
  - `packages/desktop/src/renderer/services/i18n/locales/{de-DE,en-US,es-ES,fa-IR,fr-FR,ja-JP,ko-KR,pt-BR,ru-RU,tr-TR,uk-UA,zh-CN,zh-TW}/ecosystem.json` _(13 files modified)_
  - `docs/quality/FEATURE-REGISTRY.md` _(modified)_
  - `tests/unit/process/triage/connectedAccountService.test.ts` _(added)_
  - `tests/unit/renderer/ecosystem/connectedAccountsHub.dom.test.tsx` _(added)_
- **Verification**: Verified via `tests/unit/process/triage/connectedAccountService.test.ts` and `tests/unit/renderer/ecosystem/connectedAccountsHub.dom.test.tsx`, and registered as Verified in `docs/quality/FEATURE-REGISTRY.md`.

### 16. Track B Phase 2+3 QA Fixes, Social Browser UI Polish & Phase 5a QA Fixes

- **Date**: 2026-12-26
- **Category**: Fix
- **Summary**: Combined hardening fixes for Track B Phase 2+3 (`QA Engineer`) plus Social Browser UI polish and Phase 5a / `mobileAndIntegrations` QA fixes (`UI/UX Engineer`):
  - **Shared Gmail Token Resolver & Cursor Resilience**: Added `connectors/mail/gmailTokenResolver.ts` (exported via `mail/index.ts`) used by both `gmailAdapter.ts` and `freelanceConnector.ts`, and added Gmail 404 `historyId` cursor reset in `gmailAdapter.ts`.
  - **IMAP, Outlook, Facebook & Instagram Connector Hardening**: Added IMAP CRLF injection guard, `LOGIN` 401 classification, and `UIDVALIDITY`/incremental slice fixes in `imapAdapter.ts`; added Outlook 410 delta reset in `outlookAdapter.ts` and lazy `MICROSOFT_CLIENT_ID`/`TENANT_ID` getters in `microsoftOAuthService.ts`; switched `facebookPageConnector.ts` and `instagramConnector.ts` to `Authorization: Bearer` headers with token safety and `access_token` error redaction.
  - **Classifier, Digest, Ingest & Briefing Fixes**: Recorded Stage-2 LLM spend to the budget ledger, sanitized prompt tags, and unified fallback behavior in `triageClassifierService.ts`; scoped `PersonalDigestService` outbox counts by date and wired singleton `orgNotificationCenter`; fixed `TriageIngestService` provider dispatch, `lastError`, and `lastSyncedAt` updates; upgraded `stripTriageSpokenBrackets` in `triageDigestRules.ts` to strip nested brackets iteratively; switched the personal digest card in `MorningBriefingView.tsx` to container-query `hubStyles.fluidCompactGrid`.
  - **Social Browser UI Polish**: Added accessible `aria-label` attributes to icon-only buttons and isolated `clearSessionOnDelete` state per account row in `AccountSidebar.tsx`; migrated toast feedback to `Message.useMessage()` across `SocialBrowserHub.tsx`, `SafeDraftPrefillDrawer.tsx`, and `SendPolicyConsentModal.tsx` (plus reload `aria-label` in `SocialBrowserHub.tsx`).
  - **Phase 5a & `mobileAndIntegrations` QA Fixes**: Switched `DockedOrgChatPanel.tsx` pop-out navigation to `globalNavigate`, updated `mobileAndIntegrations.dom.test.tsx` to preserve store exports via `importOriginal`, added per-card Social Browser button + IPC error catches in `ConnectedAccountsHub.tsx`, added `finally` secret scrubbing and re-auth field locking in `AddConnectedAccountModal.tsx`, and fixed the `useEffect` dependency array in `ToolsSettings/index.tsx`.
- **Files Changed**:
  - `packages/desktop/src/process/services/connectors/mail/gmailTokenResolver.ts` _(added)_
  - `packages/desktop/src/process/services/connectors/mail/index.ts` _(updated)_
  - `packages/desktop/src/process/services/connectors/mail/gmailAdapter.ts` _(updated)_
  - `packages/desktop/src/process/services/connectors/freelanceConnector.ts` _(modified)_
  - `packages/desktop/src/process/services/connectors/mail/imapAdapter.ts` _(updated)_
  - `packages/desktop/src/process/services/connectors/mail/outlookAdapter.ts` _(updated)_
  - `packages/desktop/src/process/services/oauth/microsoftOAuthService.ts` _(updated)_
  - `packages/desktop/src/process/services/connectors/facebookPageConnector.ts` _(updated)_
  - `packages/desktop/src/process/services/connectors/instagramConnector.ts` _(modified)_
  - `packages/desktop/src/process/services/triage/triageIngestService.ts` _(updated)_
  - `packages/desktop/src/process/services/triage/triageClassifierService.ts` _(updated)_
  - `packages/desktop/src/process/services/triage/personalDigestService.ts` _(updated)_
  - `packages/desktop/src/common/triage/triageDigestRules.ts` _(updated)_
  - `packages/desktop/src/renderer/pages/organization/ecosystem/briefing/MorningBriefingView.tsx` _(modified)_
  - `packages/desktop/src/renderer/pages/organization/socialBrowser/AccountSidebar.tsx` _(updated)_
  - `packages/desktop/src/renderer/pages/organization/socialBrowser/SocialBrowserHub.tsx` _(updated)_
  - `packages/desktop/src/renderer/pages/organization/socialBrowser/SafeDraftPrefillDrawer.tsx` _(updated)_
  - `packages/desktop/src/renderer/pages/organization/socialBrowser/SendPolicyConsentModal.tsx` _(updated)_
  - `packages/desktop/src/renderer/pages/organization/rightSidebar/DockedOrgChat/DockedOrgChatPanel.tsx` _(updated)_
  - `packages/desktop/src/renderer/pages/organization/ecosystem/connectors/ConnectedAccountsHub.tsx` _(updated)_
  - `packages/desktop/src/renderer/pages/organization/ecosystem/connectors/AddConnectedAccountModal.tsx` _(updated)_
  - `packages/desktop/src/renderer/pages/settings/ToolsSettings/index.tsx` _(modified)_
  - `tests/unit/process/triage/phase2Adapters.test.ts` _(updated)_
  - `tests/unit/process/triage/phase3ClassifierAndDigest.test.ts` _(updated)_
  - `tests/unit/common/triage/triagePolicyEvaluator.test.ts` _(updated)_
  - `tests/unit/renderer/socialBrowser/SocialBrowserHub.dom.test.tsx` _(updated — 2 new DOM tests)_
  - `tests/unit/renderer/ecosystem/mobileAndIntegrations.dom.test.tsx` _(modified — `importOriginal` store mocks)_
  - `tests/unit/renderer/ecosystem/connectedAccountsHub.dom.test.tsx` _(updated)_
- **Verification**: Verified via regression tests in `phase2Adapters.test.ts`, `phase3ClassifierAndDigest.test.ts`, `triagePolicyEvaluator.test.ts`, `SocialBrowserHub.dom.test.tsx`, `mobileAndIntegrations.dom.test.tsx`, and `connectedAccountsHub.dom.test.tsx`.

### 17. Track B Phase 4: Reply Drafting, Multi-Channel Sending, L1–L4 Kill Switches, Unified Approval Queue, Telegram `/triage` & Phase 4 QA Fixes

- **Date**: 2026-12-26
- **Category**: Feature / Fix
- **Summary**: Implemented Phase 4 outbound reply drafting/sending, L1–L4 kill switches, unified approval UI, and Telegram `/triage` control (`Agent Reliability Engineer`), plus security and reliability QA fixes (`QA Engineer`):
  - **Reply Drafting, Sending & L1–L4 Kill Switches**: Added `TriageDraftService` (zero-tool draft generation with closing-tag sanitization, Stage-2 spend ledger recording, policy gating, and 60s auto-send grace window), `TriageSendService` (official-API senders for Gmail via shared `gmailTokenResolver`, Microsoft Graph, TLS SMTP with RFC 3834 headers + CRLF/NUL/whitespace guards, Facebook Page, and Instagram Business, with Outlook/FB expiry fail-fast, `access_token` redaction, CAS claim, atomic quota reservation, and singleton `orgNotificationCenter` fallback), `TriageKillSwitchService` (L1 global `PAUSE_ALL` bidirectionally synced with `orgMainScheduler` and Social Browser, L2 triage auto-reply pause, L3 per-account pause, L4 3-failure circuit breaker), and atomic `editAndApproveOutbox` in `TriageRepository`.
  - **IPC Bridge, Remote Approval Validator & Telegram `/triage`**: Added `common/triage/ipcContract.ts`, `process/bridge/triageBridge.ts` (registered in `bridge/index.ts`), `preload/main.ts`, `common/types/platform/electron.ts`, and `common/adapter/ipcBridge.ts`; added `validateRemoteTriageApproval` in `remoteApprovalValidator.ts` (blocks smartwatch 1-tap approvals and L1 pause; requires opt-in + exact `previewBindingHash` for remote channels); added `/triage` Telegram commands (`digest`, `pending`, `approve`, `reject`, `pause`, `resume`, `status`) with bracket-word stripping in `orgTelegramService.ts`.
  - **Social Browser QA Follow-ups & Fail-Closed Outbox Verification**: Added server-side fail-closed `verifyApprovedOutbox` + replay protection in `socialBrowser/triageStore.ts` and `sendExecution.ts`, and bidirectional L1 `PAUSE_ALL` synchronization in `socialBrowserManager.ts`.
  - **Unified Approval Queue UI, 13-Locale `triage.json` & Feature Registry**: Added `TriageApprovalQueuePanel.tsx` and `useTriageApprovalQueue.ts` (under `renderer/pages/organization/triage/`), mounted in `ApprovalsInboxPage.tsx` and Life `DailyInboxDigestWidget` (`lifeWidgetRegistry.tsx`, updated to canonical `EcoDailyPersonalDigest` field mapping), added the `triage` i18n namespace across `i18n-config.json`, 13 locale `triage.json` + `index.ts` files, and `i18n-keys.d.ts`, and registered the Verified row in `docs/quality/FEATURE-REGISTRY.md`.
- **Files Changed**:
  - `packages/desktop/src/common/triage/ipcContract.ts` _(added)_
  - `packages/desktop/src/common/triage/index.ts` _(extended)_
  - `packages/desktop/src/common/autonomy/remoteApprovalValidator.ts` _(modified)_
  - `packages/desktop/src/process/services/triage/triageDraftService.ts` _(added)_
  - `packages/desktop/src/process/services/triage/triageSendService.ts` _(added)_
  - `packages/desktop/src/process/services/triage/triageKillSwitchService.ts` _(added)_
  - `packages/desktop/src/process/services/triage/triageRepository.ts` _(updated — atomic `editAndApproveOutbox`)_
  - `packages/desktop/src/process/services/triage/index.ts` _(extended)_
  - `packages/desktop/src/process/bridge/triageBridge.ts` _(added)_
  - `packages/desktop/src/process/bridge/index.ts` _(modified)_
  - `packages/desktop/src/common/adapter/ipcBridge.ts` _(modified)_
  - `packages/desktop/src/preload/main.ts` _(modified)_
  - `packages/desktop/src/common/types/platform/electron.ts` _(modified)_
  - `packages/desktop/src/process/services/org/orgMainScheduler.ts` _(modified)_
  - `packages/desktop/src/process/services/org/orgTelegramService.ts` _(modified)_
  - `packages/desktop/src/process/services/socialBrowser/triageStore.ts` _(updated — `verifyApprovedOutbox` + replay protection)_
  - `packages/desktop/src/process/services/socialBrowser/sendExecution.ts` _(updated)_
  - `packages/desktop/src/process/services/socialBrowser/socialBrowserManager.ts` _(updated)_
  - `packages/desktop/src/renderer/pages/organization/triage/index.ts` _(added)_
  - `packages/desktop/src/renderer/pages/organization/triage/TriageApprovalQueuePanel.tsx` _(added)_
  - `packages/desktop/src/renderer/pages/organization/triage/useTriageApprovalQueue.ts` _(added)_
  - `packages/desktop/src/renderer/pages/approvals/ApprovalsInboxPage.tsx` _(modified)_
  - `packages/desktop/src/renderer/pages/organization/ecosystem/dashboards/Life/lifeWidgetRegistry.tsx` _(updated)_
  - `packages/desktop/src/common/config/i18n-config.json` _(modified)_
  - `packages/desktop/src/renderer/services/i18n/i18n-keys.d.ts` _(modified)_
  - `packages/desktop/src/renderer/services/i18n/locales/{de-DE,en-US,es-ES,fa-IR,fr-FR,ja-JP,ko-KR,pt-BR,ru-RU,tr-TR,uk-UA,zh-CN,zh-TW}/triage.json` _(13 files added)_
  - `packages/desktop/src/renderer/services/i18n/locales/{de-DE,en-US,es-ES,fa-IR,fr-FR,ja-JP,ko-KR,pt-BR,ru-RU,tr-TR,uk-UA,zh-CN,zh-TW}/index.ts` _(13 files modified)_
  - `docs/quality/FEATURE-REGISTRY.md` _(modified)_
  - `tests/unit/process/triage/phase4DraftAndSend.test.ts` _(added)_
  - `tests/unit/process/triage/triageBridgeAndTelegram.test.ts` _(added)_
  - `tests/unit/renderer/organization/TriageApprovalQueuePanel.dom.test.tsx` _(added)_
  - `tests/unit/process/socialBrowser/socialBrowserPersistence.test.ts` _(updated)_
  - `tests/unit/renderer/organization/trackAQaVerification.dom.test.tsx` _(updated)_
- **Verification**: Verified via `phase4DraftAndSend.test.ts`, `triageBridgeAndTelegram.test.ts`, `TriageApprovalQueuePanel.dom.test.tsx`, `socialBrowserPersistence.test.ts`, and `trackAQaVerification.dom.test.tsx`, and registered as Verified in `docs/quality/FEATURE-REGISTRY.md`.

### 18. Pop-out Card Windows, Social Browser Multi-Window Host Support & QA Fixes

- **Date**: 2026-12-26
- **Category**: Feature / Fix
- **Summary**: Implemented native Electron pop-out card windows with WebUI floating fallback, Social Browser multi-window host support, and 8 QA hardening fixes across the team:
  - **Main-Process Window Service & IPC (`System Architect`)**: Added `orgCardWindowTypes.ts` (strict route allowlist + query-value URI scheme rejection), `OrgCardWindowService` (native `BrowserWindow` lifecycle per `cardKey`, minimize/maximize/fullscreen/pin/dock-back/close, fullscreen→maximize transition, disk bounds persistence), `orgCardWindowBridge.ts` (registered in `bridge/index.ts`), `preload/main.ts`, `common/types/platform/electron.ts`, `common/adapter/ipcBridge.ts`, and `mainWindowLifecycle.ts` cleanup on main-window close.
  - **Social Browser Multi-Window Host Support (`Agent Reliability Engineer`)**: Extended `socialBrowserBridge.ts` and `socialBrowserManager.ts` (plus `socialBrowser/index.ts`) to resolve host windows dynamically from `event.sender` so Social Browser tabs mount inside pop-out card windows, with non-active host `setBounds` anti-hijack protection.
  - **Renderer Pop-out Chrome, WebUI Fallback & Entry Points (`UI/UX Engineer`)**: Added `organization/popout/` (`PopoutCardWindowChrome.tsx`, `FloatingCardPopoutHost.tsx`, `MinimizedPopoutDock.tsx`, `useOrgCardPopoutStore.ts`, `popoutCardCatalog.ts`, `PopoutCard.module.css`, `index.ts`), updated `Layout.tsx` for `?popout=1` mode (hiding outer sidebar, Jarvis popout close, mounting floating host + minimized dock), updated `OrganizationSiderContent.tsx` (pop-out default click + active/minimized status dots + inline open option), added widget pop-out action in `LifeWidgetFrame.tsx` / `LifeEcosystemView.tsx`, and added 13-locale `org.popout.*` translation keys + `i18n-keys.d.ts`.
  - **8 Surgical QA Fixes (`QA Engineer`)**: Applied TS narrowing fixes, `?view=` clobber fix in `organization/index.tsx`, `?widget=` `focusFilter` reset in `LifeEcosystemView.tsx`, Social Browser non-active `setBounds` anti-hijack guard in `socialBrowserManager.ts`, query-value URI scheme rejection in `orgCardWindowTypes.ts`, fullscreen→maximize transition + disk bounds persistence in `orgCardWindowService.ts`, Jarvis popout close handling in `Layout.tsx`, and floating maximize/fullscreen mutual exclusion + listener cleanup in `FloatingCardPopoutHost.tsx` / `useOrgCardPopoutStore.ts`.
- **Files Changed**:
  - `packages/desktop/src/common/lifeos/orgCardWindowTypes.ts` _(added)_
  - `packages/desktop/src/process/services/lifeos/orgCardWindowService.ts` _(added)_
  - `packages/desktop/src/process/services/lifeos/index.ts` _(modified)_
  - `packages/desktop/src/process/bridge/orgCardWindowBridge.ts` _(added)_
  - `packages/desktop/src/process/bridge/index.ts` _(modified)_
  - `packages/desktop/src/process/utils/mainWindowLifecycle.ts` _(modified)_
  - `packages/desktop/src/common/adapter/ipcBridge.ts` _(modified)_
  - `packages/desktop/src/preload/main.ts` _(modified)_
  - `packages/desktop/src/common/types/platform/electron.ts` _(modified)_
  - `packages/desktop/src/process/bridge/socialBrowserBridge.ts` _(updated)_
  - `packages/desktop/src/process/services/socialBrowser/socialBrowserManager.ts` _(updated)_
  - `packages/desktop/src/process/services/socialBrowser/index.ts` _(updated)_
  - `packages/desktop/src/renderer/pages/organization/popout/index.ts` _(added)_
  - `packages/desktop/src/renderer/pages/organization/popout/popoutCardCatalog.ts` _(added)_
  - `packages/desktop/src/renderer/pages/organization/popout/useOrgCardPopoutStore.ts` _(added)_
  - `packages/desktop/src/renderer/pages/organization/popout/PopoutCardWindowChrome.tsx` _(added)_
  - `packages/desktop/src/renderer/pages/organization/popout/FloatingCardPopoutHost.tsx` _(added)_
  - `packages/desktop/src/renderer/pages/organization/popout/MinimizedPopoutDock.tsx` _(added)_
  - `packages/desktop/src/renderer/pages/organization/popout/PopoutCard.module.css` _(added)_
  - `packages/desktop/src/renderer/components/layout/Layout.tsx` _(modified)_
  - `packages/desktop/src/renderer/components/layout/Sider/OrganizationSiderContent.tsx` _(modified)_
  - `packages/desktop/src/renderer/pages/organization/index.tsx` _(modified)_
  - `packages/desktop/src/renderer/pages/organization/ecosystem/dashboards/Life/LifeWidgetFrame.tsx` _(updated)_
  - `packages/desktop/src/renderer/pages/organization/ecosystem/dashboards/Life/LifeEcosystemView.tsx` _(updated)_
  - `packages/desktop/src/renderer/services/i18n/i18n-keys.d.ts` _(modified)_
  - `packages/desktop/src/renderer/services/i18n/locales/{de-DE,en-US,es-ES,fa-IR,fr-FR,ja-JP,ko-KR,pt-BR,ru-RU,tr-TR,uk-UA,zh-CN,zh-TW}/org.json` _(13 files modified — `popout.*` keys)_
  - `docs/quality/FEATURE-REGISTRY.md` _(modified)_
  - `tests/unit/process/lifeos/orgCardWindowService.test.ts` _(added)_
  - `tests/unit/renderer/organization/orgCardPopout.dom.test.tsx` _(added)_
  - `tests/unit/renderer/organization/organizationSiderOpenChat.dom.test.tsx` _(modified)_
  - `tests/unit/process/socialBrowser/socialBrowserBridge.test.ts` _(updated)_
  - `tests/unit/process/socialBrowser/socialBrowserManager.test.ts` _(updated)_
- **Verification**: Verified via `orgCardWindowService.test.ts`, `orgCardPopout.dom.test.tsx`, `socialBrowserBridge.test.ts`, `socialBrowserManager.test.ts`, and `organizationSiderOpenChat.dom.test.tsx`, and registered as Verified in `docs/quality/FEATURE-REGISTRY.md`.

### 19. P0 Fix: Life Pop-out Background Chat Hijack & Side-by-Side Preservation

- **Date**: 2026-12-26
- **Category**: Fix
- **Summary**: Fixed P0 regression where opening a Life or Organization card pop-out window could hijack the main window's active chat, overwrite persisted side-by-side pane layout, or fail to sync Workplace-scope org threads (`UI/UX Engineer`, `System Architect`, `QA Engineer`):
  - **Isolated Docked Chat & Pop-out Store Guards**: Isolated docked 1:1 chats in `OrgChatView.tsx` via `effectiveSideBySide = isSideBySidePane || isDocked`; added `isPopoutWindowContext()` persistence guards in `useOrgStore.ts` (never overwriting main window's selected conversation or open side-by-side panes from `?popout=1`), hydration gating, non-reordering `openChat({ select: false })`, Workplace-scope org thread synchronization, and side-by-side preservation across `useOrgStore.ts`, `DockedOrgChatPanel.tsx`, and `LifeEcosystemView.tsx`.
  - **Pop-out Context & Runtime Hook Skipping**: Added `PopoutCardContext.tsx` (exported via `popout/index.ts`), skipped background startup hooks/controllers (`repairAllCronJobTimeZonesOnce`, `OnboardingController`) when booted in a pop-out window in `main.tsx`, and isolated pop-out runtime hooks in `Layout.tsx`.
  - **Main-Process Window Adapter & Destroyed Guard**: Wired `initMainAdapterWithWindow` and added post-await `isDestroyed()` guards in `orgCardWindowService.ts`.
  - **Sidebar & Chrome Controls**: Added `stopPropagation` on sidebar inline/pop-out card actions in `OrganizationSiderContent.tsx` and prominent Pop-out & Back controls in `PopoutCardWindowChrome.tsx`, `FloatingCardPopoutHost.tsx`, and `PopoutCard.module.css`.
  - **Regression Tests**: Added regression tests in `orgCardPopout.dom.test.tsx`, `organizationSiderOpenChat.dom.test.tsx`, and `orgCardWindowService.test.ts`.
- **Files Changed**:
  - `packages/desktop/src/process/services/lifeos/orgCardWindowService.ts` _(updated — `initMainAdapterWithWindow` + post-await `isDestroyed()` guard)_
  - `packages/desktop/src/renderer/main.tsx` _(modified — skip cron timezone repair & `OnboardingController` in pop-out boot)_
  - `packages/desktop/src/renderer/components/layout/Layout.tsx` _(modified — `PopoutCardContext` + pop-out runtime hook skipping)_
  - `packages/desktop/src/renderer/components/layout/Sider/OrganizationSiderContent.tsx` _(modified — `stopPropagation` + prominent Pop-out & inline controls)_
  - `packages/desktop/src/renderer/pages/organization/components/OrgChatView.tsx` _(modified — `effectiveSideBySide = isSideBySidePane || isDocked`)_
  - `packages/desktop/src/renderer/pages/organization/store/useOrgStore.ts` _(modified — `isPopoutWindowContext()` isolation, hydration gating, non-reordering `openChat(select: false)`, Workplace-scope org thread sync, side-by-side preservation)_
  - `packages/desktop/src/renderer/pages/organization/rightSidebar/DockedOrgChat/DockedOrgChatPanel.tsx` _(updated)_
  - `packages/desktop/src/renderer/pages/organization/ecosystem/dashboards/Life/LifeEcosystemView.tsx` _(updated)_
  - `packages/desktop/src/renderer/pages/organization/popout/PopoutCardContext.tsx` _(added)_
  - `packages/desktop/src/renderer/pages/organization/popout/index.ts` _(updated)_
  - `packages/desktop/src/renderer/pages/organization/popout/PopoutCardWindowChrome.tsx` _(updated — prominent Pop-out & Back controls)_
  - `packages/desktop/src/renderer/pages/organization/popout/FloatingCardPopoutHost.tsx` _(updated)_
  - `packages/desktop/src/renderer/pages/organization/popout/PopoutCard.module.css` _(updated)_
  - `tests/unit/process/lifeos/orgCardWindowService.test.ts` _(updated)_
  - `tests/unit/renderer/organization/orgCardPopout.dom.test.tsx` _(updated — regression tests)_
  - `tests/unit/renderer/organization/organizationSiderOpenChat.dom.test.tsx` _(modified — regression tests)_
- **Verification**: Verified via `orgCardPopout.dom.test.tsx`, `organizationSiderOpenChat.dom.test.tsx`, and `orgCardWindowService.test.ts`.

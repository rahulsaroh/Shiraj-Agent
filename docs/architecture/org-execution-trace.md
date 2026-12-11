# Org Execution Trace — Directive Flow (R2 Verified)

**Status:** Re-verified 2026-12-11 during Phase R2 main-process migration completion.
**Purpose:** Trace one real directive from `OrgChatView` to the model call, showing which process executes each step as of this revision, and which steps R2 moves.

---

## 1. Verified flow today (pre-R2-completion baseline)

Two execution paths exist, selected per chat by the renderer-side `orgExecutionMode`
(`renderer` default | `main-process`), stored in `useOrgStore` state and toggled in
`OrgChatView`. Queued/cron/inspector paths ignore the mode entirely and always use the
renderer engine.

| Step                                                                   | Renderer-mode owner                                                                                                                                                                                                      | Main-mode owner                                                                                                                                                                                       |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Chat submit (`OrgChatView` → `runAgentTurn`)                           | `renderer/pages/organization/utils/agentTurn.ts`                                                                                                                                                                         | same entry, typed IPC after submit                                                                                                                                                                    |
| Prompt composition (directory, handbook, knowledge, history)           | Renderer: `buildOrgDirectory`, `memberHandbook.getInjectedBlock`, `resolveEntityKnowledgeInstructions`                                                                                                                   | Renderer builds `directoryBlock + systemContext + userText` only                                                                                                                                      |
| Delegation / direct-message execution                                  | `utils/orgDelegationEngine.ts` (`executeDirective` / `executeDirectMessage` → `runOrgAgentStep`)                                                                                                                         | `process/services/org/orgExecutionEngine.ts` (`executeDirective`)                                                                                                                                     |
| Model call                                                             | Renderer `ipcBridge.conversation.sendMessage` → `POST /api/conversations/{id}/messages`                                                                                                                                  | Main `orgExecutionService` → same AionCore HTTP/WS (`globalThis.__backendPort`)                                                                                                                       |
| Conversation create                                                    | Renderer, with `selected_session_mcp_servers` from `org:getSessionMcpServer`, model resolution via `/api/assistants` + `/api/providers`, `backendConversationId` reuse                                                   | Main creates a **new** conversation per run, project-lead assistant only, no MCP attach, no reuse                                                                                                     |
| Org state tools (`create_department`, `hire_member`, `assign_task`, …) | Agent → builtin MCP (`orgServer.ts`) → main bridge (`orgBridgeServer.ts`) → **forwards to renderer** `org:execute-tool-call` → `orgToolExecutor.ts` executes against renderer store/localStorage → response back to main | Same forwarding (tools are not main-resident yet)                                                                                                                                                     |
| Shell/file tools (`run_shell`, `read_file`, `write_file`, `list_dir`)  | Main: `orgExecution.ts` + `folderTools.ts`, approval broker `rendererApprovalBroker` (120 s, denies on timeout/no window)                                                                                                | Same main path                                                                                                                                                                                        |
| ACP permission frames (`permission`/`acp_permission`)                  | Renderer engine auto-approve rules + permission card; answers `POST /api/conversations/{id}/confirmations/{call_id}/confirm`                                                                                             | Main `executeCoreTurn` **fails the turn** ("requires an interactive approval")                                                                                                                        |
| Attachments                                                            | Renderer passes `ChatFileRef[]` in send body                                                                                                                                                                             | Main path throws "does not yet support attachments"                                                                                                                                                   |
| Budget checks                                                          | None before the model call (cost ledger only)                                                                                                                                                                            | `orgBudgetGuard.enforceModelCallBudget` — but only for `project_head` role with a linked project                                                                                                      |
| Runaway limits                                                         | Depth check in renderer engine; no tool-call cap                                                                                                                                                                         | `ORG_RUNAWAY_CAPS` in main engine (depth, concurrency); tool/project caps not enforced on the agent-turn path                                                                                         |
| Task queue / cron / automation                                         | Renderer: `useOrgStore.processOrgTaskQueueImperative`, `orgTaskAutoRunner` 30 s tick (lives only while the Organization page is mounted), `OrgInspectorDrawer` constructs `OrgDelegationEngine` directly                 | `orgScheduler` exists but is never instantiated in production; `orgTaskService` stores data only                                                                                                      |
| Run state / recovery                                                   | Renderer localStorage queue (lost on window close)                                                                                                                                                                       | Main `orgRunManager` SQLite (`org_run_state`/`org_directives`), `prepared → dispatching → acknowledged → finished` checkpoints in `result_payload`; startup `recoverInFlightRuns` marks `interrupted` |
| Persistence                                                            | Renderer dual-write: `localStorage` primary + `ipcBridge.org.saveData/saveMembers/saveProjects` mirror to SQLite `org_state`                                                                                             | SQLite is written, but renderer localStorage still wins on load                                                                                                                                       |
| Progress events                                                        | Renderer store callbacks                                                                                                                                                                                                 | Main `orgEventBus` → `org:event` → renderer `applyOrgEvent` (runProgress → node status only)                                                                                                          |

### Renderer-path callers of `OrgDelegationEngine` (verified by grep)

- `utils/agentTurn.ts` — direct chat (`executeDirectMessage`) and CEO chat via `utils/ceoExecutionService.ts` (`executeDirective`)
- `store/useOrgStore.ts:1173` — cron-job runs (`runOrgCronJobImperative`)
- `store/orgTaskAutoRunner.ts:200` — fresh org-task dispatch (fallback when no backend team)
- `store/orgToolExecutor.ts:2002` — `assign_task` tool dispatch
- `components/OrgInspectorDrawer.tsx:492` — inspector "dispatch directive"

### Main-path gaps (verified in source)

`process/services/org/orgExecutionService.ts`:

1. Requires a stored project with `workspacePath` + `leadAssistantId`; CEO, department-head,
   team-lead and plain-member targets cannot execute.
2. Budget role hard-coded to `project_head`; project model only; no provider/model fallback.
3. Creates a conversation without the org session MCP server, so org-state tools are
   unavailable (and would forward to the renderer anyway).
4. No `backendConversationId` reuse → conversation history is lost between turns.
5. Attachments rejected; permission frames fail the turn; no tool-call counting.
6. Dispatch checkpoints exist, but the `dispatching` stage (died between checkpoint and
   AionCore acknowledgement) is not reconciled — resume throws.

## 2. Target ownership after R2 (this migration)

| Concern                                             | Owner after R2                                                                                                                                                                                                                        |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Delegation, task queueing, cron/automation tick     | Main: `orgExecutionEngine`, `orgRunManager`, wired `orgScheduler` + task dispatch in `orgExecutionBridge`                                                                                                                             |
| Assistant/provider/model/workspace/skill resolution | Main: `orgTargetResolver` from SQLite bundle + AionCore `/api/assistants`, `/api/providers` (same fallback order as the former renderer engine)                                                                                       |
| Prompt context (directory, handbook, knowledge)     | Main: org directory from bundle, `handbookService.getInjectedBlock`, `knowledgeRepoService` instructions                                                                                                                              |
| Model calls + attachments                           | Main `orgExecutionService` (AionCore conversations API)                                                                                                                                                                               |
| Org state tools                                     | Main `orgStateToolExecutor` behind `orgBridgeServer` (no renderer forwarding)                                                                                                                                                         |
| Shell/file tools + approval tokens                  | Main `orgExecution`/`folderTools` (unchanged guarantees)                                                                                                                                                                              |
| ACP permission frames                               | Main broker: auto-approve rules mirrored from the former renderer engine, otherwise `org.approvalRequested` event + typed decision IPC, answered via AionCore confirm endpoint                                                        |
| Budget + runaway limits                             | Main: `orgBudgetGuard` per resolved target role; `ORG_RUNAWAY_CAPS` (depth 6, 10 tool calls/turn incl. MCP tools per run, 20 projects/turn, concurrency 4)                                                                            |
| Run state, progress, cancel, resume/reconcile       | Main `orgRunManager` + dispatch checkpoints; renderer applies `org.runProgress`/`org.stateChanged` events                                                                                                                             |
| Persistence                                         | SQLite (`orgStorageService`) source of truth; renderer `useOrgStore` becomes a read model (typed save commands for UI CRUD, state refreshed from main events/`getFullBundle`); localStorage only as the one-time legacy import source |
| Renderer                                            | Sends typed commands (`org.runDirective`, approvals, cancel/resume), renders events. No delegation or tool-execution implementation remains in `renderer/pages/organization`.                                                         |

Sections below record completion as each item lands; the table in §1 is the
pre-migration baseline for comparison.

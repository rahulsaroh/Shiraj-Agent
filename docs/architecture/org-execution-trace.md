# Organization Execution Trace Analysis

**Date:** 2026-12-09
**Purpose:** Determine which process (renderer vs main) actually executes delegations

---

## Current Architecture

### Renderer Process (has DOM, no Node.js)

```
packages/desktop/src/renderer/pages/organization/
├── store/
│   ├── useOrgStore.ts          (3977 lines) - Zustand store, manages org state
│   ├── orgToolExecutor.ts      (2462 lines) - Tool execution logic
│   └── orgTaskAutoRunner.ts    (756 lines) - Auto-runner for tasks
├── utils/
│   └── orgDelegationEngine.ts  (3398 lines) - Delegation orchestration
├── components/
│   ├── OrgChatView.tsx         (3115 lines) - Main chat interface
│   └── OrgCanvasToolbar.tsx    - Contains runSimulation() button
└── SECURITY.md                 - Security guarantees
```

### Main Process (has Node.js, no DOM)

```
packages/desktop/src/process/services/org/
├── orgExecutionEngine.ts       - Main execution engine
├── orgRunManager.ts            - Run lifecycle management
├── orgScheduler.ts             - Scheduling
├── orgBudgetGuard.ts           - Budget enforcement
├── orgApprovalEngine.ts        - Approval gating
├── orgApprovalPolicy.ts        - Approval policies
├── orgDelegationTracker.ts     - Track delegations
├── orgEventLog.ts              - Event logging
├── orgScope.ts                 - Path scoping
├── folderTools.ts              - File operations
├── orgModels.ts                - Data models
└── ...
```

---

## Trace: OrgChatView → Model Call

### 1. User Action in OrgChatView

- User sends message in `OrgChatView.tsx`
- Calls `sendMessage()` which triggers `useOrgStore` actions

### 2. useOrgStore Actions

- `useOrgStore` has `executeRun()` and `runDirective()` methods
- These call into `orgDelegationEngine.executeDelegation()`

### 3. orgDelegationEngine (Renderer)

```typescript
// orgDelegationEngine.ts ~line 1500
async function executeDelegation(delegation) {
  // 1. Check approval policy
  // 2. Execute tool via orgToolExecutor
  // 3. Handle approval gating via ipcBridge.conversation.confirmation.confirm
  // 4. Return result
}
```

### 4. orgToolExecutor (Renderer)

```typescript
// orgToolExecutor.ts
export async function executeTool(toolName, params) {
  // Calls ipcBridge.org.folderTools or other tool handlers
  // These go to main process via IPC
}
```

### 5. IPC Bridge to Main Process

- `ipcBridge.org.folderTools` → `org:folderTools` IPC channel
- Main process handler in `orgBridge.ts` calls `folderTools.ts`

### 6. Main Process Execution

- `orgExecutionEngine.executeRun()` exists but **not called from renderer**
- `orgRunManager` manages run state but renderer uses its own state

---

## Key Finding: Two Execution Paths Exist

### Path A: Renderer-Driven (Currently Active)

```
OrgChatView → useOrgStore → orgDelegationEngine → orgToolExecutor → IPC → Main Process (folderTools only)
```

- Delegation logic, approval gating, task queue in **renderer**
- Only file operations go to main process
- State in `useOrgStore` (Zustand, localStorage)

### Path B: Main-Driven (Partially Built, Not Connected)

```
Main Process: orgExecutionEngine → orgRunManager → orgScheduler → orgBudgetGuard
```

- Has complete execution pipeline in main
- But **not wired** to renderer's chat/send flow
- Renderer doesn't call `orgExecutionEngine` via IPC

---

## IPC Channels Analysis

### Renderer → Main (Commands)

| Channel                       | Handler          | Used By                                    |
| ----------------------------- | ---------------- | ------------------------------------------ |
| `org:folderTools`             | `folderTools.ts` | `orgToolExecutor`                          |
| `org:grantWorkspaceFolder`    | `orgBridge.ts`   | `ipcBridge.org.grantWorkspaceFolder`       |
| `org:setMasterRoot`           | `orgBridge.ts`   | `ipcBridge.org.setMasterRoot`              |
| `org:analyzeDepartmentFolder` | `orgBridge.ts`   | `ipcBridge.org.orgAnalyzeDepartmentFolder` |

### Main → Renderer (Events)

| Channel     | Emitted By       | Consumed By                      |
| ----------- | ---------------- | -------------------------------- |
| `org:event` | `orgEventLog.ts` | `useOrgStore` (via `onOrgEvent`) |

---

## State Synchronization

### Renderer State (Source of Truth Currently)

- `useOrgStore` - Zustand with localStorage persistence
- Members, projects, departments, runs, tasks all in renderer
- `onOrgEvent` subscribes to main process events

### Main Process State

- SQLite database (source of truth for persistence)
- `orgRunManager` tracks runs in memory
- Not synchronized with renderer's Zustand store

---

## Conclusion

**The renderer currently executes delegations.** The main process has a complete execution engine (`orgExecutionEngine`, `orgRunManager`, etc.) but it is **not connected** to the user-facing chat flow. The renderer's `orgDelegationEngine` orchestrates everything and only calls main process for file operations via `folderTools`.

### To Make Main Process the Single Executor:

1. Remove delegation logic from renderer (`orgDelegationEngine`, `orgToolExecutor`, `orgTaskAutoRunner`)
2. Add IPC commands: `org.runDirective`, `org.approve`, `org.cancel`, `org.resume`
3. Add IPC events: `org.stateChanged`, `org.runProgress`, `org.approvalRequested`
4. Make `useOrgStore` a read-model that applies events from main
5. Implement SQLite → localStorage migration

---

## Security Implications

Current renderer-driven execution means:

- Delegation depth limits enforced in renderer (bypassable)
- Budget checks in renderer (bypassable)
- Approval tokens generated in renderer (weaker guarantees)
- Tasks don't survive window close

Main-process execution would provide:

- Unbypassable depth/budget limits
- Strong approval token binding
- True background execution
- Crash resilience

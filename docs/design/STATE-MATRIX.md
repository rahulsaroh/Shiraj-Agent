# State Matrix (Phase V4)

Every shared component and main screen × every interactive state. A component
listed here **must** have a story or test covering each state marked `required`;
`scripts/check-state-matrix.js` fails CI when one is missing.

Legend: ✅ implemented · 🚧 in progress · ❌ missing · n/a not applicable

Screenshots live under `docs/design/screenshots/` (capture per state; link the
file, e.g. `screenshots/v4/button-hover.png`).

## Shared components

| Component                         | hover    | focus-visible                                                           | active/pressed | disabled | loading           | empty             | error            | Status / screenshots               |
| --------------------------------- | -------- | ----------------------------------------------------------------------- | -------------- | -------- | ----------------- | ----------------- | ---------------- | ---------------------------------- |
| Button (Arco)                     | ✅ theme | ✅ global `:focus-visible` 2px `var(--primary)` (arco-override.css:887) | ✅ theme       | ✅ theme | ✅ `loading` prop | n/a               | n/a              | ✅                                 |
| Input / Textarea (Arco)           | ✅       | ✅ global focus ring                                                    | ✅             | ✅       | n/a               | placeholder       | ✅ `error` prop  | ✅                                 |
| Select / Dropdown (Arco)          | ✅       | ✅ global focus ring                                                    | ✅             | ✅       | ✅                | ✅ empty dropdown | n/a              | ✅                                 |
| Tag / Chip                        | ✅       | ✅ global focus ring (when focusable)                                   | ✅             | n/a      | n/a               | n/a               | ✅ `color='red'` | ✅                                 |
| ErrorCard (V1)                    | n/a      | n/a                                                                     | n/a            | n/a      | n/a               | n/a               | ✅ required      | ✅ `screenshots/v1/error-card.png` |
| Skeleton (list rows)              | n/a      | n/a                                                                     | n/a            | n/a      | ✅ required       | n/a               | n/a              | ✅ `SkeletonRows` (org-states)     |
| EmptyState (text + single action) | n/a      | action button focus ring                                                | n/a            | n/a      | n/a               | ✅ required       | n/a              | ✅ `OrgEmptyState`                 |

## Main screens

| Screen                         | loading (skeleton)                          | empty (+ starter action)                              | error (ErrorCard)  | streaming indicator                            | run status chip           | Status / screenshots |
| ------------------------------ | ------------------------------------------- | ----------------------------------------------------- | ------------------ | ---------------------------------------------- | ------------------------- | -------------------- |
| Sidebar — teams list           | ✅ `SkeletonRows` (`useTeamList.isLoading`) | ✅ `team.sider.emptyTitle` + create action            | ✅                 | n/a                                            | n/a                       | ✅                   |
| Sidebar — conversation history | ✅ `SkeletonRows` (`conversationsLoaded`)   | ✅ `conversation.history.noHistory` + New Chat        | ✅                 | n/a                                            | ✅ per-row generating dot | ✅                   |
| Sidebar — org tree             | ✅ `OrgLoadingState`                        | ✅ `OrgEmptyState`                                    | ✅ `OrgErrorState` | n/a                                            | n/a                       | ✅                   |
| Sidebar — search results       | n/a                                         | ✅ `SearchPanel` showEmpty + Clear search             | n/a                | n/a                                            | n/a                       | ✅                   |
| Chat — conversation load       | ✅ `MessageListSkeleton`                    | ✅ `SingleChatEmptyState`                             | ✅                 | ✅ animated dots (`messages.activity.working`) | ✅ `lastRunStatus` chip   | ✅                   |
| Team page — members            | ✅ warmup overlay                           | ✅ empty members + add action (`team.noMembersTitle`) | ✅                 | per-column                                     | ✅ `statusMap` chips      | ✅                   |
| Team page — board view         | ✅                                          | ✅ `TeamActivityView` empty                           | ✅                 | n/a                                            | ✅                        | 🚧                   |
| Org canvas                     | ✅ `OrgLoadingState`                        | ✅ `common.orgStates.canvasEmptyTitle`                | ✅ `OrgErrorState` | n/a                                            | n/a                       | ✅                   |
| Scheduled tasks (cron)         | ✅ `SkeletonRows`                           | ✅ `cron.noTasks` + create-task action                | ✅                 | n/a                                            | ✅ per-row status         | ✅                   |
| Cost / digest panels           | ✅ `SkeletonRows` (`ledgerLoaded`)          | ✅ `Empty` (TodayPage, `today.noOutputs`)             | ✅                 | n/a                                            | n/a                       | ✅                   |
| Today page                     | ✅                                          | ✅ `Empty` no outputs                                 | ✅                 | n/a                                            | n/a                       | 🚧                   |

## Focus ring

Global rule in `packages/desktop/src/renderer/styles/arco-override.css:887`:
`:focus-visible { outline: 2px solid var(--primary); outline-offset: 1px; }`
— never removed, visible on dark (`--primary: #00e676`) and light
(`--primary: #00b359`) surfaces. No component may set `outline: none` without a
replacement ring.

## Streaming / thinking indicator

While `useConversationRuntimeView(...).isProcessing` is true, the chat tail shows
animated dots (CSS `animation`, disabled under `@media (prefers-reduced-motion:
reduce)` → static dots). Label: `messages.activity.working`.

## Run status chip

After a run ends, a `Tag` chip in the chat tail reports the terminal outcome from
the runtime view's `lastRunStatus` (set on stop-acknowledged → interrupted,
send-failed / restart-failed → failed, cleared on next send). Keys under
`messages.runStatus.*`.

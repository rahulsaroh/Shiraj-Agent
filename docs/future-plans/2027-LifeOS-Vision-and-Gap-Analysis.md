# 2027 LifeOS Vision, Brainstorm & Gap Analysis

> **Date:** 2026-12-22
> **Status:** Draft brainstorm & codebase gap analysis
> **Goal:** Turn AionUi into a unified personal operating system that helps manage side hustles, ship multiple Flutter apps (Windows + mobile), scale YouTube channels and social accounts, automate daily habits/routines, and make **2027** the highest-output year possible.

---

## 1. Vision & Core Requirements

AionUi is not a corporate org chart—each **department** represents a **side hustle** or life pillar, and each **project** under a department is a concrete asset (for example, each Flutter app under _App Development_, each channel under _YouTube / Content_).

### Requirements Captured

1. **Multi-Hustle Organization**
   - Departments represent side hustles (App Development, YouTube Channels, Social Media, Freelancing, Habits / Fitness, etc.).
   - Each app, channel, or venture is tracked as a project under its department.
2. **Flutter Desktop & Mobile App Integration**
   - Custom apps are built with Flutter so they target both Windows desktop and mobile.
   - Voice/AI link from AionUi to launch or trigger actions in a specific app (e.g., _"open my daily task app"_ or _"start workout"_), with a desktop app option and an in-app web tab fallback.
3. **Root Mentor Department (Subhead to Root CEO)**
   - Sits directly beneath the root CEO.
   - Has read/navigation visibility across **all** departments, projects, active apps, YouTube channels, social media accounts, habits, and statuses.
4. **"Good Morning" Routine Workflow**
   - Voice trigger (_"Hey, good morning"_) compiles a cross-app briefing from all created apps (e.g., Gym app: yesterday's steps walked, calories burned; tasks; channel/project updates; overnight agent runs).
5. **"Good Night Routine" Workflow & Two-Way Logging**
   - Voice trigger (_"Let's start the good night routine"_) checks the day's expected habits/routines against mobile/desktop app logs.
   - Prompts conversationally about missed or incomplete items.
   - Supports logging answers directly inside AionUi and **pushing those logs back** into the corresponding app's store.
6. **Google Sign-In & Google Drive Shared Backend**
   - Each app supports Google Sign-In and syncs data via **Google Drive / Sheets**.
   - Google Drive acts as the shared backend store that AionUi, Windows desktop apps, and mobile apps all read from and write to.
7. **2027 Execution Focus**
   - System should help build, ship, and compound multiple apps, multiple YouTube channels, multiple side hustles, and daily habits/personality growth.

---

## 2. Current Codebase Audit (What Exists vs. Missing)

Verified against the current repository state on `2026-12-22`.

### Already Built (Solid Foundation)

- **Org Structure, Home & Dashboards**
  - `packages/desktop/src/renderer/pages/organization/home/` — `OrgHomeView.tsx`, `OrgHomeActiveTab.tsx`, `OrgHomeDepartmentsTab.tsx`, `OrgDepartmentOverview.tsx`, `OrgProjectDashboard.tsx`, `useOrgHomeStore.ts`.
  - `packages/desktop/src/renderer/pages/organization/dashboards/` — `AppLauncherAndSyncBar.tsx`, `HabitsAndGymPanel.tsx`, `SocialAnalyticsView.tsx`, `FreelanceInboxView.tsx`, `DashboardEditDrawer.tsx`, `dashboardEditEngine.ts`, `phaseAdapters.ts`, `useDashboardsStore.ts`.
  - `SyncSchemaV2` workout row parsing (`parseGymMentorSheetValues`), rolling 7-day habits summary (`buildHabitsDashboardSummary`), and conflict-record UI are already implemented in `phaseAdapters.ts` and `AppLauncherAndSyncBar.tsx`.
- **Jarvis Voice Assistant**
  - `packages/desktop/src/process/services/voice/` — `LocalWhisperService.ts` (STT), `EdgeTtsService.ts` (TTS), `VoiceMemoryService.ts`.
  - `packages/desktop/src/renderer/services/voice/` — `KokoroTtsService.ts`, `WebAudioVad.ts`.
  - `packages/desktop/src/renderer/pages/jarvis/` — `capabilities.ts` (typed allowlisted intents, English + Hindi), `useJarvisController.ts`, `useJarvisAgent.ts`, `JarvisCanvas3D.tsx`, `JarvisTelemetry.tsx`.
- **Digests, Scheduling, Remote Reach & Costs**
  - `packages/desktop/src/process/services/org/orgTodayDigest.ts` — org-level daily digest generator (runs, completed/failed/paused, spend, blocked items, approvals).
  - `packages/desktop/src/common/digest/` — digest formatting, scheduling, delivery types.
  - `packages/desktop/src/renderer/pages/cron/` & `orgMainScheduler.ts` — scheduled tasks / cron jobs.
  - `packages/desktop/src/process/services/org/orgTelegramService.ts`, `orgMobilePush.ts`, `orgRemoteServer.ts`, `tailscaleService.ts` — remote notifications and mobile connectivity primitives.
  - `packages/desktop/src/process/services/org/orgBudgetGuard.ts`, `orgTokenBudget.ts`, `pages/costs/` — AI spend tracking.
- **Desktop Control & OAuth**
  - `packages/desktop/src/process/services/desktopControl/` — `DesktopControlService.ts`, `windowsDriver.ts`.
  - `packages/desktop/src/process/services/oauth/googleOAuthService.ts` — browser-based Google OAuth loopback flow.
  - `packages/desktop/src/process/services/backup/autoBackupService.ts` — automated backup service.

### Still Missing, Partial, or Fixture-Driven

| Area                           | Current State                                                                                                                  | Gap to Close                                                                                                                                                    |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Dashboards Data**            | `gymMentorFixture.ts` & `phaseFixtures.ts` supply fixture data to several dashboard panels                                     | Wire live Google Drive/Sheets data & real persistence into `useDashboardsStore` / `useOrgHomeStore`                                                             |
| **Google OAuth Scopes**        | `googleOAuthService.ts` only requests `cloud-platform`, `userinfo.email`, `userinfo.profile`, `cclog`, `experimentsandconfigs` | Add Google Drive & Sheets scopes (e.g., `drive.file`, `spreadsheets`) and build a main-process Drive/Sheets sync service                                        |
| **Two-Way Sync Engine**        | UI displays conflict records and `mergedCount` in `AppLauncherAndSyncBar.tsx`                                                  | Implement real pull/push sync, offline write queue, timestamp/ID reconciliation, and explicit conflict resolution                                               |
| **App Launching & Deep Links** | Allowlisted launch UI exists; Gym Mentor Windows binary is noted as not built yet (missing VS Desktop C++ toolchain)           | Add an IPC-backed app registry (`appId`, `.exe` path, custom URI scheme like `gymmentor://`, web tab URL) + real launcher & mobile deep-link relay              |
| **Jarvis Intents**             | Supports navigation, CEO/department/project/team routing, automation, models, integrations, settings, approvals                | Add `launchApp`, `goodMorningRoutine`, `goodNightRoutine`, and conversational `logHabit` / `logMetric` intents                                                  |
| **Morning / Night Routines**   | `orgTodayDigest.ts` summarizes org runs & spend only                                                                           | Expand to aggregate Drive-synced app metrics (steps, calories, sleep, habits, YouTube/social stats) + interactive night check-in loop                           |
| **Mentor Cross-Dept Graph**    | Department/project structure exists                                                                                            | Add a read-only aggregator toolset giving the Mentor head structured live counts/status across every department, app, channel, social account, and habit streak |

---

## 3. Target Architecture

```mermaid
flowchart LR
  subgraph MobileDesktop["Flutter Apps (Windows & Mobile)"]
    Gym["Gym Mentor App"]
    Tasks["Daily Tasks / Habits App"]
    Future["Future Side-Hustle Apps"]
  end

  subgraph Cloud["Shared Backend (Google Drive & Sheets)"]
    Drive["AionUi-Hub/ Folder (SyncSchemaV2)"]
  end

  subgraph AionUi["AionUi Desktop Hub"]
    OAuth["Google OAuth + Drive Sync Service"]
    Registry["App Registry & Deep-Link Launcher"]
    Jarvis["Jarvis Voice (Morning / Night / Log)"]
    Mentor["Root Mentor Agent (Cross-Dept Aggregator)"]
    Digest["Today Digest, OKRs & ROI Ledger"]
    Dash["Org Home & Dashboards"]
  end

  Gym <--> Drive
  Tasks <--> Drive
  Future <--> Drive
  Drive <--> OAuth
  OAuth <--> Dash
  OAuth <--> Digest
  OAuth <--> Jarvis
  OAuth <--> Mentor
  Jarvis --> Registry
  Registry --> Gym
  Registry --> Tasks
  Mentor --> Dash
  Digest --> Jarvis
```

---

## 4. High-Impact Features to Add for 2027

### 1. Unified "LifeOS Data Bus" (Google Drive + Sheets Contract)

- Standardize a single folder layout in Google Drive (e.g., `AionUi-Hub/<app_id>/`) using `SyncSchemaV2` (typed Sheet tabs or JSON files with `syncId`, `updatedAt`, `source`, `version`).
- Every new Flutter app you build automatically plugs into AionUi dashboards, Jarvis briefings, and Mentor insights without writing custom one-off glue code.
- Enforce **no silent overwrites**: keep the existing conflict-resolution pattern so edits from mobile and desktop reconcile cleanly.

### 2. Morning & Good-Night Routine Engine

- **Good Morning (`"Hey, good morning"`)**
  - Pulls yesterday's and overnight data across:
    - Health/fitness apps (steps walked, calories burned, workout completed).
    - Daily tasks / top 3 priorities for today.
    - Active app & side-hustle status (blocked items, approvals, overnight agent runs).
    - YouTube / social channel reminders or scheduled uploads.
  - Speaks a tight executive summary via Jarvis TTS and optionally pushes a card via Telegram / mobile push.
- **Good Night (`"Let's start the good night routine"`)**
  - Compares today's expected habits and tasks against live synced logs.
  - Walks through missed items conversationally (_"Did you complete X? Want to log it?"_).
  - Writes confirmed answers directly to the shared Drive/Sheets store (with an offline queue if disconnected), so mobile and desktop apps reflect the update immediately.

### 3. App Registry & Deep-Link Protocol

- Central registry entry per app:
  - `appId`, display name, department/project link.
  - Windows executable path (when built) + embedded web tab fallback.
  - Custom URI scheme for deep actions (e.g., `gymmentor://start-workout`, `tasks://today`).
  - Drive folder/spreadsheet ID.
- Wire a typed `launchApp` intent into `packages/desktop/src/renderer/pages/jarvis/capabilities.ts` so voice commands can open desktop apps directly or relay a deep-link notification to your phone via Telegram/mobile push.

### 4. Root Mentor Agent (Cross-Department Context Graph)

- Position the **Mentor** department directly beneath the root CEO.
- Give it read-only aggregator tools over:
  - All departments, active projects/apps, and their current status.
  - Total YouTube channels, content pipeline stage, and upload cadence.
  - Connected social media accounts and recent snapshot metrics.
  - Habit streaks, workout consistency, and daily routine completion rates.
  - AI token/API spend vs. output per department.
- Enables proactive coaching (e.g., _"You spent most of the week on App A while Channel B missed two uploads and your sleep/workout streak dropped."_).

### 5. 2027 OKR, Weekly Review & Momentum Tracker

- Attach quarterly 2027 targets to each department/project (shipped apps, revenue, subscribers, fitness milestones).
- Auto-generate a Sunday evening review comparing planned vs. actual progress, surfacing stalled projects, and proposing the top 3 focus items for Monday.

### 6. Reusable YouTube & Content Pipeline Automation

- Standardize a repeatable workflow per channel: **Idea → Script → Thumbnail → Upload/Schedule → Analytics**.
- Spinning up a new channel reuses the same pipeline template and feeds metrics directly into `SocialAnalyticsView.tsx`.

### 7. Revenue & ROI Ledger per Side Hustle

- Pair existing `costs` / `orgTokenBudget` tracking with simple income entries per app or channel.
- Calculate net ROI (revenue vs. AI spend + time logged) so it is obvious which side hustles to double down on and which to pause.

---

## 5. Suggested Phased Roadmap

1. **Phase A — Shared Google Drive / Sheets Sync Layer**
   - Add Drive/Sheets scopes to `googleOAuthService.ts`.
   - Build a main-process sync service + IPC bridge supporting pull, push, offline queue, and conflict detection.
   - Replace `gymMentorFixture.ts` / `phaseFixtures.ts` in `HabitsAndGymPanel.tsx` and `AppLauncherAndSyncBar.tsx` with live synced reads/writes.
2. **Phase B — Jarvis Morning & Good-Night Routine Engine**
   - Add `goodMorningRoutine`, `goodNightRoutine`, and `logHabit` intents to `capabilities.ts`.
   - Extend `orgTodayDigest.ts` (or compose a new `lifeDigest` layer) to merge org digests with Drive-synced app metrics.
   - Implement the interactive night check-in loop that pushes spoken logs back to Drive.
3. **Phase C — App Registry & Deep-Link Launching**
   - Add the allowlisted app registry store and main-process launcher IPC (`launchApp`).
   - Wire `AppLauncherAndSyncBar.tsx` and Jarvis `launchApp` to open Windows `.exe`, custom URI schemes, or in-app web tabs.
4. **Phase D — Root Mentor Aggregator & 2027 Reviews**
   - Expose structured cross-department summary tools to the Mentor head.
   - Add 2027 quarterly goals, Sunday weekly reviews, YouTube pipeline templates, and per-hustle ROI tracking.

---

## 6. Open Decisions

- **Sync storage format per app:** Google Sheets tabs (`SyncSchemaV2`) vs. JSON files in Google Drive (or Sheets for structured logs + JSON for app state/snapshots).
- **Windows Flutter builds:** Install Visual Studio Desktop C++ workload when ready to compile native Windows binaries, or use embedded web/PWA builds in the meantime.
- **Mobile trigger transport:** Use Telegram bot / `orgMobilePush` notifications with deep links for phone-side actions, or add a lightweight Tailscale/HTTP listener inside the Flutter mobile apps.

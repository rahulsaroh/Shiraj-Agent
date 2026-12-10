# Documentation Index

- **Architecture**
  - [`architecture/overview.md`](architecture/overview.md) — Three-runtime architecture (Renderer, Main process, aioncore) and IPC/HTTP boundaries
  - [`organization-canvas.md`](organization-canvas.md) — Organization Canvas layout and node design
  - [`browser-automation.md`](browser-automation.md) — Browser automation runtime notes
- **Audits & Quality**
  - [`quality/BASELINE.md`](quality/BASELINE.md) — Phase 0 measurable baseline metrics & ratchet thresholds
  - [`quality/SCORECARD.md`](quality/SCORECARD.md) — Round 2 verification, measurements, and remaining acceptance checks
  - [`audits/ORG_WORKFLOW_REPORT.md`](audits/ORG_WORKFLOW_REPORT.md) — Organization Mode QA audit (baseline for Phase 3 & Phase 9)
  - [`audits/DEEP_APP_AUDIT.md`](audits/DEEP_APP_AUDIT.md) — Historical feature opportunities audit (superseded in part)
  - [`audits/ENHANCEMENT_REPORT.md`](audits/ENHANCEMENT_REPORT.md) — Historical enhancement roadmap (superseded)
- **Branding & Planning**
  - [`branding-migration.md`](branding-migration.md) — Staged rebranding plan (AionUi → Shiraj Agent)
  - [`future-plans/Sidebar Redesign Plan.md`](future-plans/Sidebar%20Redesign%20Plan.md) — Organization Sidebar UI/UX redesign specification
- **Contributing & Guides**
  - [`contributing/development.md`](contributing/development.md) — Local environment setup
  - [`contributing/file-structure.md`](contributing/file-structure.md) — Directory size and naming rules
  - [`guides/`](guides/) — Deployment, WebUI, and troubleshooting guides
  - [`prds/`](prds/) — Product requirements documents
  - [`theming/`](theming/) — Theme tokens and styling docs

## Organization quick start

1. Open the desktop app and configure a model provider in Settings.
2. Open **Organization** in the sidebar. In the master workspace dialog, choose a dedicated folder that contains only the work you want Organization agents to access.
3. Open the **Root CEO** chat, select a model, and describe the departments and projects you need. When a proposal appears, review the folder assignments and make any edits before approving it.
4. Open a project from the canvas or sidebar and assign its workspace inside the parent department. Review any execution confirmation before allowing the operation.
5. Use **Reset** on the canvas to see the affected records and export a JSON backup before confirming a reset.

| Capability                              | Round 2 evidence                                                                                                                               |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Command approval                        | The desktop test exercises **Allow Once** and **Reject Once**.                                                                                 |
| Task storage                            | The desktop test creates tasks and verifies that they persist across reload.                                                                   |
| Model delegation with the window closed | The background setting keeps Electron running. The Organization chat still starts delegation in the renderer.                                  |
| SQLite migration                        | The [migration plan](architecture/PHASE-R2-MIGRATION-PLAN.md) defines the backup and rollback checks required before a live profile migration. |

If a workspace grant is rejected, verify that the project folder is inside its department and that both are inside the master workspace. If a chat cannot start a model, check the provider configuration and model on that chat. The complete walkthrough and screenshots remain to be verified from a clean clone.

# AionUi Deep App Audit — Feature Opportunities

> **Status:** Superseded in part by the phase-wise improvement plan (`audit report 09.12.2026.md`) and `docs/quality/BASELINE.md`. Retained for historical reference.

**Date**: 2026-11-02
**Scope**: Desktop (Electron/React), Mobile (Expo), WebUI, organization/team, gateway, skills/tools, conversation runtime.

## A. Executive Summary

AionUi is a multi-agent workbench (aionrs/acp/gemini/legacy) with MCP tools, skills hub, cron, browser automation, gateway routing, organization/team chat, a mobile companion, and WebUI. Existing depth is high; remaining opportunity concentrates in discoverability, operational feedback, accuracy guardrails, and cross-surface parity (desktop ↔ mobile ↔ web).

Six quick wins already captured in docs/ENHANCEMENT_REPORT.md. This audit extends with ~55 additional candidates.

## B. Working / Reliability

1. Retry with backoff + resume on agent stream interruptions (partial recovery).
2. Idempotent send (client message id + server dedup) for flaky networks.
3. Offline queue for messages while disconnected, auto-flush on reconnect.
4. Conversation integrity check on load (repair truncated/corrupt history).
5. Crash-safe draft persistence snapshot/restore.
6. Health dashboard aggregating runtimes, MCP, gateway, browser automation.
7. Structured error codes with actionable remediation hints.
8. Telemetry opt-in for failure rates + anonymized feature usage.

## C. Easiness / UX

9. Command palette (Ctrl+K) unifying navigation, slash commands, settings, recent chats.
10. Onboarding wizard (provider keys, default agent, theme, WebUI password).
11. Empty-state guidance in every page with one-click starters.
12. Inline help tooltips on settings fields.
13. Drag-and-drop file/attachment into send box and preview; paste image.
14. Message reactions/bookmarks.
15. Conversation templates/starter prompts gallery.
16. Split view comparing two conversations/agent outputs.
17. Focus mode (distraction-free chat).
18. Customizable sidebar (reorder/pin/hide).
19. Global search across conversations, files, skills, settings.
20. Quick switcher between workspaces/organizations.

## D. Accuracy / Quality

21. Response verification pass (second-agent critique/consensus).
22. Citation/source display for web search and RAG.
23. Hallucination guard requiring tool-grounded facts for numeric claims.
24. Diff-aware code edits with accept/reject per hunk.
25. Test runner integration surfacing pass/fail inline.
26. Lint/typecheck feedback inline after code changes.
27. Prompt linting (ambiguous/overlong prompts).
28. Model capability badges + automatic fallback.

## E. Effectiveness / Productivity

29. Batch operations (multi-select delete/export/archive/tag).
30. Saved searches / smart folders.
31. Conversation tagging & color labels with filter.
32. Snippet library (/snippet).
33. Keyboard-first navigation throughout.
34. Automation recipes (cron + agent + tool + notification).
35. Notification center (approvals, cron, gateway, mentions).
36. Export formats: PDF, HTML, JSON, shareable link.
37. Import from other tools (ChatGPT/Claude export, Markdown, JSONL).
38. Cost analytics per conversation/agent + budget alerts.
39. Quota forecasting from usage trend.
40. Performance profiling panel (throughput, latency, tool round-trips).

## F. Cross-Surface Parity (Mobile & WebUI)

41. Mobile parity: approvals, cron, skills, file preview download.
42. Push notifications for approvals/cron on mobile.
43. WebUI offline/PWA with service worker caching.
44. Responsive layout polish for small screens.
45. Shared session state sync desktop↔mobile.

## G. Security & Governance

46. Secrets vault with OS keychain + rotation reminders.
47. Audit log of tool invocations, file writes, approvals (exportable).
48. Role-based access in organization/team (viewer/editor/admin).
49. Sandbox policy profiles selectable per conversation.
50. PII redaction before sending to providers.

## H. Developer / Extensibility

51. Plugin SDK with documented hooks.
52. Theme marketplace (sharing/import).
53. Skill testing harness (isolation + mocked inputs).
54. OpenAPI/automation endpoint for external integrations.
55. Localization completeness check extended to mobile.

## I. Recommended Top 10

1. Command palette (Ctrl+K)
2. Global search
3. Conversation templates
4. Batch conversation ops
5. Retry/resume on stream errors
6. Citation display
7. Notification center
8. Onboarding wizard
9. Audit log
10. Mobile parity (approvals/cron)

## J. Notes

- Build on existing six enhancements in docs/ENHANCEMENT_REPORT.md; do not duplicate.
- Respect process boundaries and IPC bridge rules per AGENTS.md.
- New user-facing text must use i18n keys; run bun run i18n:types and node scripts/check-i18n.js.
- Each item should ship with focused Vitest tests (>=80% coverage target).

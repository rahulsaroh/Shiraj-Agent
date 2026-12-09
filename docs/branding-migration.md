# Staged Rebranding Plan: AionUi → Shiraj Agent

This document defines the staged migration from upstream **AionUi** branding to **Shiraj Agent** while preserving backward compatibility for user data and internal contracts.

## Stage 1 — User-Visible Branding (Executed in Phase 1)

- Window titles, app display name, installer product name, `readme.md`, `NOTICE`, and user-facing i18n strings.
- **Status:** Active; user-facing desktop/README surfaces already use `Shiraj Agent`. Remaining user-visible `AionUi` occurrences in i18n/UI copy are updated without altering internal keys.

## Stage 2 — Developer Docs, Comments & Log Prefixes (Executed in Phase 1)

- Developer-facing documentation, code comments, and logger prefixes (`[Shiraj:...]` for new/standardized logger).
- Upstream links and historical references (`AionUi`, `iOfficeAI/AionUi`) are preserved where attributing upstream work.

## Stage 3 — Internal Identifiers & Persistence Keys (DEFERRED — Requires Migration & Explicit Approval)

**Do NOT execute without a versioned migration, rollback plan, and explicit user approval.**

Includes:

- `localStorage` / org storage keys (`aionui:org-*`, `aionui:org-ui`, `aionui:active-scope`)
- SQLite database filenames and table/column names
- IPC channel names and protocol handlers (`aionui://`)
- Environment variables (`AIONUI_SHARED_USER_DATA`, `AIONUI_MULTI_INSTANCE`)
- Package/workspace internal scopes (`@aionui/web-host`)

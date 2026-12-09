<p align="center">
  <img src="./resources/shiraj-agent/banner.jpg" alt="Shiraj Agent - Autonomous AI Workplace, Multi-Agent Teams & Organization Command" width="100%">
</p>

<p align="center">
  <a href="https://github.com/rahulsaroh/Shiraj-Agent/releases">
    <img src="https://img.shields.io/badge/version-2.2.2-10b981?style=flat-square" alt="Version">
  </a>
  &nbsp;
  <a href="./LICENSE">
    <img src="https://img.shields.io/badge/license-Apache--2.0-10b981?style=flat-square&logo=apache&logoColor=white" alt="License">
  </a>
  &nbsp;
  <img src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows%20%7C%20Linux-1f2937?style=flat-square" alt="Platform">
  &nbsp;
  <img src="https://img.shields.io/badge/desktop%20%2B%20webui-Electron%20%2B%20React%20%2B%20Bun-059669?style=flat-square" alt="Stack">
</p>

<p align="center">
  <strong>An open-source, local-first AI Workplace for Multi-Agent Teams, Organization Command &amp; 24/7 Automation</strong><br>
  <em>Built-in Agent · 40+ External CLI Agents · Organization Canvas · Any API Key · Remote Channels · Cross-Platform</em>
</p>

<p align="center">
  <a href="#-quick-start">Quick Start</a> ·
  <a href="#-core-capabilities">Core Capabilities</a> ·
  <a href="#-organization-command">Organization Command</a> ·
  <a href="#-assistants--skills">Assistants &amp; Skills</a> ·
  <a href="#-remote-access--channels">Remote Channels</a> ·
  <a href="#-development">Development</a>
</p>

---

## Why Shiraj Agent?

**Shiraj Agent** turns your local machine into an autonomous AI workplace. Instead of juggling disconnected terminal windows and plain chatboxes, you get one unified desktop and WebUI workspace where built-in and CLI agents read files, execute multi-step workflows, collaborate as teams, and run on schedules — all stored locally with full human-in-the-loop approval.

| Capability                    | Traditional AI Chat Clients  | **Shiraj Agent**                                                        |
| :---------------------------- | :--------------------------- | :---------------------------------------------------------------------- |
| **File & Workspace Access**   | Limited or manual copy-paste | **Full local project & folder operations**                              |
| **Multi-Agent Support**       | Single model / single chat   | **40+ CLI agents + built-in engine in one UI**                          |
| **Team & Org Orchestration**  | None                         | **Team Mode + Organization Command Canvas (CEO, Departments, Budgets)** |
| **Remote & Messaging Access** | Browser only                 | **WebUI + Telegram, Slack, Discord, Lark, DingTalk, WeChat**            |
| **Scheduled Automation**      | None                         | **Built-in Cron, interval & one-time tasks with Keep-Awake**            |
| **Data Privacy**              | Cloud-only                   | **Local SQLite storage & per-action approval controls**                 |

<p align="center">
  <img src="./resources/shiraj-agent/home.png" alt="Shiraj Agent Workplace Home" width="850">
</p>

---

## Core Capabilities

### 1. Organization Command & Executive Canvas

Run AI agents like a structured organization. **Organization Command** lets you appoint a **Global Root CEO**, organize **Departments**, **Teams**, and **Projects**, and monitor **Jobs, Digest, Costs, and Tasks** from a live visual canvas.

- **Hierarchical delegation** — Instruct the Root CEO to spin up departments, assign team leads, and hire specialist agents.
- **Cost & budget guardrails** — Track token/cost ledgers across teams with automatic budget warnings and hard-pause controls.
- **Organization folder binding** — Bind a master workspace folder so departments and teams collaborate on real project deliverables.

<p align="center">
  <img src="./resources/shiraj-agent/organization.png" alt="Shiraj Agent Organization Command" width="850">
</p>

---

### 2. Multi-Agent Workplace & Team Mode

Shiraj Agent ships with a built-in agent engine out of the box and automatically detects **40+ external AI CLI agents** installed on your system.

- **Auto-detected CLI agents** — Claude Code, Codex CLI, Gemini CLI, Cursor, Antigravity, OpenClaw, Kimi, Qwen Code, Goose, OpenCode, GitHub Copilot, Mistral Vibe, Auggie, and more.
- **Team Mode** — A **Leader** agent decomposes complex tasks and delegates subtasks to parallel **Teammate** agents sharing a workspace, async mailbox, and task board.
- **Unified MCP management** — Configure Model Context Protocol servers once and sync them across compatible agents.
- **Granular approvals** — Every sensitive action routes through a dedicated permission dialog and the **Approvals Inbox**.

<p align="center">
  <img src="./resources/shiraj-agent/agents.png" alt="Shiraj Agent Supported Agents" width="850">
</p>

---

### 3. Any Model, Any Provider

Bring your own API keys or run local models — Shiraj Agent gives every model full agentic capabilities (file read/write, web search, image generation, and tool use).

- **Cloud & Official APIs** — Gemini, Vertex AI, Anthropic (Claude), OpenAI, AWS Bedrock, OpenRouter, DeepSeek, xAI, Moonshot (Kimi), Qwen, Zhipu, MiniMax, SiliconFlow, and more.
- **Unified Gateways & Local Models** — NewAPI, Model Provider Hub, Ollama, and LM Studio.

<p align="center">
  <img src="./resources/shiraj-agent/models.png" alt="Shiraj Agent Model Configuration" width="850">
</p>

---

## Assistants & Skills

Shiraj Agent includes **21 built-in professional assistants** and **27+ bundled skills**, plus full support for creating your own custom assistants, custom skills, and extensions.

<table>
  <tr>
    <td align="center" width="50%">
      <img src="./resources/shiraj-agent/assistants.png" alt="Shiraj Agent Assistants" width="420">
      <br><sub><b>Assistants</b> — 21 official + custom assistants</sub>
    </td>
    <td align="center" width="50%">
      <img src="./resources/shiraj-agent/skills.png" alt="Shiraj Agent Skills Hub" width="420">
      <br><sub><b>Skills Hub</b> — Official, custom &amp; extension skill packs</sub>
    </td>
  </tr>
</table>

### Office & Document Automation

Generate directly editable **PowerPoint (`.pptx`)**, **Word (`.docx`)**, and **Excel (`.xlsx` / `.csv`)** deliverables with built-in preview panels:

<table>
  <tr>
    <td align="center" width="33%">
      <img src="./resources/morph-ppt-balanced.gif" alt="Morph PPT generation" width="260">
      <br><sub><b>Morph PPT</b> (`.pptx`)</sub>
    </td>
    <td align="center" width="33%">
      <img src="./resources/readme-demo-assistant-write-paper.gif" alt="Word document assistant" width="260">
      <br><sub><b>Word &amp; Papers</b> (`.docx`)</sub>
    </td>
    <td align="center" width="33%">
      <img src="./resources/readme-demo-assistant-excel.gif" alt="Excel spreadsheet assistant" width="260">
      <br><sub><b>Excel &amp; Charts</b> (`.xlsx`)</sub>
    </td>
  </tr>
</table>

---

## Remote Access & Channels

Control and monitor Shiraj Agent from anywhere via **WebUI** or your favorite messaging apps:

- **WebUI Mode** — Run locally or expose securely over LAN/remote with built-in authentication (`bun run webui` / `bun run webui:remote`).
- **Messaging Channels** — Connect **Telegram**, **Slack**, **Discord**, **Lark**, **DingTalk**, and **WeChat** directly in **Settings → Remote**.

<p align="center">
  <img src="./resources/shiraj-agent/channels.png" alt="Shiraj Agent Remote Channels" width="850">
</p>

---

## Scheduled Tasks (24/7 Autopilot)

Automate recurring workflows with natural language or structured schedules:

- **Flexible triggers** — 5-field Cron expressions (with timezone), fixed intervals, or one-time triggers.
- **Keep-Awake toggle** — Optionally prevent sleep while scheduled jobs are active.
- **Conversation-bound or fresh runs** — Continue inside an existing thread or open a clean session per run.

<p align="center">
  <img src="./resources/shiraj-agent/scheduled-tasks.png" alt="Shiraj Agent Scheduled Tasks" width="850">
</p>

---

## Additional Built-in Modules

- **Today Digest** — Daily summary and channel delivery of active tasks and updates.
- **Pipeline Timeline** — Resumable multi-step pipeline execution and publishing view.
- **Costs & Budget Ledger** — Per-model, per-agent, and per-team spend tracking.
- **10+ Instant File Previews** — Built-in viewers for Markdown, Code, Diffs, PDFs, Office docs, Mermaid diagrams, HTML, and images.
- **Desktop Pet & Voice** — Optional interactive desktop companion and voice input/output controls.

---

## Quick Start

### System Requirements

- **Windows**: Windows 10 or higher
- **macOS**: macOS 10.15 or higher
- **Linux**: Ubuntu 18.04+ / Debian 10+ / Fedora 32+
- **Runtime (from source)**: Node.js 22+, Bun, and Python (for native modules)

### Run from Source

```bash
# 1. Clone the repository
git clone https://github.com/rahulsaroh/Shiraj-Agent.git
cd Shiraj-Agent

# 2. Install dependencies
bun install

# 3. Start the Electron desktop app in development mode
bun run dev
```

### Run WebUI (Headless / Browser Mode)

```bash
# Local WebUI (default port 25809)
bun run webui

# Remote-accessible WebUI
bun run webui:remote
```

### Build Desktop Installers

```bash
# Build main, preload, and renderer bundles
bun run package

# Package installer for your current platform
bun run build-win      # Windows
bun run build-mac      # macOS (arm64 + x64)
bun run build-deb      # Linux
```

---

## Development

For repository architecture, coding conventions, i18n workflow, and testing standards, see:

- [AGENTS.md](AGENTS.md) — Project conventions, process boundaries, and pre-push checks
- [CONTRIBUTING.md](CONTRIBUTING.md) — Commit format and PR checklist
- [docs/architecture/overview.md](docs/architecture/overview.md) — Main / Preload / Renderer architecture
- [docs/contributing/development.md](docs/contributing/development.md) — Full macOS, Linux, and Windows setup

Common developer commands:

```bash
bun run lint:fix       # Auto-fix lint issues (oxlint)
bun run format         # Format codebase (oxfmt)
bunx tsc --noEmit      # TypeScript typecheck
bun run test           # Run Vitest test suite
```

---

## Acknowledgements / Built on AionUi

**Shiraj Agent** is built on top of **[AionUi](https://github.com/iOfficeAI/AionUi)** (licensed under Apache-2.0). We gratefully acknowledge the AionUi authors and contributors for the core multi-agent desktop/WebUI architecture, ACP/aionrs/Gemini runtime integration, MCP management, skills hub, cron scheduler, and office/document preview capabilities.

**Shiraj Agent original additions include:**

- **Organization Command** — Root CEO, Departments, Teams, Projects, 2D Org-Chart Canvas, and Command Center
- **Organization Security & Folder Scoping** — Main-process master root isolation, approval tokens, and sandboxed folder tools
- **Organization Telegram & Automation Integrations** — Org-level channel routing and workflow orchestration

---

## License

This project is licensed under the [Apache-2.0 License](LICENSE).

<div align="center">

**If you find Shiraj Agent useful, consider giving the repository a star!**

[Report Issue](https://github.com/rahulsaroh/Shiraj-Agent/issues) · [Releases](https://github.com/rahulsaroh/Shiraj-Agent/releases)

</div>

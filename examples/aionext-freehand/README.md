# FreeHand ACP Adapter Extension (`aionext-freehand`)

Integrates [Microsoft Research's FreeHand](https://github.com/microsoft/FreeHand) (`freehand-ai`) into AionUi via its native ACP v1 stdio server (`freehand acp`).

## Prerequisites

- **Python 3.10+** (or [`uv`](https://docs.astral.sh/uv/))
- API credentials for a frontier model provider (e.g. `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, Azure OpenAI, Bedrock, Vertex AI, or `freehand login`)

## How It Works

1. `lifecycle.onInstall` runs `scripts/install.ts` with `bun`, creating an isolated virtual environment inside `AIONUI_AGENT_INSTALL_DIR/venv`, installing `freehand-ai` from PyPI, and exposing `freehand` (or `freehand.cmd` on Windows) under `AIONUI_AGENT_INSTALL_DIR/bin`.
2. AionUi launches FreeHand using `freehand acp` over stdio (`connectionType: "stdio"`, `acpArgs: ["acp"]`).

## Authentication

Either run `freehand login` in a terminal once, or configure provider environment variables (such as `ANTHROPIC_API_KEY` or `OPENAI_API_KEY`) directly in AionUi's **Settings → Agents → FreeHand → Environment Variables**.

## Security Note (Sandboxing)

FreeHand gives the model direct shell access (`bash`) without interactive command approval prompts. For untrusted repositories, run FreeHand inside a Docker container per Microsoft's container guide (`docs/container.md` in `microsoft/FreeHand`), or point the agent CLI path in AionUi to a wrapper script that invokes `docker run --rm -i -v "$PWD":/work -e OPENAI_API_KEY freehand acp`.

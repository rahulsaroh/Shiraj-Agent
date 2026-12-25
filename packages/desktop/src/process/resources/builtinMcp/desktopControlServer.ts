#!/usr/bin/env node
/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Built-in MCP server for OS-level Desktop GUI Control ("aionui-desktop-control").
 * Runs as a standalone stdio process spawned by the MCP client (aioncore or external ACP agents).
 * Forwards tool execution to the Electron main process bridge via authenticated localhost HTTP.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { BUILTIN_DESKTOP_CONTROL_NAME } from './constants';

const logDiagnostic = (message: string): void => {
  process.stderr.write(`[builtin-mcp-desktop-control] ${message}\n`);
};

type BridgeResponse = {
  success: boolean;
  tool?: string;
  data?: unknown;
  error?: string;
  durationMs?: number;
};

function readDesktopControlDiscovery(): { port: string; token: string } | null {
  const candidates: string[] = [];
  const override = process.env.AIONUI_DESKTOP_CONTROL_DISCOVERY_FILE?.trim();
  if (override) {
    candidates.push(override);
  }
  candidates.push(path.join(os.tmpdir(), 'aionui-desktop-control-bridge.json'));
  candidates.push(path.join(os.homedir(), '.aionui', 'desktop-control-bridge.json'));
  if (process.env.APPDATA) {
    for (const dir of ['AionUi-Dev', 'AionUi', 'shiraj agent']) {
      candidates.push(path.join(process.env.APPDATA, dir, 'desktop-control-bridge.json'));
    }
  }

  for (const filePath of candidates) {
    try {
      if (!fs.existsSync(filePath)) continue;
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as {
        port?: number | string;
        token?: string;
      };
      if (parsed && parsed.port && typeof parsed.token === 'string' && parsed.token.length > 0) {
        return { port: String(parsed.port), token: parsed.token };
      }
    } catch {
      // Ignore malformed or unreadable discovery file
    }
  }
  return null;
}

async function postDesktopBridge(
  port: string,
  token: string,
  tool: string,
  args: Record<string, unknown>
): Promise<{ status: number; response?: BridgeResponse; errorText?: string }> {
  const res = await fetch(`http://127.0.0.1:${port}/api/desktop-tool`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ tool, args }),
  });

  if (!res.ok) {
    return { status: res.status, errorText: await res.text() };
  }

  return { status: res.status, response: (await res.json()) as BridgeResponse };
}

async function callDesktopBridge(tool: string, args: Record<string, unknown> = {}): Promise<BridgeResponse> {
  let port = process.env.AIONUI_DESKTOP_CONTROL_PORT?.trim();
  let token = process.env.AIONUI_DESKTOP_CONTROL_TOKEN?.trim();

  if (!port || !token) {
    const discovered = readDesktopControlDiscovery();
    if (discovered) {
      port = discovered.port;
      token = discovered.token;
      process.env.AIONUI_DESKTOP_CONTROL_PORT = port;
      process.env.AIONUI_DESKTOP_CONTROL_TOKEN = token;
    }
  }

  if (!port || !token) {
    return {
      success: false,
      error:
        'Desktop Control bridge is unavailable (missing AIONUI_DESKTOP_CONTROL_PORT or TOKEN and no discovery file found). Restart Shiraj Agent if this persists.',
    };
  }

  try {
    const first = await postDesktopBridge(port, token, tool, args);
    if (first.response) {
      return first.response;
    }

    if (first.status === 403) {
      const discovered = readDesktopControlDiscovery();
      if (discovered && (discovered.port !== port || discovered.token !== token)) {
        process.env.AIONUI_DESKTOP_CONTROL_PORT = discovered.port;
        process.env.AIONUI_DESKTOP_CONTROL_TOKEN = discovered.token;
        const retry = await postDesktopBridge(discovered.port, discovered.token, tool, args);
        if (retry.response) {
          return retry.response;
        }
        return {
          success: false,
          error: `Desktop Control bridge HTTP ${retry.status}: ${retry.errorText ?? ''}`,
        };
      }
    }

    return {
      success: false,
      error: `Desktop Control bridge HTTP ${first.status}: ${first.errorText ?? ''}`,
    };
  } catch (err) {
    const discovered = readDesktopControlDiscovery();
    if (discovered && (discovered.port !== port || discovered.token !== token)) {
      try {
        process.env.AIONUI_DESKTOP_CONTROL_PORT = discovered.port;
        process.env.AIONUI_DESKTOP_CONTROL_TOKEN = discovered.token;
        const retry = await postDesktopBridge(discovered.port, discovered.token, tool, args);
        if (retry.response) {
          return retry.response;
        }
      } catch {
        // Fall through to original error
      }
    }
    return {
      success: false,
      error: `Desktop Control bridge communication failed: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

function formatTextResponse(response: BridgeResponse) {
  if (!response.success) {
    return {
      content: [
        {
          type: 'text' as const,
          text: `Error: ${response.error || 'Unknown error occurred during desktop control execution.'}`,
        },
      ],
      isError: true,
    };
  }

  const outputText =
    typeof response.data === 'string' ? response.data : JSON.stringify(response.data ?? { success: true }, null, 2);

  return {
    content: [
      {
        type: 'text' as const,
        text: outputText,
      },
    ],
  };
}

async function main() {
  logDiagnostic('Starting aionui-desktop-control MCP server...');

  const server = new McpServer({
    name: BUILTIN_DESKTOP_CONTROL_NAME,
    version: '1.0.0',
  });

  server.tool(
    'desktop_screenshot',
    'Capture a screenshot of the user PC screen (physical pixel coordinates) along with display bounds and scale factors. Optionally overlay a labeled pixel coordinate grid for accurate target measurement.',
    {
      displayIndex: z
        .number()
        .int()
        .min(0)
        .optional()
        .describe('0-based display index to capture (default 0, primary/first display).'),
      gridOverlay: z
        .boolean()
        .optional()
        .describe('Set true to draw a semi-transparent labeled pixel coordinate grid over the screenshot.'),
      gridSpacing: z
        .number()
        .int()
        .min(40)
        .max(400)
        .optional()
        .describe('Pixel interval between grid lines when gridOverlay=true (default 100).'),
    },
    async (args) => {
      const res = await callDesktopBridge('desktop_screenshot', args);
      if (!res.success || !res.data || typeof res.data !== 'object') {
        return formatTextResponse(res);
      }

      const shot = res.data as {
        base64: string;
        mimeType: string;
        width: number;
        height: number;
        scaleFactor: number;
        displayId: number;
        displayIndex: number;
        displays: unknown[];
        gridOverlay?: boolean;
        gridSpacing?: number;
      };

      const metadata = {
        width: shot.width,
        height: shot.height,
        scaleFactor: shot.scaleFactor,
        displayId: shot.displayId,
        displayIndex: shot.displayIndex,
        displays: shot.displays,
        ...(shot.gridOverlay ? { gridOverlay: true, gridSpacing: shot.gridSpacing } : {}),
      };

      return {
        content: [
          {
            type: 'image' as const,
            data: shot.base64,
            mimeType: shot.mimeType || 'image/png',
          },
          {
            type: 'text' as const,
            text: JSON.stringify(metadata, null, 2),
          },
        ],
      };
    }
  );

  server.tool(
    'desktop_list_windows',
    'List visible top-level desktop windows on the PC with hwnd, title, processName, pid, bounds, and foreground state.',
    {},
    async () => {
      const res = await callDesktopBridge('desktop_list_windows', {});
      return formatTextResponse(res);
    }
  );

  server.tool(
    'desktop_focus_window',
    'Restore (if minimized) and bring a desktop window to the foreground by hwnd, partial title, or pid.',
    {
      hwnd: z.string().optional().describe('Hex window handle (e.g. "0x1A0B2C").'),
      title: z.string().optional().describe('Case-insensitive substring of the window title.'),
      pid: z.number().int().positive().optional().describe('Process ID of the target window.'),
    },
    async (args) => {
      const res = await callDesktopBridge('desktop_focus_window', args);
      return formatTextResponse(res);
    }
  );

  server.tool(
    'desktop_ui_tree',
    'Inspect native Windows UI Automation elements for the foreground or specified window, returning element names, types, and clickable center coordinates.',
    {
      hwnd: z.string().optional().describe('Optional hex window handle (defaults to foreground window).'),
      title: z.string().optional().describe('Optional case-insensitive window title substring.'),
      maxDepth: z.number().int().min(1).max(8).optional().describe('Maximum tree depth (1-8, default 4).'),
      maxNodes: z
        .number()
        .int()
        .min(10)
        .max(400)
        .optional()
        .describe('Maximum nodes to collect (10-400, default 120).'),
    },
    async (args) => {
      const res = await callDesktopBridge('desktop_ui_tree', args);
      return formatTextResponse(res);
    }
  );

  server.tool(
    'desktop_click',
    'Click the mouse at physical screen coordinates (x, y). Use desktop_screenshot or desktop_ui_tree first to locate targets accurately.',
    {
      x: z.number().describe('Physical screen X coordinate in pixels.'),
      y: z.number().describe('Physical screen Y coordinate in pixels.'),
      button: z.enum(['left', 'right', 'middle']).optional().describe('Mouse button (default "left").'),
      clickCount: z.number().int().min(1).max(3).optional().describe('Click count (1 for single, 2 for double).'),
    },
    async (args) => {
      const res = await callDesktopBridge('desktop_click', args);
      return formatTextResponse(res);
    }
  );

  server.tool(
    'desktop_move',
    'Move the mouse cursor to (x, y), or drag from (x, y) to (toX, toY).',
    {
      x: z.number().describe('Start or target X coordinate.'),
      y: z.number().describe('Start or target Y coordinate.'),
      drag: z.boolean().optional().describe('Set true to hold left button and drag to (toX, toY).'),
      toX: z.number().optional().describe('Destination X coordinate when drag=true.'),
      toY: z.number().optional().describe('Destination Y coordinate when drag=true.'),
    },
    async (args) => {
      const res = await callDesktopBridge('desktop_move', args);
      return formatTextResponse(res);
    }
  );

  server.tool(
    'desktop_drag',
    'Smoothly drag the mouse from (fromX, fromY) to (toX, toY) with interpolated steps for reliable drag-and-drop, slider adjustment, or text selection.',
    {
      fromX: z.number().describe('Starting physical screen X coordinate.'),
      fromY: z.number().describe('Starting physical screen Y coordinate.'),
      toX: z.number().describe('Destination physical screen X coordinate.'),
      toY: z.number().describe('Destination physical screen Y coordinate.'),
      button: z.enum(['left', 'right', 'middle']).optional().describe('Mouse button to hold (default "left").'),
      steps: z.number().int().min(2).max(60).optional().describe('Interpolation steps (default 12).'),
      durationMs: z
        .number()
        .int()
        .min(0)
        .max(3000)
        .optional()
        .describe('Total drag duration in milliseconds (default 200).'),
    },
    async (args) => {
      const res = await callDesktopBridge('desktop_drag', args);
      return formatTextResponse(res);
    }
  );

  server.tool(
    'desktop_type',
    'Type Unicode text into the currently focused desktop window or input field.',
    {
      text: z.string().min(1).describe('Text string to type.'),
    },
    async (args) => {
      const res = await callDesktopBridge('desktop_type', args);
      return formatTextResponse(res);
    }
  );

  server.tool(
    'desktop_hotkey',
    'Press a key or keyboard shortcut combination (e.g. ["Ctrl", "c"], ["Alt", "Tab"], ["Enter"]).',
    {
      keys: z
        .array(z.string())
        .min(1)
        .describe('Ordered list of key names to press together (e.g. ["Ctrl", "Shift", "s"] or ["Enter"]).'),
    },
    async (args) => {
      const res = await callDesktopBridge('desktop_hotkey', args);
      return formatTextResponse(res);
    }
  );

  server.tool(
    'desktop_scroll',
    'Scroll the mouse wheel vertically and/or horizontally (optionally moving to x, y first).',
    {
      x: z.number().optional().describe('Optional X coordinate to move cursor to before scrolling.'),
      y: z.number().optional().describe('Optional Y coordinate to move cursor to before scrolling.'),
      deltaY: z
        .number()
        .int()
        .optional()
        .describe('Vertical wheel delta in Win32 units (120 per notch up, -120 per notch down; default -360).'),
      deltaX: z.number().int().optional().describe('Horizontal wheel delta (default 0).'),
    },
    async (args) => {
      const res = await callDesktopBridge('desktop_scroll', args);
      return formatTextResponse(res);
    }
  );

  server.tool(
    'desktop_get_cursor',
    'Get the current physical screen coordinates (x, y) of the mouse cursor.',
    {},
    async () => {
      const res = await callDesktopBridge('desktop_get_cursor', {});
      return formatTextResponse(res);
    }
  );

  const transport = new StdioServerTransport();
  await server.connect(transport);
  logDiagnostic('aionui-desktop-control MCP server connected.');
}

main().catch((err) => {
  logDiagnostic(`Fatal error: ${err instanceof Error ? err.stack || err.message : String(err)}`);
  process.exit(1);
});

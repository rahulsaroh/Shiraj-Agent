/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import crypto from 'node:crypto';
import http from 'node:http';
import type { ExcelAutomationCommand, ExcelAutomationResult } from '@/common/excelWorkspace';
import { getExcelAutomationService } from '@process/services/excelWorkspace';

type ExcelBridgeRequest = Omit<ExcelAutomationCommand, 'requestId'>;

let bridgeServer: http.Server | null = null;
let bridgePort: number | null = null;
let bridgeToken: string | null = null;

/**
 * Starts the local authenticated HTTP bridge server for Live Excel Automation MCP.
 * Bound to 127.0.0.1 on an ephemeral port and protected by a per-session bearer token.
 */
export async function startExcelAutomationBridgeServer(): Promise<{ port: number; token: string }> {
  if (bridgeServer && bridgePort && bridgeToken) {
    return { port: bridgePort, token: bridgeToken };
  }

  const token = crypto.randomBytes(24).toString('hex');
  bridgeToken = token;

  const server = http.createServer((req, res) => {
    if (req.method !== 'POST' || req.url !== '/api/excel-tool') {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Not found' }));
      return;
    }

    const authHeader = req.headers['authorization'];
    if (!authHeader || authHeader !== `Bearer ${token}`) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Forbidden: invalid authorization token' }));
      return;
    }

    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 2 * 1024 * 1024) {
        res.writeHead(413, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Payload too large' }));
        req.destroy();
      }
    });

    req.on('end', async () => {
      try {
        const payload = JSON.parse(body) as ExcelBridgeRequest;
        if (!payload || typeof payload.action !== 'string' || typeof payload.filePath !== 'string') {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: false, error: 'Missing action or filePath' }));
          return;
        }
        const result: ExcelAutomationResult = await getExcelAutomationService().executeCommand(payload);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(result));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            success: false,
            error: err instanceof Error ? err.message : String(err),
          })
        );
      }
    });
  });

  const port = await new Promise<number>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (addr && typeof addr === 'object') {
        resolve(addr.port);
      } else {
        reject(new Error('Could not bind Excel automation bridge server'));
      }
    });
  });

  bridgeServer = server;
  bridgePort = port;
  getExcelAutomationService().setBridgePort(port);
  return { port, token };
}

export async function stopExcelAutomationBridgeServer(): Promise<void> {
  getExcelAutomationService().setBridgePort(null);
  if (bridgeServer) {
    await new Promise<void>((resolve) => {
      bridgeServer?.close(() => resolve());
    });
    bridgeServer = null;
    bridgePort = null;
    bridgeToken = null;
  }
}

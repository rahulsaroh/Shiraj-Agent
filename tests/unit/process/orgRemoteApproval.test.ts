/**
 * @license
 * Copyright 2026 Shiraj Agent Contributors
 * SPDX-License-Identifier: Apache-2.0
 *
 * Remote (mobile/WebUI) approval decisions resolve the same single-use
 * pending approval that the desktop renderer broker creates. The request is
 * relayed on the bridge as `org:approval-request`; a remote client answers
 * through `resolvePendingOrgApproval` (wired to `org:approval-decision`
 * bridge events in orgBridgeServer).
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
// Import orgBridgeServer first: module load registers the renderer approval
// broker (which now also relays requests to remote bridge clients).
// NOTE: use the same specifiers orgBridgeServer uses internally so Vitest
// loads a single copy of orgExecution/orgScope (relative imports would load
// a second module instance whose broker registry stays empty).
import { resolvePendingOrgApproval } from '@/process/resources/builtinMcp/orgBridgeServer';
import { bridge } from '@/common/platform/bridge';
import { executeRunShell, clearOrgAlwaysAllowedScopes } from '@process/services/org/orgExecution';
import { setMasterRoot, resetMasterRoot } from '@process/services/org/orgScope';
import { _resetApprovalTokens } from '@process/services/org/orgApproval';

interface CapturedApproval {
  requestId: string;
  kind: string;
  projectId: string;
  command?: string;
}

describe('org remote approval resolution (mobile/WebUI)', () => {
  let tempRoot: string;
  let projectFolder: string;
  let captured: CapturedApproval | null;

  const ctxAuto = () => ({ projectId: 'p1', projectFolder, policy: 'auto_edit' as const });
  const masterRoot = () => path.join(tempRoot, 'org');

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aionui-remote-approval-'));
    projectFolder = path.join(tempRoot, 'org', 'projects', 'app1');
    fs.mkdirSync(projectFolder, { recursive: true });
    setMasterRoot(masterRoot());
    _resetApprovalTokens();
    clearOrgAlwaysAllowedScopes();
    captured = null;
    // bridge.emit() goes to the adapter, not local bridge.on listeners.
    // Install a capturing adapter (in production the main adapter forwards
    // to Electron windows + WebSocket clients).
    bridge.adapter({
      emit(name, data) {
        if (name === 'org:approval-request') {
          captured = data as CapturedApproval;
        }
      },
      on() {
        return () => {};
      },
    });
  });

  afterEach(() => {
    resetMasterRoot();
    _resetApprovalTokens();
    // NOTE: do not null the approval broker — orgBridgeServer registered the
    // renderer broker at module load and there is no re-register hook.
    clearOrgAlwaysAllowedScopes();
    try {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    } catch {}
  });

  it('relays the request to bridge clients and resolves with deny', async () => {
    const promise = executeRunShell({ command: 'echo hi' }, ctxAuto(), { masterRoot: masterRoot() });

    await viWaitFor(() => captured !== null);
    expect(captured!.kind).toBe('shell');
    expect(captured!.projectId).toBe('p1');
    expect(captured!.command).toContain('echo hi');

    // Unknown ids and invalid decisions are ignored (request stays pending).
    expect(resolvePendingOrgApproval('no-such-id', 'allow')).toBe(false);
    expect(resolvePendingOrgApproval(captured!.requestId, 'maybe')).toBe(false);
    expect(resolvePendingOrgApproval(123, 'allow')).toBe(false);

    expect(resolvePendingOrgApproval(captured!.requestId, 'deny')).toBe(true);
    const res = await promise;
    expect(res.success).toBe(false);

    // Single-use: a second decision for the same id does nothing.
    expect(resolvePendingOrgApproval(captured!.requestId, 'allow')).toBe(false);
  });

  it('resolves with allow and the command runs', async () => {
    const command = process.platform === 'win32' ? 'Write-Output hello' : 'echo hello';
    const promise = executeRunShell({ command }, ctxAuto(), { masterRoot: masterRoot() });

    await viWaitFor(() => captured !== null);
    expect(resolvePendingOrgApproval(captured!.requestId, 'allow')).toBe(true);

    const res = await promise;
    expect(res.success).toBe(true);
    expect((res.stdout || '').toLowerCase()).toContain('hello');
  });
});

async function viWaitFor(condition: () => boolean): Promise<void> {
  const deadline = Date.now() + 5000;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error('Timed out waiting for condition');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getDataPath } from '@process/utils';

export const logDiagnostic = (message: string): void => {
  process.stderr.write(`[builtin-mcp-org] ${message}\n`);
};

export type OrgMemberRecord = {
  id: string;
  canonicalAgentId?: string;
  name: string;
  role: string;
  skills?: string[];
  systemPrompt?: string;
  assignedTeamIds?: string[];
  lastActiveAt?: number;
  status?: string;
};

export type OrgTeamRecord = {
  id: string;
  name: string;
  parentTeamId?: string | null;
  specialistMembers?: OrgMemberRecord[];
  subTeams?: OrgTeamRecord[];
};

export type OrgProjectRecord = {
  id: string;
  name: string;
  departmentId: string;
  workspacePath?: string;
  goal?: string;
  memberIds?: string[];
  updatedAt?: number;
};

export type OrgDeptRecord = {
  id: string;
  name: string;
  workspacePath?: string;
  description?: string;
  teams?: OrgTeamRecord[];
  linkedProjects?: Array<{ id: string; name?: string; path?: string }>;
};

export type OrgHierarchyRecord = {
  rootCeo?: { workspacePath?: string };
  departments?: OrgDeptRecord[];
  lastUpdated?: number;
};

export type OrgLocalDb = {
  prepare(sql: string): {
    get(...params: unknown[]): unknown;
    all(...params: unknown[]): unknown[];
    run(...params: unknown[]): unknown;
  };
  exec(sql: string): void;
};

let orgDb: OrgLocalDb | null = null;

export function resolveDbPath(): string {
  const candidates: string[] = [process.env.AIONUI_DB_PATH].filter(Boolean) as string[];

  try {
    const p = path.join(getDataPath(), 'aionui.db');
    candidates.push(p);
  } catch {
    // ignore
  }

  const homedir = os.homedir();
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || path.join(homedir, 'AppData', 'Roaming');
    candidates.push(path.join(appData, 'Shiraj Agent', 'shiraj agent', 'aionui.db'));
    candidates.push(path.join(appData, 'shiraj agent', 'shiraj agent', 'aionui.db'));
    candidates.push(path.join(appData, 'AionUi', 'aionui', 'aionui.db'));
    candidates.push(path.join(appData, 'AionUi-Dev', 'aionui', 'aionui.db'));
  } else if (process.platform === 'darwin') {
    candidates.push(path.join(homedir, 'Library', 'Application Support', 'Shiraj Agent', 'shiraj agent', 'aionui.db'));
    candidates.push(path.join(homedir, 'Library', 'Application Support', 'shiraj agent', 'shiraj agent', 'aionui.db'));
    candidates.push(path.join(homedir, 'Library', 'Application Support', 'AionUi', 'aionui', 'aionui.db'));
    candidates.push(path.join(homedir, 'Library', 'Application Support', 'AionUi-Dev', 'aionui', 'aionui.db'));
  } else {
    const configHome = process.env.XDG_CONFIG_HOME || path.join(homedir, '.config');
    candidates.push(path.join(configHome, 'Shiraj Agent', 'shiraj agent', 'aionui.db'));
    candidates.push(path.join(configHome, 'shiraj agent', 'shiraj agent', 'aionui.db'));
    candidates.push(path.join(configHome, 'AionUi', 'aionui', 'aionui.db'));
    candidates.push(path.join(configHome, 'AionUi-Dev', 'aionui', 'aionui.db'));
  }

  candidates.push(path.join(process.cwd(), 'aionui.db'));

  for (const c of candidates) {
    if (fs.existsSync(c)) {
      return c;
    }
  }

  try {
    return path.join(getDataPath(), 'aionui.db');
  } catch {
    return candidates[0] || 'aionui.db';
  }
}

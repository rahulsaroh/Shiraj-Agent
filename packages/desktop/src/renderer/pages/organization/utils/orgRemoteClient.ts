/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { OrgProject, OrgStorageBundle } from '@/types/organization';

const REMOTE_TOKEN_STORAGE_KEY = 'aionui:org-remote-session-token';

export type RemoteHumanRole = 'viewer' | 'contributor' | 'lead' | 'owner';

export type RemoteOrgGrant = {
  id: string;
  name: string;
  role: RemoteHumanRole;
  allowedDepartmentIds: string[];
  allowedProjectIds: string[];
  dailyTokenLimit?: number | null;
  createdAt: number;
  revokedAt?: number | null;
  lastSeenAt?: number | null;
};

export type RemoteOrgBudget = {
  allowed: boolean;
  used: number;
  limit: number | null;
  remaining: number | null;
};

export type RemoteOrgMeResponse = {
  grant: RemoteOrgGrant;
  budget: RemoteOrgBudget;
  masterRootConfigured: boolean;
  hostPlatform: string;
};

/** Returns true when running in a browser / WebUI without Electron IPC. */
export function isRemoteOrgClientMode(): boolean {
  return typeof window !== 'undefined' && !window.electronAPI?.orgGetMasterRoot;
}

export function getStoredRemoteOrgToken(): string | null {
  try {
    return window.localStorage.getItem(REMOTE_TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setStoredRemoteOrgToken(token: string): void {
  try {
    window.localStorage.setItem(REMOTE_TOKEN_STORAGE_KEY, token);
  } catch {
    // Ignore storage quota or private mode errors
  }
}

export function clearRemoteOrgSession(): void {
  try {
    window.localStorage.removeItem(REMOTE_TOKEN_STORAGE_KEY);
  } catch {
    // Ignore
  }
}

async function remoteOrgFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getStoredRemoteOrgToken();
  const headers = new Headers(init.headers);
  if (!headers.has('content-type') && init.body) {
    headers.set('content-type', 'application/json');
  }
  if (token) {
    headers.set('authorization', `Bearer ${token}`);
  }

  const res = await fetch(path, { ...init, headers });
  const json = (await res.json().catch(() => ({}))) as T & { error?: string; message?: string };
  if (!res.ok) {
    if (res.status === 401) {
      clearRemoteOrgSession();
    }
    throw new Error(json.message || json.error || `Remote org request failed (${res.status})`);
  }
  return json;
}

/** Exchange a Host-generated pairing code for a scoped session token. */
export async function pairWithOrgHost(
  code: string,
  deviceName?: string
): Promise<{ sessionToken: string; grant: RemoteOrgGrant; hostPlatform: string }> {
  const res = await remoteOrgFetch<{ sessionToken: string; grant: RemoteOrgGrant; hostPlatform: string }>(
    '/api/org-remote/pair',
    {
      method: 'POST',
      body: JSON.stringify({ code, deviceName: deviceName || navigator.userAgent.slice(0, 64) }),
    }
  );
  setStoredRemoteOrgToken(res.sessionToken);
  return res;
}

export async function getRemoteOrgMe(): Promise<RemoteOrgMeResponse> {
  return remoteOrgFetch<RemoteOrgMeResponse>('/api/org-remote/me');
}

export async function getRemoteOrgBundle(): Promise<OrgStorageBundle | null> {
  const res = await remoteOrgFetch<{ bundle: OrgStorageBundle | null }>('/api/org-remote/bundle');
  return res.bundle;
}

export async function getRemoteOrgProjects(): Promise<OrgProject[]> {
  const res = await remoteOrgFetch<{ projects: OrgProject[] }>('/api/org-remote/projects');
  return res.projects;
}

export async function remoteScanFolder(projectId: string, relativePath = '.'): Promise<unknown> {
  return remoteOrgFetch('/api/org-remote/fs/scan', {
    method: 'POST',
    body: JSON.stringify({ projectId, relativePath }),
  });
}

export async function remoteListDir(projectId: string, relativePath = '.'): Promise<unknown[]> {
  const res = await remoteOrgFetch<{ entries: unknown[] }>('/api/org-remote/fs/list-dir', {
    method: 'POST',
    body: JSON.stringify({ projectId, relativePath }),
  });
  return res.entries;
}

export async function remoteReadFile(
  projectId: string,
  relativePath: string
): Promise<{ content: string; size: number; truncated: boolean }> {
  return remoteOrgFetch('/api/org-remote/fs/read', {
    method: 'POST',
    body: JSON.stringify({ projectId, relativePath }),
  });
}

export async function remoteWriteFile(
  projectId: string,
  relativePath: string,
  content: string
): Promise<{ success: boolean; relativePath: string }> {
  return remoteOrgFetch('/api/org-remote/fs/write', {
    method: 'POST',
    body: JSON.stringify({ projectId, relativePath, content }),
  });
}

export async function remoteRunShell(projectId: string, command: string, relativeCwd = '.'): Promise<unknown> {
  return remoteOrgFetch('/api/org-remote/shell', {
    method: 'POST',
    body: JSON.stringify({ projectId, command, relativeCwd }),
  });
}

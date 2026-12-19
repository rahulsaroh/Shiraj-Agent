/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/** A user-granted folder scope for one org project. Grants never widen deny rules. */
export type FolderGrant = {
  id: string;
  projectId: string;
  /** Absolute, main-validated directory path. */
  rootPath: string;
  scope: 'read' | 'write';
  createdAt: number;
  /** Epoch ms expiry, or null for no expiry. */
  expiresAt: number | null;
  revokedAt?: number;
};

export type FolderGrantInput = {
  projectId: string;
  rootPath: string;
  scope: 'read' | 'write';
  /** Optional TTL in minutes; omit for no expiry. */
  ttlMinutes?: number;
};

/** Shared main/renderer contract for folder grants (enforced in main only). */
export type FolderGrantBridgeAPI = {
  list(projectId: string): Promise<FolderGrant[]>;
  create(input: FolderGrantInput): Promise<FolderGrant>;
  revoke(id: string): Promise<boolean>;
};

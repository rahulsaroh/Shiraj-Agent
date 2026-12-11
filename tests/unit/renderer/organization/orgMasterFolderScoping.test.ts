/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  getDefaultDeptPath,
  getDefaultProjectPath,
  getDefaultTeamPath,
  joinOrgPath,
  sanitizeFolderName,
  validateWithinMaster,
} from '@/renderer/pages/organization/utils/orgPathUtils';
import { ipcBridge } from '@/common';

describe('Organization Master Folder Scoping and Utilities', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('Path Joining & Normalization', () => {
    it('correctly joins POSIX path segments without double slashes', () => {
      const result = joinOrgPath('/Users/user/MyCompany', 'departments', 'engineering');
      expect(result).toBe('/Users/user/MyCompany/departments/engineering');
    });

    it('correctly joins Windows path segments with backslashes', () => {
      const result = joinOrgPath('C:\\Users\\user\\MyCompany', 'departments', 'engineering');
      expect(result).toBe('C:\\Users\\user\\MyCompany\\departments\\engineering');
    });

    it('sanitizes strings into safe folder names', () => {
      expect(sanitizeFolderName('Growth & Marketing / PR')).toBe('growth-marketing-pr');
      expect(sanitizeFolderName('iOS App (v2.0)')).toBe('ios-app-v2-0');
      expect(sanitizeFolderName('   ')).toBe('item');
    });

    it('computes default department, team, and project paths', () => {
      const master = '/workspace/myorg';
      expect(getDefaultDeptPath(master, 'Engineering')).toBe('/workspace/myorg/departments/engineering');
      expect(getDefaultTeamPath(master, 'Engineering', 'Mobile')).toBe(
        '/workspace/myorg/departments/engineering/mobile'
      );
      expect(getDefaultProjectPath(master, 'iOS Redesign')).toBe('/workspace/myorg/projects/ios-redesign');
    });
  });

  describe('Validation within Master Root', () => {
    it('returns error when master root is not set', async () => {
      const res = await validateWithinMaster('/workspace/myorg/dept1', null);
      expect(res.valid).toBe(false);
      expect(res.error).toContain('Organization master folder is not set');
    });

    it('treats empty target path as valid (optional until set)', async () => {
      const res = await validateWithinMaster('', '/workspace/myorg');
      expect(res.valid).toBe(true);
    });

    it('fails closed when native scope verification is unavailable and target is provided', async () => {
      const res = await validateWithinMaster('/workspace/myorg/departments/engineering', '/workspace/myorg');
      expect(res.valid).toBe(false);
      expect(res.error).toBeDefined();
    });

    it('approves folders located inside the master root when natively verified', async () => {
      vi.spyOn(ipcBridge.org, 'assertWithinScope').mockResolvedValue({
        allowed: true,
        resolved: '/workspace/myorg/departments/engineering',
      });
      const res = await validateWithinMaster('/workspace/myorg/departments/engineering', '/workspace/myorg');
      expect(res.valid).toBe(true);
    });

    it('approves exact match of master root itself when natively verified', async () => {
      vi.spyOn(ipcBridge.org, 'assertWithinScope').mockResolvedValue({
        allowed: true,
        resolved: '/workspace/myorg',
      });
      const res = await validateWithinMaster('/workspace/myorg', '/workspace/myorg');
      expect(res.valid).toBe(true);
    });

    it('rejects folders located outside the master root when natively verified', async () => {
      vi.spyOn(ipcBridge.org, 'assertWithinScope').mockResolvedValue({
        allowed: false,
        reason: 'outside',
        resolved: '/other/unrelated/directory',
      });
      const res = await validateWithinMaster('/other/unrelated/directory', '/workspace/myorg');
      expect(res.valid).toBe(false);
      expect(res.error).toBeDefined();
    });
  });
});

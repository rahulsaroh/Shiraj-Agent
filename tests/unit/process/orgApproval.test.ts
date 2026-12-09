/**
 * @license
 * Copyright 2026 Shiraj Agent Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  consumeCommandApprovalToken,
  consumeFileApprovalToken,
  issueCommandApprovalToken,
  issueFileApprovalToken,
  _resetApprovalTokens,
} from '@/process/services/org/orgApproval';

let realNow: typeof Date.now;
let mockNow: number;

const FAKE_NOW = 1_700_000_000_000;

function setNow(n: number) {
  mockNow = n;
  Date.now = () => mockNow;
}

beforeEach(() => {
  _resetApprovalTokens();
  realNow = Date.now;
  mockNow = FAKE_NOW;
  setNow(FAKE_NOW);
});

afterEach(() => {
  Date.now = realNow;
  _resetApprovalTokens();
});

describe('orgApproval command tokens', () => {
  it('single-use: token is consumed and cannot be reused', () => {
    const token = issueCommandApprovalToken('echo hi', 'C:\\workspace');
    expect(consumeCommandApprovalToken(token, 'echo hi', 'C:\\workspace')).toBe(true);
    expect(consumeCommandApprovalToken(token, 'echo hi', 'C:\\workspace')).toBe(false);
  });

  it('binding: wrong command is rejected even with valid token', () => {
    const token = issueCommandApprovalToken('echo hi', 'C:\\workspace');
    expect(consumeCommandApprovalToken(token, 'rm -rf /', 'C:\\workspace')).toBe(false);
    expect(consumeCommandApprovalToken(token, 'echo hi', 'C:\\workspace')).toBe(false);
  });

  it('binding: wrong cwd is rejected even with valid token', () => {
    const token = issueCommandApprovalToken('echo hi', 'C:\\workspace');
    expect(consumeCommandApprovalToken(token, 'echo hi', 'C:\\other')).toBe(false);
    expect(consumeCommandApprovalToken(token, 'echo hi', 'C:\\workspace')).toBe(false);
  });

  it('expiry: token expired after 60s TTL is rejected', () => {
    const token = issueCommandApprovalToken('echo hi', 'C:\\workspace');
    setNow(FAKE_NOW + 60_001);
    expect(consumeCommandApprovalToken(token, 'echo hi', 'C:\\workspace')).toBe(false);
  });

  it('expiry: token within TTL is accepted', () => {
    const token = issueCommandApprovalToken('echo hi', 'C:\\workspace');
    setNow(FAKE_NOW + 59_999);
    expect(consumeCommandApprovalToken(token, 'echo hi', 'C:\\workspace')).toBe(true);
  });

  it('undefined token is rejected', () => {
    expect(consumeCommandApprovalToken(undefined, 'echo hi', 'C:\\workspace')).toBe(false);
    expect(consumeCommandApprovalToken('', 'echo hi', 'C:\\workspace')).toBe(false);
  });
});

describe('orgApproval file tokens', () => {
  it('single-use: file token consumed once cannot be reused', () => {
    const token = issueFileApprovalToken('C:\\workspace\\secret.env');
    expect(consumeFileApprovalToken(token, 'C:\\workspace\\secret.env')).toBe(true);
    expect(consumeFileApprovalToken(token, 'C:\\workspace\\secret.env')).toBe(false);
  });

  it('binding: wrong file path is rejected', () => {
    const token = issueFileApprovalToken('C:\\workspace\\secret.env');
    expect(consumeFileApprovalToken(token, 'C:\\workspace\\other.env')).toBe(false);
    expect(consumeFileApprovalToken(token, 'C:\\workspace\\secret.env')).toBe(false);
  });

  it('expiry: file token expired after 60s TTL is rejected', () => {
    const token = issueFileApprovalToken('C:\\workspace\\secret.env');
    setNow(FAKE_NOW + 60_001);
    expect(consumeFileApprovalToken(token, 'C:\\workspace\\secret.env')).toBe(false);
  });
});

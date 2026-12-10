import { vi } from 'vitest';

/**
 * Shared test helper for mocking ipcBridge.org with all required methods
 * Used by tests that use useOrgStore or orgApi
 */
export function createOrgBridgeMock(overrides: Record<string, unknown> = {}) {
  return {
    loadData: vi.fn(async () => null),
    saveData: vi.fn(async () => undefined),
    getMembers: vi.fn(async () => []),
    getProjects: vi.fn(async () => []),
    saveProjects: vi.fn(async () => true),
    getMasterRoot: vi.fn().mockResolvedValue(''),
    assertWithinScope: vi.fn().mockResolvedValue({ allowed: true, resolved: '' }),
    departmentFolder: vi.fn().mockResolvedValue({ success: false }),
    grantWorkspaceFolder: vi.fn().mockResolvedValue({ valid: true, resolved: '' }),
    onOrgEvent: vi.fn(() => vi.fn()),
    onLiveStep: vi.fn(() => () => {}),
    saveMembers: vi.fn(async () => undefined),
    ...overrides,
  };
}

/**
 * Shared test helper for mocking common ipcBridge
 */
export function createCommonMock(orgOverrides: Record<string, unknown> = {}) {
  return {
    ipcBridge: {
      org: createOrgBridgeMock(orgOverrides),
      cron: {
        onJobExecuted: { on: vi.fn() },
        updateJob: { invoke: vi.fn().mockResolvedValue(undefined) },
        runNow: { invoke: vi.fn().mockResolvedValue(undefined) },
      },
      conversation: {
        create: vi.fn().mockResolvedValue({ id: 'conv-mock' }),
        sendMessage: vi.fn().mockResolvedValue(undefined),
        responseStream: { on: vi.fn() },
      },
      fs: {
        getFilesByDir: { invoke: vi.fn(async () => []) },
      },
      shell: {
        openFile: { invoke: vi.fn(async () => undefined) },
        openFolderWith: { invoke: vi.fn(async () => undefined) },
      },
      dialog: {
        showOpen: { invoke: vi.fn(async () => []) },
      },
    },
  };
}

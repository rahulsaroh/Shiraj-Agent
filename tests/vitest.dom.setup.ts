/**
 * Vitest DOM Test Setup
 * Configuration for React component and hook tests using jsdom
 */

import '@testing-library/jest-dom/vitest';
import { vi } from 'vitest';

// Make this a module

// Extend global types for testing
interface ElectronAPI {
  emit: () => Promise<void>;
  on: () => void;
  windowControls: {
    minimize: () => Promise<void>;
    maximize: () => Promise<void>;
    unmaximize: () => Promise<void>;
    close: () => Promise<void>;
    isMaximized: () => Promise<boolean>;
    onMaximizedChange: () => () => void;
  };
}

declare global {
  // eslint-disable-next-line no-var
  var electronAPI: ElectronAPI;
}

const noop = () => Promise.resolve();

// Mock useOrgStore for tests that need it
const useOrgStoreMock = {
  getOrgStoreSnapshot: vi.fn().mockReturnValue({
    projects: [],
    members: [],
    masterRoot: '',
  }),
  setOrgStoreSnapshot: vi.fn(),
  clearOrgStore: vi.fn(),
};

// Mock Electron APIs for testing
const windowControlsMock = {
  minimize: noop,
  maximize: noop,
  unmaximize: noop,
  close: noop,
  isMaximized: () => Promise.resolve(false),
  onMaximizedChange: (): (() => void) => () => void 0,
};

global.electronAPI = {
  emit: noop,
  on: () => {},
  windowControls: windowControlsMock,
};

if (typeof window !== 'undefined') {
  (window as unknown as { electronAPI: ElectronAPI }).electronAPI = global.electronAPI;
}

// Mock ResizeObserver for Virtuoso
class ResizeObserverMock {
  observe() {}
  unobserve() {}
  disconnect() {}
}

global.ResizeObserver = ResizeObserverMock;

// Mock IntersectionObserver
class IntersectionObserverMock {
  observe() {}
  unobserve() {}
  disconnect() {}
}

global.IntersectionObserver = IntersectionObserverMock as unknown as typeof IntersectionObserver;

// Mock requestAnimationFrame
global.requestAnimationFrame = (callback: FrameRequestCallback) => {
  return setTimeout(() => callback(Date.now()), 0) as unknown as number;
};

global.cancelAnimationFrame = (id: number) => {
  clearTimeout(id);
};

// Mock scrollTo
Element.prototype.scrollTo = () => {};
Element.prototype.scrollIntoView = () => {};

// Mock localStorage (not always available in jsdom)
if (typeof globalThis.localStorage === 'undefined' || typeof globalThis.localStorage?.clear !== 'function') {
  const store = new Map<string, string>();
  const localStorageMock = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, String(value)),
    removeItem: (key: string) => store.delete(key),
    clear: () => store.clear(),
    get length() {
      return store.size;
    },
    key: (index: number) => [...store.keys()][index] ?? null,
  };
  Object.defineProperty(globalThis, 'localStorage', { value: localStorageMock, writable: true });
  if (typeof window !== 'undefined') {
    Object.defineProperty(window, 'localStorage', { value: localStorageMock, writable: true });
  }
}

// Mock ipcBridge.org for tests that use useOrgStore
if (typeof globalThis.ipcBridge === 'undefined') {
  const ipcBridgeMock = {
    org: {
      onOrgEvent: vi.fn(() => vi.fn()),
      loadData: vi.fn(async () => null),
      saveData: vi.fn(async () => undefined),
      getMembers: vi.fn(async () => []),
      getProjects: vi.fn(async () => []),
      saveProjects: vi.fn(async () => true),
      getMasterRoot: vi.fn().mockResolvedValue(''),
      assertWithinScope: vi.fn().mockResolvedValue({ allowed: true, resolved: '' }),
      departmentFolder: vi.fn().mockResolvedValue({ success: false }),
      grantWorkspaceFolder: vi.fn().mockResolvedValue({ valid: true, resolved: '' }),
    },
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
    assistants: {
      list: { invoke: vi.fn().mockResolvedValue([]) },
      get: { invoke: vi.fn().mockResolvedValue({}) },
      create: { invoke: vi.fn().mockResolvedValue({}) },
      update: { invoke: vi.fn().mockResolvedValue({}) },
      delete: { invoke: vi.fn().mockResolvedValue({}) },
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
    httpBridge: {
      request: { invoke: vi.fn(async () => ({})) },
    },
  };
  Object.defineProperty(globalThis, 'ipcBridge', { value: ipcBridgeMock, writable: true });
  if (typeof window !== 'undefined') {
    Object.defineProperty(window, 'ipcBridge', { value: ipcBridgeMock, writable: true });
  }
}

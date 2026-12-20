import { afterEach, expect, it, vi } from 'vitest';
import { createPetWindow, destroyPetWindow, showPetWindow } from '@process/pet/petManager';

const native = vi.hoisted(() => ({
  windows: [] as Array<{
    visible: boolean;
    webContents: { send: ReturnType<typeof vi.fn> };
    destroy: ReturnType<typeof vi.fn>;
  }>,
  menu: vi.fn(),
}));
vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events');
  const display = { workArea: { x: 0, y: 0, width: 1920, height: 1080 } };
  return {
    app: { isPackaged: true, commandLine: { getSwitchValue: () => '' } },
    ipcMain: new EventEmitter(),
    screen: {
      getPrimaryDisplay: () => display,
      getDisplayMatching: () => display,
      getCursorScreenPoint: () => ({ x: 0, y: 0 }),
    },
    Menu: {
      buildFromTemplate: (items: unknown[]) => {
        native.menu(items);
        return { popup: vi.fn() };
      },
    },
    BrowserWindow: class extends EventEmitter {
      static getAllWindows() {
        return [];
      }
      visible = true;
      webContents = { setWindowOpenHandler: vi.fn(), on: vi.fn(), send: vi.fn() };
      constructor() {
        super();
        native.windows.push(this);
      }
      setShape = vi.fn();
      setAlwaysOnTop = vi.fn();
      setIgnoreMouseEvents = vi.fn();
      loadFile = async () => {};
      getBounds = () => display.workArea;
      isVisible = () => this.visible;
      isDestroyed = () => false;
      hide = () => {
        this.visible = false;
      };
      show = () => {
        this.visible = true;
      };
      destroy = vi.fn();
    },
  };
});
vi.mock('@process/services/i18n', () => ({ default: { t: (key: string) => key } }));
vi.mock('@/common/adapter/main', () => ({ setPetNotifyHook: vi.fn() }));
vi.mock('@process/pet/petConfirmManager', () => ({
  initPetConfirmManager: vi.fn(),
  destroyPetConfirmManager: vi.fn(),
}));
vi.mock('@/common/utils/logger', () => ({ createLogger: () => ({ info: vi.fn() }) }));

afterEach(() => {
  destroyPetWindow();
  native.windows.length = 0;
  vi.useRealTimers();
});

it('minimizes both pet layers and the panel, rejects unrelated senders and restores the same windows', async () => {
  vi.useFakeTimers();
  const { ipcMain } = await import('electron');
  createPetWindow();
  const hit = { sender: native.windows[1].webContents };
  ipcMain.emit('pet:click', hit, { count: 1, side: 'left' });
  const panel = native.windows[2];
  ipcMain.emit('pet:minimize', hit);
  expect(native.windows.map((w) => w.visible)).toEqual([true, true, true]);
  ipcMain.emit('pet:minimize', { sender: panel.webContents });
  expect(native.windows.map((w) => w.visible)).toEqual([false, false, false]);
  expect(panel.webContents.send).toHaveBeenCalledWith('pet:minimized');
  expect(panel.destroy).not.toHaveBeenCalled();
  showPetWindow();
  expect(native.windows.map((w) => w.visible)).toEqual([true, true, true]);
  ipcMain.emit('pet:context-menu', hit);
  const items = native.menu.mock.calls[0][0] as Array<{ label: string; click: () => void }>;
  items.find((item) => item.label === 'common.minimize')!.click();
  expect(native.windows.map((w) => w.visible)).toEqual([false, false, false]);
});

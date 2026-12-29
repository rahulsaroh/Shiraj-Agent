import { ipcMain, type IpcMainInvokeEvent } from 'electron';
import { COMPANION_APPS, COMPANION_CHANNELS, type CompanionAppId } from '@/common/types/companionApps';
import { CompanionAppService } from '../services/CompanionAppService';
import { getApplicationMainWindow } from './applicationBridge';

function requireDesktop(event: IpcMainInvokeEvent): void {
  if (event.sender !== getApplicationMainWindow()?.webContents || event.senderFrame !== event.sender.mainFrame) {
    throw new Error('This action is available from desktop Settings.');
  }
}

function requireApp(id: unknown): CompanionAppId {
  if (
    process.platform !== 'win32' ||
    process.arch !== 'x64' ||
    typeof id !== 'string' ||
    !Object.hasOwn(COMPANION_APPS, id)
  ) {
    throw new Error('Unsupported companion app.');
  }
  return id as CompanionAppId;
}

export function registerCompanionAppsBridge(): void {
  const apps = new CompanionAppService();
  ipcMain.handle(COMPANION_CHANNELS.list, (event) => {
    requireDesktop(event);
    return apps.list();
  });
  ipcMain.handle(COMPANION_CHANNELS.install, (event, id: unknown) => {
    requireDesktop(event);
    return apps.install(requireApp(id));
  });
  ipcMain.handle(COMPANION_CHANNELS.run, (event, id: unknown) => {
    requireDesktop(event);
    return apps.run(requireApp(id));
  });
}

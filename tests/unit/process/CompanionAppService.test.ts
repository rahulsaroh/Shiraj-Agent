import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CompanionAppService } from '@process/services/CompanionAppService';

describe('CompanionAppService', () => {
  let temp: string;
  let build: string;
  let service: CompanionAppService;

  beforeEach(async () => {
    temp = await mkdtemp(path.join(os.tmpdir(), 'companion-apps-test-'));
    build = path.join(temp, 'keyvault-build');
    service = new CompanionAppService(temp, build);
  });

  afterEach(async () => {
    await rm(temp, { recursive: true, force: true });
  });

  it('installs the full KeyVault Windows build and leaves the source reusable', async () => {
    await mkdir(path.join(build, 'data'), { recursive: true });
    await writeFile(path.join(build, 'keyvault.exe'), 'runner fixture');
    await writeFile(path.join(build, 'data', 'app.so'), 'runtime fixture');

    await service.install('keyvault');
    await service.install('keyvault');

    expect(await readFile(path.join(temp, 'Programs', 'KeyVault', 'data', 'app.so'), 'utf8')).toBe('runtime fixture');
    expect(await readFile(path.join(build, 'keyvault.exe'), 'utf8')).toBe('runner fixture');
  });

  it('rejects an altered MailCraft archive before unpacking it', async () => {
    const installers = path.join(temp, 'Shiraj Agent Launcher', 'Installers');
    await mkdir(installers, { recursive: true });
    await writeFile(path.join(installers, 'mailcraft-0.19.0-windows-x64-portable.zip'), 'altered');

    await expect(service.install('mailcraft')).rejects.toThrow('checksum');
    await expect(service.run('mailcraft')).rejects.toThrow('Install the app');
  });

  it('can retry when a KeyVault build becomes available', async () => {
    await expect(service.install('keyvault')).rejects.toThrow('missing');
    await mkdir(build);
    await writeFile(path.join(build, 'keyvault.exe'), 'runner fixture');

    await expect(service.install('keyvault')).resolves.toBeUndefined();
  });

  it('rejects an altered Handy installer before executing it', async () => {
    const installers = path.join(temp, 'Shiraj Agent Launcher', 'Installers');
    await mkdir(installers, { recursive: true });
    await writeFile(path.join(installers, 'Handy_0.10.3_x64-setup.exe'), 'altered');

    await expect(service.install('handy')).rejects.toThrow('checksum');
    await expect(service.run('handy')).rejects.toThrow('Install the app');
  });

  it('detects official Handy under %LOCALAPPDATA%\\Handy\\handy.exe and rejects run when missing', async () => {
    const initial = await service.list();
    const handyBefore = initial.find((entry) => entry.id === 'handy');
    expect(handyBefore?.installed).toBe(false);
    await expect(service.run('handy')).rejects.toThrow('Install the app');

    await mkdir(path.join(temp, 'Handy'), { recursive: true });
    await writeFile(path.join(temp, 'Handy', 'handy.exe'), 'handy fixture');

    const after = await service.list();
    expect(after.find((entry) => entry.id === 'handy')?.installed).toBe(true);
    await expect(service.install('handy')).resolves.toBeUndefined();
  });
});

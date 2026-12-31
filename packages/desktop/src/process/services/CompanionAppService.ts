import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { cp, mkdir, mkdtemp, rename, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { COMPANION_APPS, type CompanionAppId, type CompanionAppStatus } from '@/common/types/companionApps';

const execute = promisify(execFile);
const MAILCRAFT_PACKAGE = 'mailcraft-0.19.0-windows-x64-portable';
const HANDY_INSTALLER_FILE = 'Handy_0.10.3_x64-setup.exe';
const HANDY_INSTALLER_SHA256 = 'aefe94ed92b2caa89813827fbc08e230b2809edda9c381a0f7e576353d7d437a';

type Package = { file: string; sha256: string };
type App = {
  executable: string;
  package?: Package;
  windowClass?: string;
};

async function isFile(file: string): Promise<boolean> {
  return stat(file).then(
    (entry) => entry.isFile(),
    () => false
  );
}

async function verifyPackage(file: string, sha256: string): Promise<void> {
  const digest = createHash('sha256');
  for await (const chunk of createReadStream(file)) digest.update(chunk);
  if (digest.digest('hex') !== sha256) throw new Error('The installer checksum did not match.');
}

const openWindow = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class CompanionWindow {
    private delegate bool Visitor(IntPtr hwnd, IntPtr arg);
    [DllImport("user32.dll")] private static extern bool EnumWindows(Visitor visitor, IntPtr arg);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hwnd, out int pid);
    [DllImport("user32.dll")] private static extern IntPtr GetWindow(IntPtr hwnd, uint relationship);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetClassName(IntPtr hwnd, StringBuilder name, int size);
    [DllImport("user32.dll")] private static extern bool ShowWindowAsync(IntPtr hwnd, int command);
    [DllImport("user32.dll")] private static extern bool SetForegroundWindow(IntPtr hwnd);

    public static bool Restore(int pid, string windowClass) {
        bool found = false;
        EnumWindows((hwnd, arg) => {
            int owner;
            GetWindowThreadProcessId(hwnd, out owner);
            if (owner != pid || GetWindow(hwnd, 4) != IntPtr.Zero) return true;
            var name = new StringBuilder(256);
            GetClassName(hwnd, name, name.Capacity);
            if (name.ToString() != windowClass) return true;
            found = ShowWindowAsync(hwnd, 9);
            SetForegroundWindow(hwnd);
            return !found;
        }, IntPtr.Zero);
        return found;
    }
}
'@
$exe = $env:SHIRAJ_COMPANION_EXE
$name = [IO.Path]::GetFileNameWithoutExtension($exe)
$processes = @(Get-Process -Name $name -ErrorAction SilentlyContinue | Where-Object {
    $_.SessionId -eq (Get-Process -Id $PID).SessionId -and
        ($_.Path -eq $exe -or ($env:SHIRAJ_COMPANION_ALTERNATE -and $_.Path -eq $env:SHIRAJ_COMPANION_ALTERNATE))
})
if ($env:SHIRAJ_COMPANION_WINDOW) {
    foreach ($process in $processes) {
        if ([CompanionWindow]::Restore($process.Id, $env:SHIRAJ_COMPANION_WINDOW)) { exit 0 }
    }
}
if ($name -eq 'keyvault' -and $processes.Count) { throw 'KeyVault is still opening. Try again in a moment.' }
$options = @{ FilePath = $exe; WorkingDirectory = Split-Path -Parent $exe; PassThru = $true }
if ($name -eq 'mailcraft') { $options.ArgumentList = @('--control', '7991') }
$launched = Start-Process @options
if (!$processes.Count -and $launched.WaitForExit(750)) {
    throw "The app exited during startup (code $($launched.ExitCode))."
}
`;

export class CompanionAppService {
  private readonly programs: string;
  private readonly installers: string;
  private readonly windows: string;
  private readonly apps: Record<CompanionAppId, App>;
  private readonly pending = new Set<CompanionAppId>();

  constructor(
    localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'),
    private readonly keyVaultBuild = process.env.SHIRAJ_KEYVAULT_BUILD_DIR ||
      path.join(localAppData, 'Shiraj Agent Launcher', 'Installers', 'KeyVault')
  ) {
    this.programs = path.join(localAppData, 'Programs');
    this.installers = path.join(localAppData, 'Shiraj Agent Launcher', 'Installers');
    this.windows = process.env.SystemRoot || 'C:\\Windows';
    const programFiles = process.env.ProgramW6432 || process.env.ProgramFiles || 'C:\\Program Files';
    this.apps = {
      handy: {
        // Official MIT upstream: https://github.com/cjpais/Handy @ cbde284ecdd9c157a9fea81ee7459b4967f9d840 (v0.10.3)
        // Release: https://github.com/cjpais/Handy/releases/download/v0.10.3/Handy_0.10.3_x64-setup.exe
        executable: path.join(localAppData, 'Handy', 'handy.exe'),
        package: {
          file: HANDY_INSTALLER_FILE,
          sha256: HANDY_INSTALLER_SHA256,
        },
      },
      voicestudio: {
        executable: path.join(programFiles, 'VoiceStudio', 'VoiceStudio.exe'),
        package: {
          file: 'VoiceStudio-Setup.exe',
          sha256: '11238cb8b08ea38b9b4e8e3050cd950ee2a2d3af1856d54e5ce6fb877444ad34',
        },
      },
      mailcraft: {
        executable: path.join(this.programs, 'MailCraft', 'mailcraft.exe'),
        windowClass: 'Window Class',
        package: {
          file: MAILCRAFT_PACKAGE + '.zip',
          sha256: '915b91ac7f718c5ef4df01010b27ca3fafb9f42afb4bf87d37cae511a1216b4e',
        },
      },
      hyperframes: {
        executable: path.join(this.programs, 'HyperFrames', 'HyperFrames.exe'),
        windowClass: 'Chrome_WidgetWin_1',
        package: {
          file: 'HyperFrames-Setup.exe',
          sha256: '07b883f188abff7a091e23e2bdcafe2bb7682ebc3a6009ca721283e47dccd4e3',
        },
      },
      keyvault: {
        executable: path.join(this.programs, 'KeyVault', 'keyvault.exe'),
        windowClass: 'FLUTTER_RUNNER_WIN32_WINDOW',
      },
    };
  }

  async list(): Promise<CompanionAppStatus[]> {
    if (process.platform !== 'win32' || process.arch !== 'x64') return [];
    return Promise.all(
      (Object.keys(COMPANION_APPS) as CompanionAppId[]).map(async (id) => ({
        id,
        installed: await isFile(this.apps[id].executable),
        installerAvailable: await isFile(this.installSource(id)),
      }))
    );
  }

  private installSource(id: CompanionAppId): string {
    const installer = this.apps[id].package;
    return installer ? path.join(this.installers, installer.file) : path.join(this.keyVaultBuild, 'keyvault.exe');
  }

  private async powershell(script: string, env: NodeJS.ProcessEnv): Promise<void> {
    const powershell = path.join(this.windows, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const encoded = Buffer.from(script, 'utf16le').toString('base64');
    await execute(powershell, ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
      env: { ...process.env, ...env },
      windowsHide: true,
    });
  }

  async install(id: CompanionAppId): Promise<void> {
    const app = this.apps[id];
    if (this.pending.has(id)) throw new Error('Installation is already running.');
    this.pending.add(id);
    try {
      if (await isFile(app.executable)) return;
      const source = this.installSource(id);
      if (!(await isFile(source))) throw new Error('The installer package is missing.');
      if (app.package) await verifyPackage(source, app.package.sha256);

      if (id === 'voicestudio' || id === 'hyperframes' || id === 'handy') {
        await this.powershell(
          '$ErrorActionPreference = "Stop"; $setup = Start-Process -FilePath $env:SHIRAJ_COMPANION_INSTALLER -Wait -PassThru; exit $setup.ExitCode',
          { SHIRAJ_COMPANION_INSTALLER: source }
        );
      } else {
        await this.installPortable(id, source);
      }

      if (!(await isFile(app.executable)))
        throw new Error('The installer finished without placing the app in its default location.');
    } finally {
      this.pending.delete(id);
    }
  }

  private async installPortable(id: 'mailcraft' | 'keyvault', source: string): Promise<void> {
    const { executable } = this.apps[id];
    const destination = path.dirname(executable);
    await mkdir(this.programs, { recursive: true });
    const stage = await mkdtemp(path.join(this.programs, '.shiraj-companion-'));
    try {
      const payload = path.join(stage, id === 'mailcraft' ? MAILCRAFT_PACKAGE : 'KeyVault');
      if (id === 'mailcraft') {
        await execute(path.join(this.windows, 'System32', 'tar.exe'), ['-xf', source, '-C', stage], {
          windowsHide: true,
        });
      } else {
        await cp(this.keyVaultBuild, payload, { recursive: true });
      }
      if (!(await isFile(path.join(payload, path.basename(executable)))))
        throw new Error('The package did not contain the app.');
      await rename(payload, destination);
    } finally {
      await rm(stage, { recursive: true, force: true });
    }
  }

  async run(id: CompanionAppId): Promise<void> {
    const { executable, windowClass } = this.apps[id];
    if (!(await isFile(executable))) throw new Error('Install the app before running it.');
    await this.powershell(openWindow, {
      SHIRAJ_COMPANION_EXE: executable,
      SHIRAJ_COMPANION_WINDOW: windowClass || '',
      SHIRAJ_COMPANION_ALTERNATE: id === 'keyvault' ? path.join(this.keyVaultBuild, 'keyvault.exe') : '',
    });
  }
}

/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import {
  SKY_DIVE_USER_TAKEOVER_THRESHOLD_PX,
  type DesktopMouseButton,
  type DesktopUiElement,
  type DesktopWindowInfo,
} from '@/common/desktopControl';

const POWERSHELL_TIMEOUT_MS = 15_000;
const DAEMON_RESPONSE_PREFIX = '__AIONUI_DC_RESP__:';

export class UserTakeoverError extends Error {
  public readonly code = 'user_takeover' as const;
  public readonly expected: { x: number; y: number };
  public readonly actual: { x: number; y: number };
  public readonly distancePx: number;

  constructor(expected: { x: number; y: number }, actual: { x: number; y: number }, distancePx: number) {
    super(
      `User took over the mouse cursor (moved ${Math.round(distancePx)}px away from (${expected.x}, ${expected.y}) to (${actual.x}, ${actual.y})).`
    );
    this.name = 'UserTakeoverError';
    this.expected = expected;
    this.actual = actual;
    this.distancePx = distancePx;
  }
}

export type MoveSmoothParams = {
  x: number;
  y: number;
  durationMs?: number;
  detectUserTakeover?: boolean;
  takeoverThresholdPx?: number;
  signal?: AbortSignal;
};

export type LaunchAppResult = {
  launched: boolean;
  appName: string;
  method: 'exe' | 'shortcut' | 'uri';
  target: string;
};

export type OpenUrlResult = {
  opened: boolean;
  url: string;
};

export type WindowsLaunchDeps = {
  openExternal?: (url: string) => Promise<void>;
  openPath?: (targetPath: string) => Promise<string>;
  spawnExe?: (exePath: string, args: string[]) => void;
  fileExists?: (filePath: string) => boolean;
  readDir?: (dirPath: string) => fs.Dirent[];
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
};

const BLOCKED_LAUNCH_APP_NAMES = new Set([
  'cmd',
  'cmd.exe',
  'powershell',
  'powershell.exe',
  'pwsh',
  'pwsh.exe',
  'wscript',
  'wscript.exe',
  'cscript',
  'cscript.exe',
  'mshta',
  'mshta.exe',
  'regedit',
  'regedit.exe',
  'format',
  'diskpart',
  'shutdown',
]);

const UNSAFE_ARG_REGEX = /[;&|`$<>]|(?:^|\s)(?:\/c|\/k|-enc|-encodedcommand|-command)\b/i;

type BuiltinAppTarget = { kind: 'uri'; uri: string } | { kind: 'exe'; candidates: () => string[] };

function getProgramFilesDirs(): string[] {
  return [
    process.env.ProgramFiles,
    process.env['ProgramFiles(x86)'],
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Programs') : undefined,
  ].filter((d): d is string => Boolean(d));
}

function getSystem32Dir(): string {
  return path.join(process.env.SystemRoot || 'C:\\Windows', 'System32');
}

const BUILTIN_WINDOWS_APPS: Record<string, BuiltinAppTarget> = {
  notepad: { kind: 'exe', candidates: () => [path.join(getSystem32Dir(), 'notepad.exe')] },
  calculator: { kind: 'uri', uri: 'calculator:' },
  calc: { kind: 'uri', uri: 'calculator:' },
  paint: { kind: 'exe', candidates: () => [path.join(getSystem32Dir(), 'mspaint.exe')] },
  mspaint: { kind: 'exe', candidates: () => [path.join(getSystem32Dir(), 'mspaint.exe')] },
  explorer: {
    kind: 'exe',
    candidates: () => [path.join(process.env.SystemRoot || 'C:\\Windows', 'explorer.exe')],
  },
  'file explorer': {
    kind: 'exe',
    candidates: () => [path.join(process.env.SystemRoot || 'C:\\Windows', 'explorer.exe')],
  },
  settings: { kind: 'uri', uri: 'ms-settings:' },
  'snipping tool': { kind: 'uri', uri: 'ms-screenclip:' },
  photos: { kind: 'uri', uri: 'ms-photos:' },
  clock: { kind: 'uri', uri: 'ms-clock:' },
  chrome: {
    kind: 'exe',
    candidates: () =>
      getProgramFilesDirs().map((dir) => path.join(dir, 'Google', 'Chrome', 'Application', 'chrome.exe')),
  },
  'google chrome': {
    kind: 'exe',
    candidates: () =>
      getProgramFilesDirs().map((dir) => path.join(dir, 'Google', 'Chrome', 'Application', 'chrome.exe')),
  },
  edge: {
    kind: 'exe',
    candidates: () =>
      getProgramFilesDirs().map((dir) => path.join(dir, 'Microsoft', 'Edge', 'Application', 'msedge.exe')),
  },
  'microsoft edge': {
    kind: 'exe',
    candidates: () =>
      getProgramFilesDirs().map((dir) => path.join(dir, 'Microsoft', 'Edge', 'Application', 'msedge.exe')),
  },
  firefox: {
    kind: 'exe',
    candidates: () => getProgramFilesDirs().map((dir) => path.join(dir, 'Mozilla Firefox', 'firefox.exe')),
  },
  vscode: {
    kind: 'exe',
    candidates: () => [
      ...(process.env.LOCALAPPDATA
        ? [path.join(process.env.LOCALAPPDATA, 'Programs', 'Microsoft VS Code', 'Code.exe')]
        : []),
      ...getProgramFilesDirs().map((dir) => path.join(dir, 'Microsoft VS Code', 'Code.exe')),
    ],
  },
  'visual studio code': {
    kind: 'exe',
    candidates: () => [
      ...(process.env.LOCALAPPDATA
        ? [path.join(process.env.LOCALAPPDATA, 'Programs', 'Microsoft VS Code', 'Code.exe')]
        : []),
      ...getProgramFilesDirs().map((dir) => path.join(dir, 'Microsoft VS Code', 'Code.exe')),
    ],
  },
  code: {
    kind: 'exe',
    candidates: () => [
      ...(process.env.LOCALAPPDATA
        ? [path.join(process.env.LOCALAPPDATA, 'Programs', 'Microsoft VS Code', 'Code.exe')]
        : []),
      ...getProgramFilesDirs().map((dir) => path.join(dir, 'Microsoft VS Code', 'Code.exe')),
    ],
  },
  spotify: {
    kind: 'exe',
    candidates: () => (process.env.APPDATA ? [path.join(process.env.APPDATA, 'Spotify', 'Spotify.exe')] : []),
  },
  vlc: {
    kind: 'exe',
    candidates: () => getProgramFilesDirs().map((dir) => path.join(dir, 'VideoLAN', 'VLC', 'vlc.exe')),
  },
};

export function isAllowlistedAppName(appName: string): boolean {
  const normalized = appName.trim().toLowerCase();
  return normalized in BUILTIN_WINDOWS_APPS;
}

export function validateSafeUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new Error('URL cannot be empty.');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid URL: "${rawUrl}"`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Blocked URL protocol "${parsed.protocol}". Only http:// and https:// are permitted.`);
  }
  return parsed.toString();
}

function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) {
    return Promise.resolve();
  }
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      const err = new Error('Operation aborted.');
      err.name = 'AbortError';
      reject(err);
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      const err = new Error('Operation aborted.');
      err.name = 'AbortError';
      reject(err);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function findStartMenuShortcut(appName: string, readDir: (dirPath: string) => fs.Dirent[]): string | null {
  const query = appName.trim().toLowerCase();
  if (!query) return null;

  const roots = [
    process.env.ProgramData
      ? path.join(process.env.ProgramData, 'Microsoft', 'Windows', 'Start Menu', 'Programs')
      : null,
    process.env.APPDATA ? path.join(process.env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs') : null,
  ].filter((p): p is string => Boolean(p));

  let substringMatch: string | null = null;

  const scan = (dir: string, depth: number): string | null => {
    if (depth > 2) return null;
    let entries: fs.Dirent[];
    try {
      entries = readDir(dir);
    } catch {
      return null;
    }
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        const found = scan(fullPath, depth + 1);
        if (found) return found;
        continue;
      }
      if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.lnk')) {
        continue;
      }
      const stem = entry.name.slice(0, -4).toLowerCase();
      if (stem === query) {
        return fullPath;
      }
      if (!substringMatch && stem.includes(query)) {
        substringMatch = fullPath;
      }
    }
    return null;
  };

  for (const root of roots) {
    const exact = scan(root, 0);
    if (exact) return exact;
  }
  return substringMatch;
}

const VIRTUAL_KEY_MAP: Record<string, number> = {
  backspace: 0x08,
  tab: 0x09,
  enter: 0x0d,
  return: 0x0d,
  shift: 0x10,
  ctrl: 0x11,
  control: 0x11,
  alt: 0x12,
  menu: 0x12,
  pause: 0x13,
  capslock: 0x14,
  esc: 0x1b,
  escape: 0x1b,
  space: 0x20,
  pageup: 0x21,
  pagedown: 0x22,
  end: 0x23,
  home: 0x24,
  left: 0x25,
  arrowleft: 0x25,
  up: 0x26,
  arrowup: 0x26,
  right: 0x27,
  arrowright: 0x27,
  down: 0x28,
  arrowdown: 0x28,
  printscreen: 0x2c,
  insert: 0x2d,
  delete: 0x2e,
  del: 0x2e,
  win: 0x5b,
  lwin: 0x5b,
  meta: 0x5b,
  cmd: 0x5b,
  super: 0x5b,
  rwin: 0x5c,
  f1: 0x70,
  f2: 0x71,
  f3: 0x72,
  f4: 0x73,
  f5: 0x74,
  f6: 0x75,
  f7: 0x76,
  f8: 0x77,
  f9: 0x78,
  f10: 0x79,
  f11: 0x7a,
  f12: 0x7b,
  f13: 0x7c,
  f14: 0x7d,
  f15: 0x7e,
  f16: 0x7f,
  f17: 0x80,
  f18: 0x81,
  f19: 0x82,
  f20: 0x83,
  f21: 0x84,
  f22: 0x85,
  f23: 0x86,
  f24: 0x87,
  ';': 0xba,
  '=': 0xbb,
  ',': 0xbc,
  '-': 0xbd,
  '.': 0xbe,
  '/': 0xbf,
  '`': 0xc0,
  '[': 0xdb,
  '\\': 0xdc,
  ']': 0xdd,
  "'": 0xde,
};

/**
 * Resolve a human-friendly key name (e.g. "Ctrl", "Enter", "a", "F5") into a Windows Virtual Key code.
 */
export function resolveVirtualKeyCode(key: string): number {
  const normalized = key.trim().toLowerCase();
  if (!normalized) {
    throw new Error('Key name cannot be empty.');
  }
  if (normalized in VIRTUAL_KEY_MAP) {
    return VIRTUAL_KEY_MAP[normalized];
  }
  if (/^[a-z0-9]$/.test(normalized)) {
    return normalized.toUpperCase().charCodeAt(0);
  }
  throw new Error(`Unsupported key name: "${key}"`);
}

/**
 * Resolve an array of key names into validated Windows Virtual Key codes.
 */
export function resolveHotkeyCodes(keys: string[]): number[] {
  if (!Array.isArray(keys) || keys.length === 0) {
    throw new Error('At least one key must be provided.');
  }
  return keys.map(resolveVirtualKeyCode);
}

/**
 * Validate finite screen coordinates.
 */
export function validateCoordinates(x: number, y: number): { x: number; y: number } {
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    throw new Error(`Invalid screen coordinates: (${String(x)}, ${String(y)})`);
  }
  return { x: Math.round(x), y: Math.round(y) };
}

/**
 * Shared Win32 P/Invoke preamble compiled once per PowerShell invocation.
 */
export const WIN32_CSHARP_PREAMBLE = `
$win32Code = @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

namespace AionUiDesktop {
  [StructLayout(LayoutKind.Sequential)]
  public struct POINT {
    public int X;
    public int Y;
  }

  [StructLayout(LayoutKind.Sequential)]
  public struct RECT {
    public int Left;
    public int Top;
    public int Right;
    public int Bottom;
  }

  [StructLayout(LayoutKind.Sequential)]
  public struct MOUSEINPUT {
    public int dx;
    public int dy;
    public uint mouseData;
    public uint dwFlags;
    public uint time;
    public IntPtr dwExtraInfo;
  }

  [StructLayout(LayoutKind.Sequential)]
  public struct KEYBDINPUT {
    public ushort wVk;
    public ushort wScan;
    public uint dwFlags;
    public uint time;
    public IntPtr dwExtraInfo;
  }

  [StructLayout(LayoutKind.Explicit)]
  public struct INPUTUNION {
    [FieldOffset(0)] public MOUSEINPUT mi;
    [FieldOffset(0)] public KEYBDINPUT ki;
  }

  [StructLayout(LayoutKind.Sequential)]
  public struct INPUT {
    public uint type;
    public INPUTUNION U;
  }

  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

  public static class Native {
    public const uint INPUT_MOUSE = 0;
    public const uint INPUT_KEYBOARD = 1;
    public const uint KEYEVENTF_KEYUP = 0x0002;
    public const uint KEYEVENTF_UNICODE = 0x0004;
    public const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
    public const uint MOUSEEVENTF_LEFTUP = 0x0004;
    public const uint MOUSEEVENTF_RIGHTDOWN = 0x0008;
    public const uint MOUSEEVENTF_RIGHTUP = 0x0010;
    public const uint MOUSEEVENTF_MIDDLEDOWN = 0x0020;
    public const uint MOUSEEVENTF_MIDDLEUP = 0x0040;
    public const uint MOUSEEVENTF_WHEEL = 0x0800;
    public const uint MOUSEEVENTF_HWHEEL = 0x01000;
    public const int SW_RESTORE = 9;

    [DllImport("user32.dll")]
    public static extern bool SetProcessDPIAware();

    [DllImport("user32.dll")]
    public static extern bool SetCursorPos(int X, int Y);

    [DllImport("user32.dll")]
    public static extern bool GetCursorPos(out POINT lpPoint);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);

    [DllImport("user32.dll")]
    public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

    [DllImport("user32.dll")]
    public static extern bool IsWindowVisible(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool IsIconic(IntPtr hWnd);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

    [DllImport("user32.dll")]
    public static extern int GetWindowTextLength(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

    [DllImport("user32.dll")]
    public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

    [DllImport("user32.dll")]
    public static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll")]
    public static extern bool SetForegroundWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

    public static void SendMouseFlags(uint flags, int mouseData = 0) {
      var input = new INPUT[1];
      input[0].type = INPUT_MOUSE;
      input[0].U.mi.dwFlags = flags;
      input[0].U.mi.mouseData = unchecked((uint)mouseData);
      SendInput(1, input, Marshal.SizeOf(typeof(INPUT)));
    }

    public static void SendUnicodeText(string text) {
      if (string.IsNullOrEmpty(text)) return;
      var inputs = new List<INPUT>(text.Length * 2);
      for (int i = 0; i < text.Length; i++) {
        char ch = text[i];
        if (ch == '\\r') {
          if (i + 1 < text.Length && text[i + 1] == '\\n') {
            i++;
          }
          inputs.Add(new INPUT {
            type = INPUT_KEYBOARD,
            U = new INPUTUNION { ki = new KEYBDINPUT { wVk = 0x0D, dwFlags = 0 } }
          });
          inputs.Add(new INPUT {
            type = INPUT_KEYBOARD,
            U = new INPUTUNION { ki = new KEYBDINPUT { wVk = 0x0D, dwFlags = KEYEVENTF_KEYUP } }
          });
          continue;
        }
        if (ch == '\\n') {
          inputs.Add(new INPUT {
            type = INPUT_KEYBOARD,
            U = new INPUTUNION { ki = new KEYBDINPUT { wVk = 0x0D, dwFlags = 0 } }
          });
          inputs.Add(new INPUT {
            type = INPUT_KEYBOARD,
            U = new INPUTUNION { ki = new KEYBDINPUT { wVk = 0x0D, dwFlags = KEYEVENTF_KEYUP } }
          });
          continue;
        }
        if (ch == '\\t') {
          inputs.Add(new INPUT {
            type = INPUT_KEYBOARD,
            U = new INPUTUNION { ki = new KEYBDINPUT { wVk = 0x09, dwFlags = 0 } }
          });
          inputs.Add(new INPUT {
            type = INPUT_KEYBOARD,
            U = new INPUTUNION { ki = new KEYBDINPUT { wVk = 0x09, dwFlags = KEYEVENTF_KEYUP } }
          });
          continue;
        }
        inputs.Add(new INPUT {
          type = INPUT_KEYBOARD,
          U = new INPUTUNION {
            ki = new KEYBDINPUT { wVk = 0, wScan = ch, dwFlags = KEYEVENTF_UNICODE }
          }
        });
        inputs.Add(new INPUT {
          type = INPUT_KEYBOARD,
          U = new INPUTUNION {
            ki = new KEYBDINPUT { wVk = 0, wScan = ch, dwFlags = KEYEVENTF_UNICODE | KEYEVENTF_KEYUP }
          }
        });
      }
      var arr = inputs.ToArray();
      SendInput((uint)arr.Length, arr, Marshal.SizeOf(typeof(INPUT)));
    }

    public static void SendKeyCombo(ushort[] vks) {
      var inputs = new List<INPUT>(vks.Length * 2);
      for (int i = 0; i < vks.Length; i++) {
        inputs.Add(new INPUT {
          type = INPUT_KEYBOARD,
          U = new INPUTUNION { ki = new KEYBDINPUT { wVk = vks[i], dwFlags = 0 } }
        });
      }
      for (int i = vks.Length - 1; i >= 0; i--) {
        inputs.Add(new INPUT {
          type = INPUT_KEYBOARD,
          U = new INPUTUNION { ki = new KEYBDINPUT { wVk = vks[i], dwFlags = KEYEVENTF_KEYUP } }
        });
      }
      var arr = inputs.ToArray();
      SendInput((uint)arr.Length, arr, Marshal.SizeOf(typeof(INPUT)));
    }
  }
}
"@
Add-Type -TypeDefinition $win32Code -Language CSharp
[void][AionUiDesktop.Native]::SetProcessDPIAware()
`;

const PAYLOAD_LOADER = `
$payloadJson = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($env:AIONUI_DC_PAYLOAD))
$payload = $payloadJson | ConvertFrom-Json
`;

export function buildClickScript(): string {
  return `
${WIN32_CSHARP_PREAMBLE}
${PAYLOAD_LOADER}
[void][AionUiDesktop.Native]::SetCursorPos([int]$payload.x, [int]$payload.y)
Start-Sleep -Milliseconds 25
$downFlag = [uint32]0x0002
$upFlag = [uint32]0x0004
if ($payload.button -eq 'right') {
  $downFlag = [uint32]0x0008
  $upFlag = [uint32]0x0010
} elseif ($payload.button -eq 'middle') {
  $downFlag = [uint32]0x0020
  $upFlag = [uint32]0x0040
}
$count = [int]$payload.clickCount
for ($i = 0; $i -lt $count; $i++) {
  [AionUiDesktop.Native]::SendMouseFlags($downFlag)
  [AionUiDesktop.Native]::SendMouseFlags($upFlag)
  if ($i -lt ($count - 1)) { Start-Sleep -Milliseconds 40 }
}
@{ clicked = $true; x = [int]$payload.x; y = [int]$payload.y; button = $payload.button; clickCount = $count } | ConvertTo-Json -Compress
`;
}

export function buildMoveScript(): string {
  return `
${WIN32_CSHARP_PREAMBLE}
${PAYLOAD_LOADER}
if ($payload.drag -eq $true) {
  [void][AionUiDesktop.Native]::SetCursorPos([int]$payload.x, [int]$payload.y)
  Start-Sleep -Milliseconds 30
  [AionUiDesktop.Native]::SendMouseFlags([uint32]0x0002)
  Start-Sleep -Milliseconds 40
  [void][AionUiDesktop.Native]::SetCursorPos([int]$payload.toX, [int]$payload.toY)
  Start-Sleep -Milliseconds 40
  [AionUiDesktop.Native]::SendMouseFlags([uint32]0x0004)
  @{ moved = $true; dragged = $true; from = @{ x = [int]$payload.x; y = [int]$payload.y }; to = @{ x = [int]$payload.toX; y = [int]$payload.toY } } | ConvertTo-Json -Compress
} else {
  [void][AionUiDesktop.Native]::SetCursorPos([int]$payload.x, [int]$payload.y)
  @{ moved = $true; dragged = $false; x = [int]$payload.x; y = [int]$payload.y } | ConvertTo-Json -Compress
}
`;
}

export function buildDragScript(): string {
  return `
${WIN32_CSHARP_PREAMBLE}
${PAYLOAD_LOADER}
$fromX = [int]$payload.fromX
$fromY = [int]$payload.fromY
$toX = [int]$payload.toX
$toY = [int]$payload.toY
$steps = [Math]::Max(2, [int]$payload.steps)
$durationMs = [Math]::Max(0, [int]$payload.durationMs)
$downFlag = [uint32]0x0002
$upFlag = [uint32]0x0004
if ($payload.button -eq 'right') {
  $downFlag = [uint32]0x0008
  $upFlag = [uint32]0x0010
} elseif ($payload.button -eq 'middle') {
  $downFlag = [uint32]0x0020
  $upFlag = [uint32]0x0040
}
$stepDelay = if ($durationMs -gt 0) { [int][Math]::Floor($durationMs / $steps) } else { 0 }
[void][AionUiDesktop.Native]::SetCursorPos($fromX, $fromY)
Start-Sleep -Milliseconds 25
[AionUiDesktop.Native]::SendMouseFlags($downFlag)
Start-Sleep -Milliseconds 25
for ($i = 1; $i -le $steps; $i++) {
  $t = $i / [double]$steps
  $cx = [int][Math]::Round($fromX + ($toX - $fromX) * $t)
  $cy = [int][Math]::Round($fromY + ($toY - $fromY) * $t)
  [void][AionUiDesktop.Native]::SetCursorPos($cx, $cy)
  if ($stepDelay -gt 0) { Start-Sleep -Milliseconds $stepDelay }
}
Start-Sleep -Milliseconds 25
[AionUiDesktop.Native]::SendMouseFlags($upFlag)
@{ dragged = $true; from = @{ x = $fromX; y = $fromY }; to = @{ x = $toX; y = $toY }; button = $payload.button; steps = $steps } | ConvertTo-Json -Compress
`;
}

export function buildScrollScript(): string {
  return `
${WIN32_CSHARP_PREAMBLE}
${PAYLOAD_LOADER}
if ($null -ne $payload.x -and $null -ne $payload.y) {
  [void][AionUiDesktop.Native]::SetCursorPos([int]$payload.x, [int]$payload.y)
  Start-Sleep -Milliseconds 20
}
if ([int]$payload.deltaY -ne 0) {
  [AionUiDesktop.Native]::SendMouseFlags([uint32]0x0800, [int]$payload.deltaY)
}
if ([int]$payload.deltaX -ne 0) {
  [AionUiDesktop.Native]::SendMouseFlags([uint32]0x01000, [int]$payload.deltaX)
}
@{ scrolled = $true; deltaX = [int]$payload.deltaX; deltaY = [int]$payload.deltaY } | ConvertTo-Json -Compress
`;
}

export function buildTypeScript(): string {
  return `
${WIN32_CSHARP_PREAMBLE}
${PAYLOAD_LOADER}
[AionUiDesktop.Native]::SendUnicodeText([string]$payload.text)
@{ typed = $true; length = ([string]$payload.text).Length } | ConvertTo-Json -Compress
`;
}

export function buildHotkeyScript(): string {
  return `
${WIN32_CSHARP_PREAMBLE}
${PAYLOAD_LOADER}
$vkArray = [ushort[]]@($payload.vkCodes | ForEach-Object { [ushort]$_ })
[AionUiDesktop.Native]::SendKeyCombo($vkArray)
@{ pressed = $true; keys = $payload.keys } | ConvertTo-Json -Compress
`;
}

export function buildCursorScript(): string {
  return `
${WIN32_CSHARP_PREAMBLE}
$pt = New-Object AionUiDesktop.POINT
[void][AionUiDesktop.Native]::GetCursorPos([ref]$pt)
@{ x = $pt.X; y = $pt.Y } | ConvertTo-Json -Compress
`;
}

export function buildListWindowsScript(): string {
  return `
${WIN32_CSHARP_PREAMBLE}
$fg = [AionUiDesktop.Native]::GetForegroundWindow()
$results = New-Object System.Collections.ArrayList
$procCache = @{}
$cb = [AionUiDesktop.EnumWindowsProc]{
  param($hWnd, $lParam)
  if (-not [AionUiDesktop.Native]::IsWindowVisible($hWnd)) { return $true }
  $len = [AionUiDesktop.Native]::GetWindowTextLength($hWnd)
  if ($len -le 0) { return $true }
  $sb = New-Object System.Text.StringBuilder ($len + 1)
  [void][AionUiDesktop.Native]::GetWindowText($hWnd, $sb, $sb.Capacity)
  $title = $sb.ToString()
  if ([string]::IsNullOrWhiteSpace($title)) { return $true }
  $rect = New-Object AionUiDesktop.RECT
  [void][AionUiDesktop.Native]::GetWindowRect($hWnd, [ref]$rect)
  $w = $rect.Right - $rect.Left
  $h = $rect.Bottom - $rect.Top
  if ($w -le 0 -or $h -le 0) { return $true }
  [uint32]$procId = 0
  [void][AionUiDesktop.Native]::GetWindowThreadProcessId($hWnd, [ref]$procId)
  $procName = ''
  if ($procId -gt 0) {
    if (-not $procCache.ContainsKey($procId)) {
      try { $procCache[$procId] = (Get-Process -Id $procId -ErrorAction Stop).ProcessName } catch { $procCache[$procId] = '' }
    }
    $procName = $procCache[$procId]
  }
  [void]$results.Add([pscustomobject]@{
    hwnd = ('0x{0:X}' -f $hWnd.ToInt64())
    title = $title
    processName = $procName
    pid = [int]$procId
    bounds = [pscustomobject]@{ x = $rect.Left; y = $rect.Top; width = $w; height = $h }
    isMinimized = [bool][AionUiDesktop.Native]::IsIconic($hWnd)
    isForeground = ($hWnd -eq $fg)
  })
  return $true
}
[void][AionUiDesktop.Native]::EnumWindows($cb, [IntPtr]::Zero)
ConvertTo-Json -InputObject @($results) -Depth 4 -Compress
`;
}

export function buildFocusWindowScript(): string {
  return `
${WIN32_CSHARP_PREAMBLE}
${PAYLOAD_LOADER}
$targetHwnd = [IntPtr]::Zero
$matchedTitle = ''
$matchedPid = 0
$cb = [AionUiDesktop.EnumWindowsProc]{
  param($hWnd, $lParam)
  if (-not [AionUiDesktop.Native]::IsWindowVisible($hWnd)) { return $true }
  $hwndHex = ('0x{0:X}' -f $hWnd.ToInt64())
  $len = [AionUiDesktop.Native]::GetWindowTextLength($hWnd)
  $title = ''
  if ($len -gt 0) {
    $sb = New-Object System.Text.StringBuilder ($len + 1)
    [void][AionUiDesktop.Native]::GetWindowText($hWnd, $sb, $sb.Capacity)
    $title = $sb.ToString()
  }
  [uint32]$procId = 0
  [void][AionUiDesktop.Native]::GetWindowThreadProcessId($hWnd, [ref]$procId)
  $match = $false
  if ($payload.hwnd -and $hwndHex.ToLower() -eq ([string]$payload.hwnd).ToLower()) { $match = $true }
  elseif ($payload.pid -and [int]$procId -eq [int]$payload.pid -and -not [string]::IsNullOrWhiteSpace($title)) { $match = $true }
  elseif ($payload.title -and $title -and $title.ToLower().Contains(([string]$payload.title).ToLower())) { $match = $true }
  if ($match) {
    $script:targetHwnd = $hWnd
    $script:matchedTitle = $title
    $script:matchedPid = [int]$procId
    return $false
  }
  return $true
}
[void][AionUiDesktop.Native]::EnumWindows($cb, [IntPtr]::Zero)
if ($targetHwnd -eq [IntPtr]::Zero) {
  throw 'Matching window not found.'
}
if ([AionUiDesktop.Native]::IsIconic($targetHwnd)) {
  [void][AionUiDesktop.Native]::ShowWindow($targetHwnd, [AionUiDesktop.Native]::SW_RESTORE)
}
$focused = [AionUiDesktop.Native]::SetForegroundWindow($targetHwnd)
@{ focused = $focused; hwnd = ('0x{0:X}' -f $targetHwnd.ToInt64()); title = $matchedTitle; pid = $matchedPid } | ConvertTo-Json -Compress
`;
}

export function buildUiTreeScript(): string {
  return `
${WIN32_CSHARP_PREAMBLE}
${PAYLOAD_LOADER}
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

$targetHwnd = [IntPtr]::Zero
if ($payload.hwnd) {
  $cleanHex = ([string]$payload.hwnd).Replace('0x', '')
  $targetHwnd = [IntPtr]::new([Convert]::ToInt64($cleanHex, 16))
} elseif ($payload.title) {
  $cb = [AionUiDesktop.EnumWindowsProc]{
    param($hWnd, $lParam)
    if (-not [AionUiDesktop.Native]::IsWindowVisible($hWnd)) { return $true }
    $len = [AionUiDesktop.Native]::GetWindowTextLength($hWnd)
    if ($len -le 0) { return $true }
    $sb = New-Object System.Text.StringBuilder ($len + 1)
    [void][AionUiDesktop.Native]::GetWindowText($hWnd, $sb, $sb.Capacity)
    $t = $sb.ToString()
    if ($t.ToLower().Contains(([string]$payload.title).ToLower())) {
      $script:targetHwnd = $hWnd
      return $false
    }
    return $true
  }
  [void][AionUiDesktop.Native]::EnumWindows($cb, [IntPtr]::Zero)
} else {
  $targetHwnd = [AionUiDesktop.Native]::GetForegroundWindow()
}

if ($targetHwnd -eq [IntPtr]::Zero) {
  throw 'Target window for UI tree inspection was not found.'
}

$root = [System.Windows.Automation.AutomationElement]::FromHandle($targetHwnd)
$maxDepth = [int]$payload.maxDepth
$maxNodes = [int]$payload.maxNodes
$script:nodeCount = 0

function Walk-UiaNode {
  param($el, [int]$depth)
  if ($null -eq $el -or $depth -gt $maxDepth -or $script:nodeCount -ge $maxNodes) { return $null }
  $script:nodeCount++
  $cur = $el.Current
  $rect = $cur.BoundingRectangle
  $bx = if ([double]::IsInfinity($rect.X) -or [double]::IsNaN($rect.X)) { 0 } else { [int][Math]::Round($rect.X) }
  $by = if ([double]::IsInfinity($rect.Y) -or [double]::IsNaN($rect.Y)) { 0 } else { [int][Math]::Round($rect.Y) }
  $bw = if ([double]::IsInfinity($rect.Width) -or [double]::IsNaN($rect.Width)) { 0 } else { [int][Math]::Round($rect.Width) }
  $bh = if ([double]::IsInfinity($rect.Height) -or [double]::IsNaN($rect.Height)) { 0 } else { [int][Math]::Round($rect.Height) }

  $val = $null
  try {
    $vp = $null
    if ($el.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$vp)) {
      if ($cur.IsPassword) { $val = '[REDACTED]' } else { $val = [string]$vp.Current.Value }
    }
  } catch {}

  $childrenList = New-Object System.Collections.ArrayList
  if ($depth -lt $maxDepth -and $script:nodeCount -lt $maxNodes) {
    $walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
    $child = $walker.GetFirstChild($el)
    while ($null -ne $child -and $script:nodeCount -lt $maxNodes) {
      $cNode = Walk-UiaNode -el $child -depth ($depth + 1)
      if ($null -ne $cNode) { [void]$childrenList.Add($cNode) }
      $child = $walker.GetNextSibling($child)
    }
  }

  $obj = [ordered]@{
    name = [string]$cur.Name
    controlType = [string]($cur.ControlType.ProgrammaticName -replace '^ControlType\\.', '')
    isEnabled = [bool]$cur.IsEnabled
    bounds = @{ x = $bx; y = $by; width = $bw; height = $bh }
    center = @{ x = [int]($bx + [Math]::Floor($bw / 2)); y = [int]($by + [Math]::Floor($bh / 2)) }
  }
  if ($cur.AutomationId) { $obj.automationId = [string]$cur.AutomationId }
  if ($cur.ClassName) { $obj.className = [string]$cur.ClassName }
  if ($null -ne $val -and $val -ne '') { $obj.value = $val }
  if ($childrenList.Count -gt 0) { $obj.children = @($childrenList) }
  return $obj
}

$tree = Walk-UiaNode -el $root -depth 0
ConvertTo-Json -InputObject $tree -Depth 15 -Compress
`;
}

export function buildPersistentDaemonScript(): string {
  return `
${WIN32_CSHARP_PREAMBLE}
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

function Write-DcResponse {
  param([string]$Id, [bool]$Ok, $Data, [string]$ErrorMessage)
  $resp = [ordered]@{ id = $Id; ok = $Ok }
  if ($Ok) { $resp.data = $Data } else { $resp.error = $ErrorMessage }
  $json = ConvertTo-Json -InputObject $resp -Depth 16 -Compress
  [Console]::Out.WriteLine("${DAEMON_RESPONSE_PREFIX}" + $json)
  [Console]::Out.Flush()
}

function Walk-UiaNode {
  param($el, [int]$depth, [int]$maxDepth, [int]$maxNodes, [ref]$counter)
  if ($null -eq $el -or $depth -gt $maxDepth -or $counter.Value -ge $maxNodes) { return $null }
  $counter.Value++
  $cur = $el.Current
  $rect = $cur.BoundingRectangle
  $bx = if ([double]::IsInfinity($rect.X) -or [double]::IsNaN($rect.X)) { 0 } else { [int][Math]::Round($rect.X) }
  $by = if ([double]::IsInfinity($rect.Y) -or [double]::IsNaN($rect.Y)) { 0 } else { [int][Math]::Round($rect.Y) }
  $bw = if ([double]::IsInfinity($rect.Width) -or [double]::IsNaN($rect.Width)) { 0 } else { [int][Math]::Round($rect.Width) }
  $bh = if ([double]::IsInfinity($rect.Height) -or [double]::IsNaN($rect.Height)) { 0 } else { [int][Math]::Round($rect.Height) }

  $val = $null
  try {
    $vp = $null
    if ($el.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$vp)) {
      if ($cur.IsPassword) { $val = '[REDACTED]' } else { $val = [string]$vp.Current.Value }
    }
  } catch {}

  $childrenList = New-Object System.Collections.ArrayList
  if ($depth -lt $maxDepth -and $counter.Value -lt $maxNodes) {
    $walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
    $child = $walker.GetFirstChild($el)
    while ($null -ne $child -and $counter.Value -lt $maxNodes) {
      $cNode = Walk-UiaNode -el $child -depth ($depth + 1) -maxDepth $maxDepth -maxNodes $maxNodes -counter $counter
      if ($null -ne $cNode) { [void]$childrenList.Add($cNode) }
      $child = $walker.GetNextSibling($child)
    }
  }

  $obj = [ordered]@{
    name = [string]$cur.Name
    controlType = [string]($cur.ControlType.ProgrammaticName -replace '^ControlType\\.', '')
    isEnabled = [bool]$cur.IsEnabled
    bounds = @{ x = $bx; y = $by; width = $bw; height = $bh }
    center = @{ x = [int]($bx + [Math]::Floor($bw / 2)); y = [int]($by + [Math]::Floor($bh / 2)) }
  }
  if ($cur.AutomationId) { $obj.automationId = [string]$cur.AutomationId }
  if ($cur.ClassName) { $obj.className = [string]$cur.ClassName }
  if ($null -ne $val -and $val -ne '') { $obj.value = $val }
  if ($childrenList.Count -gt 0) { $obj.children = @($childrenList) }
  return $obj
}

function Invoke-DcAction {
  param([string]$Action, $Payload)
  switch ($Action) {
    'ping' {
      return @{ pong = $true }
    }
    'click' {
      [void][AionUiDesktop.Native]::SetCursorPos([int]$Payload.x, [int]$Payload.y)
      Start-Sleep -Milliseconds 15
      $downFlag = [uint32]0x0002
      $upFlag = [uint32]0x0004
      if ($Payload.button -eq 'right') { $downFlag = [uint32]0x0008; $upFlag = [uint32]0x0010 }
      elseif ($Payload.button -eq 'middle') { $downFlag = [uint32]0x0020; $upFlag = [uint32]0x0040 }
      $count = [int]$Payload.clickCount
      for ($i = 0; $i -lt $count; $i++) {
        [AionUiDesktop.Native]::SendMouseFlags($downFlag)
        [AionUiDesktop.Native]::SendMouseFlags($upFlag)
        if ($i -lt ($count - 1)) { Start-Sleep -Milliseconds 35 }
      }
      return @{ clicked = $true; x = [int]$Payload.x; y = [int]$Payload.y; button = $Payload.button; clickCount = $count }
    }
    'move' {
      if ($Payload.drag -eq $true) {
        [void][AionUiDesktop.Native]::SetCursorPos([int]$Payload.x, [int]$Payload.y)
        Start-Sleep -Milliseconds 20
        [AionUiDesktop.Native]::SendMouseFlags([uint32]0x0002)
        Start-Sleep -Milliseconds 30
        [void][AionUiDesktop.Native]::SetCursorPos([int]$Payload.toX, [int]$Payload.toY)
        Start-Sleep -Milliseconds 30
        [AionUiDesktop.Native]::SendMouseFlags([uint32]0x0004)
        return @{ moved = $true; dragged = $true; from = @{ x = [int]$Payload.x; y = [int]$Payload.y }; to = @{ x = [int]$Payload.toX; y = [int]$Payload.toY } }
      }
      [void][AionUiDesktop.Native]::SetCursorPos([int]$Payload.x, [int]$Payload.y)
      return @{ moved = $true; dragged = $false; x = [int]$Payload.x; y = [int]$Payload.y }
    }
    'drag' {
      $fromX = [int]$Payload.fromX
      $fromY = [int]$Payload.fromY
      $toX = [int]$Payload.toX
      $toY = [int]$Payload.toY
      $steps = [Math]::Max(2, [int]$Payload.steps)
      $durationMs = [Math]::Max(0, [int]$Payload.durationMs)
      $downFlag = [uint32]0x0002
      $upFlag = [uint32]0x0004
      if ($Payload.button -eq 'right') { $downFlag = [uint32]0x0008; $upFlag = [uint32]0x0010 }
      elseif ($Payload.button -eq 'middle') { $downFlag = [uint32]0x0020; $upFlag = [uint32]0x0040 }
      $stepDelay = if ($durationMs -gt 0) { [int][Math]::Floor($durationMs / $steps) } else { 0 }
      [void][AionUiDesktop.Native]::SetCursorPos($fromX, $fromY)
      Start-Sleep -Milliseconds 20
      [AionUiDesktop.Native]::SendMouseFlags($downFlag)
      Start-Sleep -Milliseconds 20
      for ($i = 1; $i -le $steps; $i++) {
        $t = $i / [double]$steps
        $cx = [int][Math]::Round($fromX + ($toX - $fromX) * $t)
        $cy = [int][Math]::Round($fromY + ($toY - $fromY) * $t)
        [void][AionUiDesktop.Native]::SetCursorPos($cx, $cy)
        if ($stepDelay -gt 0) { Start-Sleep -Milliseconds $stepDelay }
      }
      Start-Sleep -Milliseconds 20
      [AionUiDesktop.Native]::SendMouseFlags($upFlag)
      return @{ dragged = $true; from = @{ x = $fromX; y = $fromY }; to = @{ x = $toX; y = $toY }; button = $Payload.button; steps = $steps }
    }
    'scroll' {
      if ($null -ne $Payload.x -and $null -ne $Payload.y) {
        [void][AionUiDesktop.Native]::SetCursorPos([int]$Payload.x, [int]$Payload.y)
        Start-Sleep -Milliseconds 15
      }
      if ([int]$Payload.deltaY -ne 0) {
        [AionUiDesktop.Native]::SendMouseFlags([uint32]0x0800, [int]$Payload.deltaY)
      }
      if ([int]$Payload.deltaX -ne 0) {
        [AionUiDesktop.Native]::SendMouseFlags([uint32]0x01000, [int]$Payload.deltaX)
      }
      return @{ scrolled = $true; deltaX = [int]$Payload.deltaX; deltaY = [int]$Payload.deltaY }
    }
    'typeText' {
      [AionUiDesktop.Native]::SendUnicodeText([string]$Payload.text)
      return @{ typed = $true; length = ([string]$Payload.text).Length }
    }
    'hotkey' {
      $vkArray = [ushort[]]@($Payload.vkCodes | ForEach-Object { [ushort]$_ })
      [AionUiDesktop.Native]::SendKeyCombo($vkArray)
      return @{ pressed = $true; keys = $Payload.keys }
    }
    'getCursor' {
      $pt = New-Object AionUiDesktop.POINT
      [void][AionUiDesktop.Native]::GetCursorPos([ref]$pt)
      return @{ x = $pt.X; y = $pt.Y }
    }
    'listWindows' {
      $fg = [AionUiDesktop.Native]::GetForegroundWindow()
      $results = New-Object System.Collections.ArrayList
      $procCache = @{}
      $cb = [AionUiDesktop.EnumWindowsProc]{
        param($hWnd, $lParam)
        if (-not [AionUiDesktop.Native]::IsWindowVisible($hWnd)) { return $true }
        $len = [AionUiDesktop.Native]::GetWindowTextLength($hWnd)
        if ($len -le 0) { return $true }
        $sb = New-Object System.Text.StringBuilder ($len + 1)
        [void][AionUiDesktop.Native]::GetWindowText($hWnd, $sb, $sb.Capacity)
        $title = $sb.ToString()
        if ([string]::IsNullOrWhiteSpace($title)) { return $true }
        $rect = New-Object AionUiDesktop.RECT
        [void][AionUiDesktop.Native]::GetWindowRect($hWnd, [ref]$rect)
        $w = $rect.Right - $rect.Left
        $h = $rect.Bottom - $rect.Top
        if ($w -le 0 -or $h -le 0) { return $true }
        [uint32]$procId = 0
        [void][AionUiDesktop.Native]::GetWindowThreadProcessId($hWnd, [ref]$procId)
        $procName = ''
        if ($procId -gt 0) {
          if (-not $procCache.ContainsKey($procId)) {
            try { $procCache[$procId] = (Get-Process -Id $procId -ErrorAction Stop).ProcessName } catch { $procCache[$procId] = '' }
          }
          $procName = $procCache[$procId]
        }
        [void]$results.Add([pscustomobject]@{
          hwnd = ('0x{0:X}' -f $hWnd.ToInt64())
          title = $title
          processName = $procName
          pid = [int]$procId
          bounds = [pscustomobject]@{ x = $rect.Left; y = $rect.Top; width = $w; height = $h }
          isMinimized = [bool][AionUiDesktop.Native]::IsIconic($hWnd)
          isForeground = ($hWnd -eq $fg)
        })
        return $true
      }
      [void][AionUiDesktop.Native]::EnumWindows($cb, [IntPtr]::Zero)
      return @($results)
    }
    'focusWindow' {
      $script:dcTargetHwnd = [IntPtr]::Zero
      $script:dcMatchedTitle = ''
      $script:dcMatchedPid = 0
      $cb = [AionUiDesktop.EnumWindowsProc]{
        param($hWnd, $lParam)
        if (-not [AionUiDesktop.Native]::IsWindowVisible($hWnd)) { return $true }
        $hwndHex = ('0x{0:X}' -f $hWnd.ToInt64())
        $len = [AionUiDesktop.Native]::GetWindowTextLength($hWnd)
        $title = ''
        if ($len -gt 0) {
          $sb = New-Object System.Text.StringBuilder ($len + 1)
          [void][AionUiDesktop.Native]::GetWindowText($hWnd, $sb, $sb.Capacity)
          $title = $sb.ToString()
        }
        [uint32]$procId = 0
        [void][AionUiDesktop.Native]::GetWindowThreadProcessId($hWnd, [ref]$procId)
        $match = $false
        if ($Payload.hwnd -and $hwndHex.ToLower() -eq ([string]$Payload.hwnd).ToLower()) { $match = $true }
        elseif ($Payload.pid -and [int]$procId -eq [int]$Payload.pid -and -not [string]::IsNullOrWhiteSpace($title)) { $match = $true }
        elseif ($Payload.title -and $title -and $title.ToLower().Contains(([string]$Payload.title).ToLower())) { $match = $true }
        if ($match) {
          $script:dcTargetHwnd = $hWnd
          $script:dcMatchedTitle = $title
          $script:dcMatchedPid = [int]$procId
          return $false
        }
        return $true
      }
      [void][AionUiDesktop.Native]::EnumWindows($cb, [IntPtr]::Zero)
      if ($script:dcTargetHwnd -eq [IntPtr]::Zero) { throw 'Matching window not found.' }
      if ([AionUiDesktop.Native]::IsIconic($script:dcTargetHwnd)) {
        [void][AionUiDesktop.Native]::ShowWindow($script:dcTargetHwnd, [AionUiDesktop.Native]::SW_RESTORE)
      }
      $focused = [AionUiDesktop.Native]::SetForegroundWindow($script:dcTargetHwnd)
      return @{ focused = $focused; hwnd = ('0x{0:X}' -f $script:dcTargetHwnd.ToInt64()); title = $script:dcMatchedTitle; pid = $script:dcMatchedPid }
    }
    'getUiTree' {
      $script:dcUiaHwnd = [IntPtr]::Zero
      if ($Payload.hwnd) {
        $cleanHex = ([string]$Payload.hwnd).Replace('0x', '')
        $script:dcUiaHwnd = [IntPtr]::new([Convert]::ToInt64($cleanHex, 16))
      } elseif ($Payload.title) {
        $cb = [AionUiDesktop.EnumWindowsProc]{
          param($hWnd, $lParam)
          if (-not [AionUiDesktop.Native]::IsWindowVisible($hWnd)) { return $true }
          $len = [AionUiDesktop.Native]::GetWindowTextLength($hWnd)
          if ($len -le 0) { return $true }
          $sb = New-Object System.Text.StringBuilder ($len + 1)
          [void][AionUiDesktop.Native]::GetWindowText($hWnd, $sb, $sb.Capacity)
          if ($sb.ToString().ToLower().Contains(([string]$Payload.title).ToLower())) {
            $script:dcUiaHwnd = $hWnd
            return $false
          }
          return $true
        }
        [void][AionUiDesktop.Native]::EnumWindows($cb, [IntPtr]::Zero)
      } else {
        $script:dcUiaHwnd = [AionUiDesktop.Native]::GetForegroundWindow()
      }
      if ($script:dcUiaHwnd -eq [IntPtr]::Zero) { throw 'Target window for UI tree inspection was not found.' }
      $root = [System.Windows.Automation.AutomationElement]::FromHandle($script:dcUiaHwnd)
      $counter = [ref]0
      return Walk-UiaNode -el $root -depth 0 -maxDepth ([int]$Payload.maxDepth) -maxNodes ([int]$Payload.maxNodes) -counter $counter
    }
    default {
      throw "Unknown desktop control daemon action: $Action"
    }
  }
}

Write-DcResponse -Id 'ready' -Ok $true -Data @{ ready = $true } -ErrorMessage ''

while ($null -ne ($line = [Console]::In.ReadLine())) {
  if ([string]::IsNullOrWhiteSpace($line)) { continue }
  $reqId = 'unknown'
  try {
    $raw = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($line.Trim()))
    $req = $raw | ConvertFrom-Json
    $reqId = [string]$req.id
    if ($req.action -eq 'exit') {
      Write-DcResponse -Id $reqId -Ok $true -Data @{ exited = $true } -ErrorMessage ''
      break
    }
    $data = Invoke-DcAction -Action ([string]$req.action) -Payload $req.payload
    Write-DcResponse -Id $reqId -Ok $true -Data $data -ErrorMessage ''
  } catch {
    Write-DcResponse -Id $reqId -Ok $false -Data $null -ErrorMessage $_.Exception.Message
  }
}
`;
}

type DaemonPendingRequest = {
  id: string;
  resolve: (data: unknown) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

/**
 * Long-lived PowerShell STA helper daemon that compiles Win32 P/Invoke and loads
 * UIAutomation assemblies once, eliminating per-action startup latency.
 */
export class PersistentPowerShellClient {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private rl: readline.Interface | null = null;
  private readyPromise: Promise<void> | null = null;
  private seq = 0;
  private pending = new Map<string, DaemonPendingRequest>();
  private disposed = false;

  private ensureStarted(): Promise<void> {
    if (this.disposed) {
      return Promise.reject(new Error('Desktop control PowerShell daemon has been disposed.'));
    }
    if (this.proc && this.readyPromise) {
      return this.readyPromise;
    }

    const encodedScript = Buffer.from(buildPersistentDaemonScript(), 'utf16le').toString('base64');
    const proc = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-STA', '-EncodedCommand', encodedScript],
      { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true }
    );
    this.proc = proc;

    const rl = readline.createInterface({ input: proc.stdout });
    this.rl = rl;

    let resolveReady: (() => void) | null = null;
    let rejectReady: ((err: Error) => void) | null = null;
    let readySettled = false;

    const readyTimer = setTimeout(() => {
      if (!readySettled) {
        readySettled = true;
        const err = new Error('Timed out starting persistent PowerShell desktop control daemon.');
        rejectReady?.(err);
        this.restartProcess(err);
      }
    }, POWERSHELL_TIMEOUT_MS);

    this.readyPromise = new Promise<void>((resolve, reject) => {
      resolveReady = resolve;
      rejectReady = reject;
    });

    rl.on('line', (line) => {
      if (!line.startsWith(DAEMON_RESPONSE_PREFIX)) {
        return;
      }
      const jsonStr = line.slice(DAEMON_RESPONSE_PREFIX.length);
      let msg: { id?: string; ok?: boolean; data?: unknown; error?: string };
      try {
        msg = JSON.parse(jsonStr) as { id?: string; ok?: boolean; data?: unknown; error?: string };
      } catch {
        return;
      }

      if (msg.id === 'ready') {
        if (!readySettled) {
          readySettled = true;
          clearTimeout(readyTimer);
          resolveReady?.();
        }
        return;
      }

      const pending = msg.id ? this.pending.get(msg.id) : undefined;
      if (!pending || !msg.id) {
        return;
      }
      this.pending.delete(msg.id);
      clearTimeout(pending.timer);
      if (msg.ok) {
        pending.resolve(msg.data);
      } else {
        pending.reject(new Error(msg.error || 'Desktop control daemon action failed.'));
      }
    });

    const stderrChunks: string[] = [];
    proc.stderr.on('data', (chunk: Buffer) => {
      if (stderrChunks.length < 16) {
        stderrChunks.push(chunk.toString('utf8'));
      }
    });

    const handleTermination = (reason: string) => {
      clearTimeout(readyTimer);
      const stderrTail = stderrChunks.join('').trim();
      const err = new Error(stderrTail ? `${reason}: ${stderrTail}` : reason);
      if (!readySettled) {
        readySettled = true;
        rejectReady?.(err);
      }
      if (this.proc === proc) {
        this.proc = null;
        this.rl?.close();
        this.rl = null;
        this.readyPromise = null;
      }
      this.rejectAllPending(err);
    };

    proc.once('error', (err) => handleTermination(`PowerShell daemon error: ${err.message}`));
    proc.once('exit', (code, signal) =>
      handleTermination(`PowerShell daemon exited (code=${String(code)}, signal=${String(signal)})`)
    );

    return this.readyPromise;
  }

  private rejectAllPending(err: Error): void {
    for (const [id, pending] of this.pending.entries()) {
      clearTimeout(pending.timer);
      pending.reject(err);
      this.pending.delete(id);
    }
  }

  private restartProcess(err: Error): void {
    const oldProc = this.proc;
    this.proc = null;
    this.rl?.close();
    this.rl = null;
    this.readyPromise = null;
    this.rejectAllPending(err);
    if (oldProc && !oldProc.killed) {
      try {
        oldProc.kill();
      } catch {
        // Ignore kill failures during restart
      }
    }
  }

  public async send<T>(
    action: string,
    payload?: Record<string, unknown>,
    timeoutMs = POWERSHELL_TIMEOUT_MS
  ): Promise<T> {
    await this.ensureStarted();
    const proc = this.proc;
    if (!proc || proc.killed || !proc.stdin.writable) {
      throw new Error('PowerShell daemon stdin is unavailable.');
    }

    const id = `dc_${++this.seq}`;
    const line = Buffer.from(JSON.stringify({ id, action, payload: payload ?? {} }), 'utf8').toString('base64');

    return await new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        const err = new Error(`Desktop control action "${action}" timed out after ${timeoutMs}ms.`);
        this.restartProcess(err);
        reject(err);
      }, timeoutMs);

      this.pending.set(id, {
        id,
        resolve: (data) => resolve(data as T),
        reject,
        timer,
      });

      proc.stdin.write(`${line}\n`, 'utf8', (writeErr) => {
        if (writeErr) {
          this.pending.delete(id);
          clearTimeout(timer);
          reject(writeErr);
        }
      });
    });
  }

  public dispose(): void {
    this.disposed = true;
    this.restartProcess(new Error('Desktop control PowerShell daemon disposed.'));
  }
}

export function parseJsonStdout<T>(stdout: string): T {
  const trimmed = (stdout || '').trim();
  if (!trimmed) {
    throw new Error('PowerShell command returned empty output.');
  }
  return JSON.parse(trimmed) as T;
}

export type PowerShellRunner = (script: string, payload?: Record<string, unknown>) => Promise<string>;

export const defaultPowerShellRunner: PowerShellRunner = (script, payload) => {
  return new Promise<string>((resolve, reject) => {
    const encodedCommand = Buffer.from(script, 'utf16le').toString('base64');
    const env = { ...process.env };
    if (payload !== undefined) {
      env.AIONUI_DC_PAYLOAD = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64');
    }

    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-STA', '-EncodedCommand', encodedCommand],
      { env, timeout: POWERSHELL_TIMEOUT_MS, maxBuffer: 8 * 1024 * 1024, windowsHide: true },
      (error, stdout, stderr) => {
        if (error) {
          const msg = stderr?.trim() || error.message || 'PowerShell execution failed';
          reject(new Error(msg));
          return;
        }
        resolve(stdout);
      }
    );
  });
};

export type IDesktopOsDriver = {
  click(params: { x: number; y: number; button: DesktopMouseButton; clickCount: number }): Promise<unknown>;
  move(params: { x: number; y: number; drag?: boolean; toX?: number; toY?: number }): Promise<unknown>;
  moveSmooth?(params: MoveSmoothParams): Promise<{ moved: boolean; x: number; y: number; steps: number }>;
  drag(params: {
    fromX: number;
    fromY: number;
    toX: number;
    toY: number;
    button?: DesktopMouseButton;
    steps?: number;
    durationMs?: number;
  }): Promise<unknown>;
  scroll(params: { x?: number; y?: number; deltaX: number; deltaY: number }): Promise<unknown>;
  typeText(params: { text: string }): Promise<unknown>;
  hotkey(params: { keys: string[] }): Promise<unknown>;
  getCursor(): Promise<{ x: number; y: number }>;
  listWindows(): Promise<DesktopWindowInfo[]>;
  focusWindow(params: { hwnd?: string; title?: string; pid?: number }): Promise<unknown>;
  getUiTree(params: { hwnd?: string; title?: string; maxDepth: number; maxNodes: number }): Promise<DesktopUiElement>;
  launchApp?(params: { appName: string; args?: string[] }): Promise<LaunchAppResult>;
  openUrl?(params: { url: string }): Promise<OpenUrlResult>;
  dispose?(): void;
};

export class WindowsDesktopDriver implements IDesktopOsDriver {
  private readonly runPs: PowerShellRunner | null;
  private readonly daemon: PersistentPowerShellClient | null;
  private readonly launchDeps: WindowsLaunchDeps;

  constructor(runner?: PowerShellRunner, launchDeps?: WindowsLaunchDeps) {
    if (runner) {
      this.runPs = runner;
      this.daemon = null;
    } else {
      this.runPs = null;
      this.daemon = new PersistentPowerShellClient();
    }
    this.launchDeps = launchDeps ?? {};
  }

  public dispose(): void {
    this.daemon?.dispose();
  }

  public async moveSmooth(params: MoveSmoothParams): Promise<{ moved: boolean; x: number; y: number; steps: number }> {
    const target = validateCoordinates(params.x, params.y);
    const detectTakeover = params.detectUserTakeover ?? true;
    const thresholdPx = params.takeoverThresholdPx ?? SKY_DIVE_USER_TAKEOVER_THRESHOLD_PX;
    const sleep = this.launchDeps.sleep ?? abortableSleep;

    if (params.signal?.aborted) {
      const err = new Error('Cursor glide aborted.');
      err.name = 'AbortError';
      throw err;
    }

    const start = await this.getCursor();
    const dx = target.x - start.x;
    const dy = target.y - start.y;
    const distance = Math.hypot(dx, dy);

    if (distance <= 2) {
      await this.move({ x: target.x, y: target.y });
      return { moved: true, x: target.x, y: target.y, steps: 1 };
    }

    const durationMs =
      params.durationMs !== undefined
        ? Math.max(0, Math.min(1000, Math.round(params.durationMs)))
        : Math.round(150 + Math.min(1, distance / 1400) * 200);
    const steps = Math.max(4, Math.min(16, Math.round(durationMs / 22)));
    const stepDelayMs = durationMs > 0 ? Math.max(8, Math.floor(durationMs / steps)) : 0;

    let expectedX = start.x;
    let expectedY = start.y;

    for (let i = 1; i <= steps; i++) {
      if (params.signal?.aborted) {
        const err = new Error('Cursor glide aborted.');
        err.name = 'AbortError';
        throw err;
      }

      if (detectTakeover && i > 1) {
        const actual = await this.getCursor();
        const drift = Math.hypot(actual.x - expectedX, actual.y - expectedY);
        if (drift > thresholdPx) {
          throw new UserTakeoverError({ x: expectedX, y: expectedY }, actual, drift);
        }
      }

      // Cubic ease-out for natural deceleration into the target
      const t = i / steps;
      const eased = 1 - Math.pow(1 - t, 3);
      const nextX = Math.round(start.x + dx * eased);
      const nextY = Math.round(start.y + dy * eased);

      await this.move({ x: nextX, y: nextY });
      expectedX = nextX;
      expectedY = nextY;

      if (i < steps && stepDelayMs > 0) {
        await sleep(stepDelayMs, params.signal);
      }
    }

    return { moved: true, x: target.x, y: target.y, steps };
  }

  public async launchApp(params: { appName: string; args?: string[] }): Promise<LaunchAppResult> {
    const rawName = (params.appName || '').trim();
    if (!rawName) {
      throw new Error('Application name cannot be empty.');
    }
    if (rawName.includes('..') || /[;&|`$<>]/.test(rawName)) {
      throw new Error(`Unsafe application name rejected: "${rawName}"`);
    }

    const normalized = rawName.toLowerCase();
    if (BLOCKED_LAUNCH_APP_NAMES.has(normalized)) {
      throw new Error(`Launching "${rawName}" is blocked for safety. Arbitrary shell execution is not permitted.`);
    }

    const safeArgs: string[] = [];
    if (Array.isArray(params.args)) {
      for (const arg of params.args) {
        const trimmed = String(arg).trim();
        if (!trimmed) continue;
        if (UNSAFE_ARG_REGEX.test(trimmed)) {
          throw new Error(`Unsafe launch argument rejected: "${trimmed}"`);
        }
        safeArgs.push(trimmed);
      }
    }

    const fileExists = this.launchDeps.fileExists ?? ((p: string) => fs.existsSync(p));
    const readDir = this.launchDeps.readDir ?? ((dir: string) => fs.readdirSync(dir, { withFileTypes: true }));
    const openExternal =
      this.launchDeps.openExternal ??
      (async (targetUri: string) => {
        const { shell } = await import('electron');
        await shell.openExternal(targetUri);
      });
    const openPath =
      this.launchDeps.openPath ??
      (async (targetPath: string) => {
        const { shell } = await import('electron');
        return await shell.openPath(targetPath);
      });
    const spawnExe =
      this.launchDeps.spawnExe ??
      ((exePath: string, args: string[]) => {
        const child = spawn(exePath, args, { detached: true, stdio: 'ignore', shell: false });
        child.unref();
      });

    // 1. Built-in allowlisted app targets
    const builtin = BUILTIN_WINDOWS_APPS[normalized];
    if (builtin) {
      if (builtin.kind === 'uri') {
        await openExternal(builtin.uri);
        return { launched: true, appName: rawName, method: 'uri', target: builtin.uri };
      }
      for (const candidate of builtin.candidates()) {
        if (fileExists(candidate)) {
          spawnExe(candidate, safeArgs);
          return { launched: true, appName: rawName, method: 'exe', target: candidate };
        }
      }
    }

    // 2. Start Menu shortcut (.lnk) resolution
    const shortcutPath = findStartMenuShortcut(rawName, readDir);
    if (shortcutPath) {
      const openErr = await openPath(shortcutPath);
      if (openErr) {
        throw new Error(`Failed to open Start Menu shortcut "${shortcutPath}": ${openErr}`);
      }
      return { launched: true, appName: rawName, method: 'shortcut', target: shortcutPath };
    }

    throw new Error(`Application "${rawName}" was not found in allowlisted apps or the Windows Start Menu.`);
  }

  public async openUrl(params: { url: string }): Promise<OpenUrlResult> {
    const safeUrl = validateSafeUrl(params.url);
    const openExternal =
      this.launchDeps.openExternal ??
      (async (targetUrl: string) => {
        const { shell } = await import('electron');
        await shell.openExternal(targetUrl);
      });
    await openExternal(safeUrl);
    return { opened: true, url: safeUrl };
  }

  public async click(params: {
    x: number;
    y: number;
    button: DesktopMouseButton;
    clickCount: number;
  }): Promise<unknown> {
    const coords = validateCoordinates(params.x, params.y);
    const clickCount = Math.max(1, Math.min(3, Math.round(params.clickCount || 1)));
    const payload = {
      x: coords.x,
      y: coords.y,
      button: params.button || 'left',
      clickCount,
    };
    if (this.daemon) {
      return await this.daemon.send('click', payload);
    }
    const out = await (this.runPs ?? defaultPowerShellRunner)(buildClickScript(), payload);
    return parseJsonStdout(out);
  }

  public async move(params: { x: number; y: number; drag?: boolean; toX?: number; toY?: number }): Promise<unknown> {
    const start = validateCoordinates(params.x, params.y);
    const drag = Boolean(params.drag);
    const end = drag ? validateCoordinates(params.toX ?? params.x, params.toY ?? params.y) : start;
    const payload = {
      x: start.x,
      y: start.y,
      drag,
      toX: end.x,
      toY: end.y,
    };
    if (this.daemon) {
      return await this.daemon.send('move', payload);
    }
    const out = await (this.runPs ?? defaultPowerShellRunner)(buildMoveScript(), payload);
    return parseJsonStdout(out);
  }

  public async drag(params: {
    fromX: number;
    fromY: number;
    toX: number;
    toY: number;
    button?: DesktopMouseButton;
    steps?: number;
    durationMs?: number;
  }): Promise<unknown> {
    const start = validateCoordinates(params.fromX, params.fromY);
    const end = validateCoordinates(params.toX, params.toY);
    const steps = Math.max(2, Math.min(60, Math.round(params.steps ?? 12)));
    const durationMs = Math.max(0, Math.min(3000, Math.round(params.durationMs ?? 200)));
    const payload = {
      fromX: start.x,
      fromY: start.y,
      toX: end.x,
      toY: end.y,
      button: params.button || 'left',
      steps,
      durationMs,
    };
    if (this.daemon) {
      return await this.daemon.send('drag', payload);
    }
    const out = await (this.runPs ?? defaultPowerShellRunner)(buildDragScript(), payload);
    return parseJsonStdout(out);
  }

  public async scroll(params: { x?: number; y?: number; deltaX: number; deltaY: number }): Promise<unknown> {
    const payload: Record<string, unknown> = {
      deltaX: Math.round(params.deltaX || 0),
      deltaY: Math.round(params.deltaY || 0),
    };
    if (params.x !== undefined && params.y !== undefined) {
      const coords = validateCoordinates(params.x, params.y);
      payload.x = coords.x;
      payload.y = coords.y;
    }
    if (this.daemon) {
      return await this.daemon.send('scroll', payload);
    }
    const out = await (this.runPs ?? defaultPowerShellRunner)(buildScrollScript(), payload);
    return parseJsonStdout(out);
  }

  public async typeText(params: { text: string }): Promise<unknown> {
    if (typeof params.text !== 'string' || params.text.length === 0) {
      throw new Error('Text to type cannot be empty.');
    }
    if (this.daemon) {
      return await this.daemon.send('typeText', { text: params.text });
    }
    const out = await (this.runPs ?? defaultPowerShellRunner)(buildTypeScript(), { text: params.text });
    return parseJsonStdout(out);
  }

  public async hotkey(params: { keys: string[] }): Promise<unknown> {
    const vkCodes = resolveHotkeyCodes(params.keys);
    const payload = { keys: params.keys, vkCodes };
    if (this.daemon) {
      return await this.daemon.send('hotkey', payload);
    }
    const out = await (this.runPs ?? defaultPowerShellRunner)(buildHotkeyScript(), payload);
    return parseJsonStdout(out);
  }

  public async getCursor(): Promise<{ x: number; y: number }> {
    if (this.daemon) {
      return await this.daemon.send<{ x: number; y: number }>('getCursor');
    }
    const out = await (this.runPs ?? defaultPowerShellRunner)(buildCursorScript());
    return parseJsonStdout<{ x: number; y: number }>(out);
  }

  public async listWindows(): Promise<DesktopWindowInfo[]> {
    if (this.daemon) {
      const res = await this.daemon.send<DesktopWindowInfo | DesktopWindowInfo[] | null>('listWindows');
      if (!res) return [];
      return Array.isArray(res) ? res : [res];
    }
    const out = await (this.runPs ?? defaultPowerShellRunner)(buildListWindowsScript());
    const parsed = parseJsonStdout<DesktopWindowInfo | DesktopWindowInfo[]>(out);
    return Array.isArray(parsed) ? parsed : [parsed];
  }

  public async focusWindow(params: { hwnd?: string; title?: string; pid?: number }): Promise<unknown> {
    if (!params.hwnd && !params.title && !params.pid) {
      throw new Error('Provide at least one of hwnd, title, or pid to focus a window.');
    }
    if (this.daemon) {
      return await this.daemon.send('focusWindow', params);
    }
    const out = await (this.runPs ?? defaultPowerShellRunner)(buildFocusWindowScript(), params);
    return parseJsonStdout(out);
  }

  public async getUiTree(params: {
    hwnd?: string;
    title?: string;
    maxDepth: number;
    maxNodes: number;
  }): Promise<DesktopUiElement> {
    const payload = {
      hwnd: params.hwnd || '',
      title: params.title || '',
      maxDepth: Math.max(1, Math.min(8, Math.round(params.maxDepth || 4))),
      maxNodes: Math.max(10, Math.min(400, Math.round(params.maxNodes || 120))),
    };
    if (this.daemon) {
      return await this.daemon.send<DesktopUiElement>('getUiTree', payload);
    }
    const out = await (this.runPs ?? defaultPowerShellRunner)(buildUiTreeScript(), payload);
    return parseJsonStdout<DesktopUiElement>(out);
  }
}

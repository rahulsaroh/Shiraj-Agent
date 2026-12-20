import { $ } from 'bun';
import { chmodSync, existsSync, mkdirSync, symlinkSync, writeFileSync } from 'fs';
import { join } from 'path';

const installDir = process.env.AIONUI_AGENT_INSTALL_DIR;
if (!installDir) {
  console.error('[install] AIONUI_AGENT_INSTALL_DIR is not set');
  process.exit(1);
}

const isWin = process.platform === 'win32';
const venvDir = join(installDir, 'venv');
const binDir = join(installDir, 'bin');
const venvBinDir = join(venvDir, isWin ? 'Scripts' : 'bin');
const venvFreehand = join(venvBinDir, isWin ? 'freehand.exe' : 'freehand');

async function hasCommand(cmd: string): Promise<boolean> {
  try {
    if (isWin) {
      await $`where ${cmd}`.quiet();
    } else {
      await $`which ${cmd}`.quiet();
    }
    return true;
  } catch {
    return false;
  }
}

async function resolvePython(): Promise<string | null> {
  const candidates = isWin ? ['python', 'python3', 'py'] : ['python3', 'python'];
  for (const candidate of candidates) {
    if (await hasCommand(candidate)) {
      return candidate;
    }
  }
  return null;
}

mkdirSync(installDir, { recursive: true });
mkdirSync(binDir, { recursive: true });

if (await hasCommand('uv')) {
  console.log('[install] Installing freehand-ai with uv into isolated venv...');
  await $`uv venv ${venvDir}`;
  const venvPython = join(venvBinDir, isWin ? 'python.exe' : 'python');
  await $`uv pip install --python ${venvPython} --upgrade freehand-ai`;
} else {
  const pythonCmd = await resolvePython();
  if (!pythonCmd) {
    console.error('[install] Python 3.10+ (or uv) is required to install freehand-ai.');
    console.error(
      '[install] Install Python from https://www.python.org/ or uv from https://docs.astral.sh/uv/ and retry.'
    );
    process.exit(1);
  }

  console.log(`[install] Installing freehand-ai with ${pythonCmd} into isolated venv...`);
  await $`${pythonCmd} -m venv ${venvDir}`;
  const venvPip = join(venvBinDir, isWin ? 'pip.exe' : 'pip');
  await $`${venvPip} install --upgrade freehand-ai`;
}

if (!existsSync(venvFreehand)) {
  console.error(`[install] Expected freehand executable not found at ${venvFreehand}`);
  process.exit(1);
}

if (isWin) {
  const cmdShim = join(binDir, 'freehand.cmd');
  writeFileSync(cmdShim, `@echo off\r\n"${venvFreehand}" %*\r\n`, 'utf-8');
  console.log(`[install] Created Windows shim at ${cmdShim}`);
} else {
  const linkPath = join(binDir, 'freehand');
  if (!existsSync(linkPath)) {
    symlinkSync(venvFreehand, linkPath);
  }
  chmodSync(venvFreehand, 0o755);
  console.log(`[install] Linked freehand binary at ${linkPath}`);
}

try {
  const versionOutput = await $`${venvFreehand} --version`.text();
  console.log(`[install] Installed ${versionOutput.trim()}`);
} catch {
  console.log('[install] freehand-ai installed successfully');
}

import { createHash } from 'crypto';
import { existsSync, readFileSync } from 'fs';
import { join, resolve } from 'path';
import { describe, expect, it } from 'vitest';

const PROJECT_ROOT = resolve(__dirname, '../../..');
const EXT_DIR = join(PROJECT_ROOT, 'examples', 'aionext-freehand');
const MANIFEST_PATH = join(EXT_DIR, 'aion-extension.json');

type AcpAdapterContribution = {
  id: string;
  name: string;
  icon: string;
  description: string;
  connectionType: string;
  cliCommand: string;
  defaultCliPath: string;
  acpArgs: string[];
  supportsStreaming: boolean;
  healthCheck?: {
    versionCommand: string;
    timeout: number;
  };
};

type ExtensionManifest = {
  name: string;
  displayName: string;
  version: string;
  description: string;
  engine: { aionui: string };
  contributes: {
    acpAdapters: AcpAdapterContribution[];
  };
  lifecycle?: {
    onInstall?: {
      shell?: {
        cliCommand: string;
        args: string[];
      };
      timeout?: number;
    };
  };
};

describe('aionext-freehand ACP adapter extension', () => {
  it('declares a valid FreeHand ACP adapter manifest', () => {
    expect(existsSync(MANIFEST_PATH)).toBe(true);
    const manifest = JSON.parse(readFileSync(MANIFEST_PATH, 'utf-8')) as ExtensionManifest;

    expect(manifest.name).toBe('aionext-freehand');
    expect(manifest.displayName).toBe('FreeHand');
    expect(manifest.engine.aionui).toBe('^1.0.0');
    expect(manifest.contributes.acpAdapters).toHaveLength(1);

    const adapter = manifest.contributes.acpAdapters[0];
    expect(adapter.id).toBe('freehand');
    expect(adapter.cliCommand).toBe('freehand');
    expect(adapter.connectionType).toBe('stdio');
    expect(adapter.acpArgs).toEqual(['acp']);
    expect(adapter.supportsStreaming).toBe(true);
    expect(adapter.healthCheck?.versionCommand).toBe('freehand --version');
  });

  it('includes referenced icon and cross-platform install script', () => {
    const manifest = JSON.parse(readFileSync(MANIFEST_PATH, 'utf-8')) as ExtensionManifest;
    const adapter = manifest.contributes.acpAdapters[0];

    const iconPath = join(EXT_DIR, adapter.icon);
    expect(existsSync(iconPath)).toBe(true);
    expect(readFileSync(iconPath, 'utf-8')).toContain('<svg');

    const installScriptRel = manifest.lifecycle?.onInstall?.shell?.args?.[1];
    expect(installScriptRel).toBe('scripts/install.ts');

    const installScriptPath = join(EXT_DIR, installScriptRel!);
    expect(existsSync(installScriptPath)).toBe(true);
    const installScript = readFileSync(installScriptPath, 'utf-8');
    expect(installScript).toContain('AIONUI_AGENT_INSTALL_DIR');
    expect(installScript).toContain('freehand-ai');
    expect(installScript).toContain('freehand.cmd');
  });

  it('matches local hub zip checksum when bundled hub resources exist', () => {
    const hubIndexPath = join(PROJECT_ROOT, 'resources', 'hub', 'index.json');
    const hubZipPath = join(PROJECT_ROOT, 'resources', 'hub', 'aionext-freehand.zip');
    if (!existsSync(hubIndexPath) || !existsSync(hubZipPath)) {
      return;
    }

    const index = JSON.parse(readFileSync(hubIndexPath, 'utf-8')) as {
      extensions: Record<
        string,
        {
          contributes?: { acpAdapters?: string[] };
          dist?: { tarball?: string; integrity?: string };
        }
      >;
    };

    const entry = index.extensions['aionext-freehand'];
    expect(entry).toBeDefined();
    expect(entry.contributes?.acpAdapters).toEqual(['freehand']);
    expect(entry.dist?.tarball).toBe('aionext-freehand.zip');

    const actualSha256 = createHash('sha256').update(readFileSync(hubZipPath)).digest('hex');
    expect(entry.dist?.integrity).toBe(`sha256-${actualSha256}`);
  });
});

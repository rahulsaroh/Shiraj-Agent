import { describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';

const projectRoot = resolve(__dirname, '../..');
const itWithBash = spawnSync('bash', ['--version'], { encoding: 'utf8' }).status === 0 ? it : it.skip;

function readProjectFile(path: string): string {
  return readFileSync(resolve(projectRoot, path), 'utf8');
}

function yamlBlock(content: string, key: string): string {
  const startMatch = content.match(new RegExp(`^${key}:\\s*$`, 'm'));
  if (!startMatch || startMatch.index === undefined) return '';

  const blockStart = startMatch.index + startMatch[0].length;
  const rest = content.slice(blockStart);
  const nextTopLevelKey = rest.search(/^[a-zA-Z][a-zA-Z0-9]*:\s*$/m);
  return nextTopLevelKey === -1 ? rest : rest.slice(0, nextTopLevelKey);
}

describe('release packaging configuration', () => {
  it('loads the staged target-specific Sharp runtime and generates a PNG', () => {
    const resources = mkdtempSync(resolve(tmpdir(), 'sharp-resources-'));
    const { stageSharp } = createRequire(import.meta.url)('../../scripts/afterPack.js');
    try {
      stageSharp(resources, process.platform, process.arch);
      const modules = resolve(resources, 'app.asar.unpacked', 'node_modules');
      const packaged = createRequire(resolve(modules, 'sharp', 'package.json'));
      const binding = packaged.resolve(`@img/sharp-${process.platform}-${process.arch}/sharp.node`);
      expect(binding.startsWith(modules)).toBe(true);
      expect(packaged.resolve('@img/colour').startsWith(modules)).toBe(true);
      const script = `require(process.argv[1])({create:{width:2,height:2,channels:3,background:'red'}})
        .png().toBuffer().then(buffer=>console.log(buffer.toString('hex',0,8))).catch(error=>{
          console.error(error); process.exitCode=1;
        });`;
      const load = spawnSync(process.execPath, ['-e', script, resolve(modules, 'sharp')], {
        cwd: resources,
        encoding: 'utf8',
        env: { ...process.env, NODE_PATH: '' },
      });
      expect(load.status, load.stderr).toBe(0);
      expect(load.stdout.trim()).toBe('89504e470d0a1a0a');
    } finally {
      rmSync(resources, { recursive: true, force: true });
    }
  });

  it('rejects a missing Windows sharp runtime during packaging', () => {
    const { stageSharp } = createRequire(import.meta.url)('../../scripts/afterPack.js');
    expect(() => stageSharp(tmpdir(), 'win32', 'unsupported')).toThrow(/sharp-win32-unsupported/);
  });

  it('unpacks sharp and its runtime deps via asarUnpack while excluding platform @img/sharp-* from app.asar', () => {
    const config = readProjectFile('packages/desktop/electron-builder.yml');
    const unpackBlock = yamlBlock(config, 'asarUnpack');

    expect(config).not.toContain("  - '!**/node_modules/sharp/**'");
    expect(config).toContain("  - '!**/node_modules/@img/sharp-*/**'");
    expect(config).toContain("  - '!**/node_modules/@emnapi/**'");
    expect(config).toContain('  - node_modules/sharp/**/*');
    expect(config).toContain('  - node_modules/@img/colour/**/*');
    expect(config).toContain('  - node_modules/semver/**/*');
    expect(unpackBlock).toContain("  - '**/node_modules/sharp/**/*'");
    expect(unpackBlock).toContain("  - '**/node_modules/@img/colour/**/*'");
    expect(unpackBlock).toContain("  - '**/node_modules/detect-libc/**/*'");
    expect(unpackBlock).toContain("  - '**/node_modules/semver/**/*'");
  });

  it('verifies unpacked Sharp runtime loudly and blocks missing Windows installers in CI release workflows', () => {
    const reusable = readProjectFile('.github/workflows/_build-reusable.yml');
    const release = readProjectFile('.github/workflows/build-and-release.yml');

    expect(reusable).toContain('Verify packaged Sharp runtime');
    expect(reusable).toContain("ASAR_LIST=$(bunx @electron/asar list \"$ASAR\" | tr '\\\\' '/' | tr -d '\\r')");
    expect(reusable).toContain('^/node_modules/sharp/lib/index\\.js$');
    expect(reusable).toContain('<<< "$ASAR_LIST"');
    expect(reusable).not.toContain('printf \'%s\\n\' "$ASAR_LIST" | grep -qE');
    expect(reusable).toContain('^/node_modules/@img/sharp-');
    expect(reusable).toContain('$UNPACKED_MODULES/@img/colour/package.json');
    expect(reusable).toContain('$UNPACKED_MODULES/detect-libc/package.json');
    expect(reusable).toContain('$UNPACKED_MODULES/semver/package.json');
    expect(reusable).toContain('sharp-${RUNTIME_KEY}/lib/sharp-${RUNTIME_KEY}.node');
    expect(release).toContain('Require Windows installers for a stable binary release');
  });

  it('keeps mac zip artifacts enabled', () => {
    const config = readProjectFile('packages/desktop/electron-builder.yml');
    const macBlock = yamlBlock(config, 'mac');

    expect(macBlock).toContain('    - dmg');
    expect(macBlock).toContain('    - zip');
  });

  it('does not build Windows zip artifacts', () => {
    const config = readProjectFile('packages/desktop/electron-builder.yml');
    const winBlock = yamlBlock(config, 'win');

    expect(winBlock).toContain('    - nsis');
    expect(winBlock).not.toContain('    - zip');
  });

  it('uploads mac zip artifacts without a stale Windows zip glob', () => {
    const workflow = readProjectFile('.github/workflows/_build-reusable.yml');

    expect(workflow).toContain('out/AionUi-*-mac-*.zip');
    expect(workflow).not.toContain('out/AionUi-*-win32-*.zip');
  });

  it('retries mac prepackaged builds with both dmg and zip targets', () => {
    const script = readProjectFile('scripts/build-with-builder.js');

    expect(script).toMatch(/--mac\s+dmg\s+zip\s+--\$\{targetArch\}\s+--prepackaged/);
  });

  itWithBash('fails release asset preparation when a mac zip is missing', () => {
    const tempDir = mkdtempSync(resolve(tmpdir(), 'aionui-release-assets-'));
    const artifactsDir = resolve(tempDir, 'build-artifacts');
    const outputDir = resolve(tempDir, 'release-assets');

    try {
      const env = { ...process.env, MOCK_VERSION: '1.0.0' };
      const createResult = spawnSync('bash', ['scripts/create-mock-release-artifacts.sh', artifactsDir], {
        cwd: projectRoot,
        env,
        encoding: 'utf8',
      });
      expect(createResult.status).toBe(0);

      rmSync(resolve(artifactsDir, 'macos-build-arm64', 'AionUi-1.0.0-mac-arm64.zip'), { force: true });

      const prepareResult = spawnSync('bash', ['scripts/prepare-release-assets.sh', artifactsDir, outputDir], {
        cwd: projectRoot,
        env,
        encoding: 'utf8',
      });

      expect(prepareResult.status).not.toBe(0);
      expect(`${prepareResult.stdout}\n${prepareResult.stderr}`).toContain('Missing macOS zip artifact');
    } finally {
      rmSync(tempDir, { force: true, recursive: true });
    }
  });
});

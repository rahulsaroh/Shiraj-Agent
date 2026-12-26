/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { knowledgeRepoScanner, resolveContainedSubpath } from '@process/services/knowledgeRepo/knowledgeRepoScanner';
import {
  knowledgeRepoPromptBuilder,
  resolveContainedSubpathSync,
} from '@process/services/knowledgeRepo/knowledgeRepoPromptBuilder';
import { buildGitEnv, KnowledgeRepoGitService } from '@process/services/knowledgeRepo/knowledgeRepoGitService';

const execFileAsync = promisify(execFile);

describe('Knowledge repo security hardening', () => {
  let tempRoot: string;
  let repoRoot: string;
  let outsideDir: string;

  beforeEach(async () => {
    tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'krepo-sec-'));
    repoRoot = path.join(tempRoot, 'repo');
    outsideDir = path.join(tempRoot, 'outside');
    await fs.mkdir(path.join(repoRoot, 'docs', 'rules'), { recursive: true });
    await fs.mkdir(outsideDir, { recursive: true });
    await fs.writeFile(path.join(repoRoot, 'docs', 'rules', 'AGENTS.md'), '# Valid sub-repo rule\n');
    await fs.writeFile(path.join(outsideDir, 'AGENTS.md'), '# Secret outside rule\n');
  });

  afterEach(async () => {
    await fs.rm(tempRoot, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }).catch(() => {});
  });

  it('allows valid relative subpaths and rejects absolute or traversing subpaths (async + sync)', async () => {
    const validAsync = await resolveContainedSubpath(repoRoot, 'docs/rules');
    expect(validAsync).toBe(await fs.realpath(path.join(repoRoot, 'docs', 'rules')));

    const validSync = resolveContainedSubpathSync(repoRoot, 'docs/rules');
    expect(validSync).toBe(await fs.realpath(path.join(repoRoot, 'docs', 'rules')));

    await expect(resolveContainedSubpath(repoRoot, outsideDir)).rejects.toThrow(/must be relative/i);
    await expect(resolveContainedSubpath(repoRoot, '../outside')).rejects.toThrow(/escapes repository root/i);

    expect(() => resolveContainedSubpathSync(repoRoot, outsideDir)).toThrow(/must be relative/i);
    expect(() => resolveContainedSubpathSync(repoRoot, '../outside')).toThrow(/escapes repository root/i);
  });

  it('rejects symlink subpaths escaping repository root', async () => {
    const linkPath = path.join(repoRoot, 'escape-link');
    try {
      await fs.symlink(outsideDir, linkPath, process.platform === 'win32' ? 'junction' : 'dir');
    } catch {
      return;
    }

    await expect(resolveContainedSubpath(repoRoot, 'escape-link')).rejects.toThrow(/escapes repository root/i);
    expect(() => resolveContainedSubpathSync(repoRoot, 'escape-link')).toThrow(/escapes repository root/i);
  });

  it('scanner scans valid relative subpath and refuses traversal', async () => {
    const manifest = await knowledgeRepoScanner.scan(repoRoot, 'docs/rules');
    expect(manifest.alwaysOnRules.some((r) => r.content.includes('Valid sub-repo rule'))).toBe(true);

    await expect(knowledgeRepoScanner.scan(repoRoot, '../outside')).rejects.toThrow(/escapes repository root/i);
    await expect(knowledgeRepoScanner.scan(repoRoot, outsideDir)).rejects.toThrow(/must be relative/i);
  });

  it('prompt builder allows valid relative subpath and rejects traversal', () => {
    const baseRepo = {
      id: 'repo-1',
      name: 'TestRepo',
      gitUrl: 'https://github.com/org/repo',
      ref: 'main',
      cachePath: repoRoot,
      currentCommitSha: 'abc123',
      syncStatus: 'idle' as const,
      updatePolicy: 'auto' as const,
      trustStatus: 'trusted' as const,
      manifest: {
        alwaysOnRules: [
          {
            id: 'agents_md',
            name: 'AGENTS.md',
            relativePath: 'AGENTS.md',
            content: 'Follow rules.',
            sizeBytes: 13,
            priority: 10,
          },
        ],
        onDemandSkills: [],
        setupFiles: [],
        estimatedTokens: 5,
      },
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };

    const ok = knowledgeRepoPromptBuilder.buildInstructions({
      memberName: 'Worker',
      repos: [{ ...baseRepo, subpath: 'docs/rules' }],
    });
    expect(ok.instructions).toContain('Follow rules.');

    expect(() =>
      knowledgeRepoPromptBuilder.buildInstructions({
        memberName: 'Worker',
        repos: [{ ...baseRepo, subpath: '../outside' }],
      })
    ).toThrow(/escapes repository root/i);
  });

  it('scopes git auth header to http.<origin>.extraHeader instead of global http.extraHeader', () => {
    const env = buildGitEnv('secret-token-123', 'https://github.com/org/private-repo.git');
    expect(env.GIT_CONFIG_COUNT).toBe('2');
    expect(env.GIT_CONFIG_KEY_1).toBe('http.https://github.com.extraHeader');
    expect(env.GIT_CONFIG_VALUE_1).toBe('Authorization: Bearer secret-token-123');
  });

  it('clones cleanly from a local bare repo with "--" option terminator in git clone args', async () => {
    const bareDir = path.join(tempRoot, 'bare.git');
    const workDir = path.join(tempRoot, 'work');
    const cloneTarget = path.join(tempRoot, 'cloned');

    await execFileAsync('git', ['init', '--bare', bareDir]);
    await execFileAsync('git', ['clone', bareDir, workDir]);
    await fs.writeFile(path.join(workDir, 'AGENTS.md'), '# Clone test\n');
    await execFileAsync('git', ['-C', workDir, 'config', 'user.name', 'Test']);
    await execFileAsync('git', ['-C', workDir, 'config', 'user.email', 'test@example.com']);
    await execFileAsync('git', ['-C', workDir, 'add', '.']);
    await execFileAsync('git', ['-C', workDir, 'commit', '-m', 'init']);
    await execFileAsync('git', ['-C', workDir, 'push', 'origin', 'HEAD:main']);

    const gitSvc = new KnowledgeRepoGitService();
    const headSha = await gitSvc.shallowClone(bareDir, 'main', cloneTarget);
    expect(headSha).toMatch(/^[0-9a-f]{40}$/);
    const content = await fs.readFile(path.join(cloneTarget, 'AGENTS.md'), 'utf8');
    expect(content).toContain('Clone test');
  });
});

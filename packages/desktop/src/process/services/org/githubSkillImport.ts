/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface ParsedGitHubSource {
  repoUrl: string;
  owner: string;
  repo: string;
  branch?: string;
  subpath?: string;
}

export interface ClonedGitHubSkillSource {
  tempRoot: string;
  skillPath: string;
  source: ParsedGitHubSource;
}

const VALID_SEGMENT_RE = /^[A-Za-z0-9_.-]+$/;

/**
 * Parses a GitHub repository reference into a normalized HTTPS clone URL,
 * optional branch, and optional subpath inside the repository.
 *
 * Supported formats:
 * - `owner/repo`
 * - `https://github.com/owner/repo`
 * - `https://github.com/owner/repo.git`
 * - `https://github.com/owner/repo/tree/<branch>/<optional/subpath>`
 */
export function parseGitHubSkillUrl(input: string): ParsedGitHubSource {
  const raw = input.trim();
  if (!raw) {
    throw new Error('GitHub URL or "owner/repo" is required.');
  }

  // Shorthand: owner/repo
  if (!raw.includes('://') && !raw.startsWith('github.com/')) {
    const parts = raw.replace(/^\/+|\/+$/g, '').split('/');
    if (parts.length !== 2 || !VALID_SEGMENT_RE.test(parts[0]) || !VALID_SEGMENT_RE.test(parts[1])) {
      throw new Error(
        `Invalid GitHub repository reference: "${raw}". Expected "owner/repo" or a https://github.com/... URL.`
      );
    }
    const [owner, repoRaw] = parts;
    const repo = repoRaw.replace(/\.git$/i, '');
    return {
      repoUrl: `https://github.com/${owner}/${repo}.git`,
      owner,
      repo,
    };
  }

  const normalized = raw.startsWith('github.com/') ? `https://${raw}` : raw;
  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    throw new Error(`Invalid GitHub URL: "${raw}".`);
  }

  if (parsed.protocol !== 'https:' || parsed.hostname.toLowerCase() !== 'github.com') {
    throw new Error(`Only https://github.com repositories are supported (received "${parsed.hostname}").`);
  }

  const segments = parsed.pathname.split('/').filter(Boolean);
  if (segments.length < 2) {
    throw new Error(`GitHub URL must include owner and repository name: "${raw}".`);
  }

  const owner = segments[0];
  const repo = segments[1].replace(/\.git$/i, '');
  if (!VALID_SEGMENT_RE.test(owner) || !VALID_SEGMENT_RE.test(repo)) {
    throw new Error(`Invalid GitHub owner or repository name in "${raw}".`);
  }

  let branch: string | undefined;
  let subpath: string | undefined;

  if (segments.length >= 4 && (segments[2] === 'tree' || segments[2] === 'blob')) {
    branch = decodeURIComponent(segments[3]);
    if (segments.length > 4) {
      subpath = segments.slice(4).map(decodeURIComponent).join('/');
    }
  } else if (segments.length > 2) {
    throw new Error(`Unsupported GitHub URL path: "${raw}". Use repo root or /tree/<branch>/<subpath>.`);
  }

  return {
    repoUrl: `https://github.com/${owner}/${repo}.git`,
    owner,
    repo,
    branch,
    subpath,
  };
}

/**
 * Shallow-clones a GitHub repository into a temporary directory and resolves
 * any requested subpath within the cloned repository.
 */
export async function cloneGitHubSkillSource(
  repoUrlOrSlug: string,
  options?: { branch?: string; subpath?: string; timeoutMs?: number }
): Promise<ClonedGitHubSkillSource> {
  const source = parseGitHubSkillUrl(repoUrlOrSlug);
  const branch = options?.branch?.trim() || source.branch;
  const subpath = options?.subpath?.trim() || source.subpath;

  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'aionui-gh-skill-'));
  const cloneArgs = ['clone', '--depth', '1'];
  if (branch) {
    cloneArgs.push('--branch', branch);
  }
  cloneArgs.push(source.repoUrl, tempRoot);

  try {
    await execFileAsync('git', cloneArgs, {
      timeout: options?.timeoutMs ?? 60_000,
      windowsHide: true,
    });

    let skillPath = tempRoot;
    if (subpath) {
      const candidate = path.resolve(tempRoot, subpath);
      const rel = path.relative(tempRoot, candidate);
      if (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
        throw new Error(`Subpath "${subpath}" escapes the cloned repository.`);
      }
      const stat = await fs.stat(candidate).catch((): null => null);
      if (!stat) {
        throw new Error(`Subpath "${subpath}" does not exist in ${source.owner}/${source.repo}.`);
      }
      skillPath = stat.isFile() ? path.dirname(candidate) : candidate;
    }

    return {
      tempRoot,
      skillPath,
      source: { ...source, branch, subpath },
    };
  } catch (err) {
    await fs.rm(tempRoot, { recursive: true, force: true }).catch((): undefined => undefined);
    throw err;
  }
}

/**
 * Removes a temporary directory created by `cloneGitHubSkillSource`.
 */
export async function cleanupGitHubSkillSource(tempRoot: string): Promise<void> {
  if (!tempRoot) return;
  await fs.rm(tempRoot, { recursive: true, force: true }).catch((): undefined => undefined);
}

/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import { parseGitHubSkillUrl } from '@process/services/org/githubSkillImport';

describe('parseGitHubSkillUrl', () => {
  it('parses owner/repo shorthand', () => {
    expect(parseGitHubSkillUrl('anthropics/skills')).toEqual({
      repoUrl: 'https://github.com/anthropics/skills.git',
      owner: 'anthropics',
      repo: 'skills',
    });
  });

  it('parses standard https GitHub repo URL', () => {
    expect(parseGitHubSkillUrl('https://github.com/anthropics/skills.git')).toEqual({
      repoUrl: 'https://github.com/anthropics/skills.git',
      owner: 'anthropics',
      repo: 'skills',
    });
  });

  it('parses /tree/<branch>/<subpath> URLs', () => {
    expect(parseGitHubSkillUrl('https://github.com/anthropics/skills/tree/main/skills/copywriting')).toEqual({
      repoUrl: 'https://github.com/anthropics/skills.git',
      owner: 'anthropics',
      repo: 'skills',
      branch: 'main',
      subpath: 'skills/copywriting',
    });
  });

  it('rejects non-GitHub hosts and invalid protocols', () => {
    expect(() => parseGitHubSkillUrl('https://gitlab.com/org/repo')).toThrow(/github\.com/i);
    expect(() => parseGitHubSkillUrl('http://github.com/org/repo')).toThrow(/https/i);
    expect(() => parseGitHubSkillUrl('invalid')).toThrow();
  });
});

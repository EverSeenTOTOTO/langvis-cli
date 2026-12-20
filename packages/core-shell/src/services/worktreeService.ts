/**
 * @license
 * Copyright 2026 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import * as path from 'node:path';
import { realpathSync } from 'node:fs';
import { execa } from 'execa';
import { debugLogger } from '../utils/debugLogger.js';
import { getSafeGitEnv } from '../utils/gitUtils.js';

export async function getProjectRootForWorktree(cwd: string): Promise<string> {
  try {
    const { stdout } = await execa('git', ['rev-parse', '--git-common-dir'], {
      cwd,
      env: getSafeGitEnv(),
    });
    const gitCommonDir = stdout.trim();
    const absoluteGitDir = path.isAbsolute(gitCommonDir)
      ? gitCommonDir
      : path.resolve(cwd, gitCommonDir);

    // The project root is the parent of the .git directory/file
    return path.dirname(absoluteGitDir);
  } catch (e: unknown) {
    debugLogger.debug(
      `Failed to get project root for worktree at ${cwd}: ${e instanceof Error ? e.message : String(e)}`,
    );
    return cwd;
  }
}

export function isGeminiWorktree(
  dirPath: string,
  projectRoot: string,
): boolean {
  try {
    const realDirPath = realpathSync(dirPath);
    const realProjectRoot = realpathSync(projectRoot);
    const worktreesBaseDir = path.join(realProjectRoot, '.gemini', 'worktrees');
    const relative = path.relative(worktreesBaseDir, realDirPath);
    return !relative.startsWith('..') && !path.isAbsolute(relative);
  } catch {
    return false;
  }
}

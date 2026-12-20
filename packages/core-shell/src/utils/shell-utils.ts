/**
 * @license
 * Copyright 2026 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

// 摘自 core/utils/shell-utils.ts。本地 shell 执行、沙箱与 tree-sitter 命令解析已删：
// 只留 git / 剪贴板等仍要在本机 spawn 进程的助手，与一个纯重定向字符判断。

import os from 'node:os';
import { quote } from 'shell-quote';
import { spawn, type SpawnOptionsWithoutStdio } from 'node:child_process';

export const SHELL_TOOL_NAMES = ['run_shell_command', 'ShellTool'];

export type ShellType = 'cmd' | 'powershell' | 'bash';

/** An identifier for the shell type. */
export const isWindows = () => os.platform() === 'win32';

/**
 * Escapes a string so that it can be safely used as a single argument
 * in a shell command, preventing command injection.
 */
export function escapeShellArg(arg: string, shell: ShellType): string {
  if (!arg) {
    return '';
  }

  switch (shell) {
    case 'powershell':
      if (/^[a-zA-Z0-9\-_.]+$/.test(arg)) {
        return arg;
      }
      return `'${arg.replace(/'/g, "''")}'`;
    case 'cmd':
      if (/^[a-zA-Z0-9\-_.]+$/.test(arg)) {
        return arg;
      }
      return `"${arg.replace(/"/g, '""')}"`;
    case 'bash':
    default:
      return quote([arg]);
  }
}

/**
 * Checks if a command contains redirection operators.
 */
export function hasRedirection(command: string): boolean {
  return /[><]/.test(command);
}

/**
 * Spawns a command and collects its output.
 */
export const spawnAsync = async (
  command: string,
  args: string[],
  options?: SpawnOptionsWithoutStdio,
): Promise<{ stdout: string; stderr: string }> =>
  new Promise((resolve, reject) => {
    const child = spawn(command, args, options);
    let stdout = '';
    let stderr = '';

    child.stdout.on('data', (data) => {
      stdout += data.toString();
    });

    child.stderr.on('data', (data) => {
      stderr += data.toString();
    });

    child.on('close', (code) => {
      if (code === 0) {
        resolve({ stdout, stderr });
      } else {
        reject(new Error(`Command failed with exit code ${code}:\n${stderr}`));
      }
    });

    child.on('error', (err) => {
      reject(err);
    });
  });

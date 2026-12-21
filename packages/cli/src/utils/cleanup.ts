/**
 * @license
 * Copyright 2025 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import {
  Storage,
  ExitCodes,
  resetBrowserSession,
} from '@google/gemini-cli-core';
import type { Config } from '@google/gemini-cli-core';

const cleanupFunctions: Array<(() => void) | (() => Promise<void>)> = [];
const syncCleanupFunctions: Array<() => void> = [];
let configForDispose: Config | null = null;
let isShuttingDown = false;

export enum CleanupState {
  IDLE = 'IDLE',
  RUNNING = 'RUNNING',
  COMPLETED = 'COMPLETED',
}

let cleanupState = CleanupState.IDLE;
let cleanupPromise: Promise<void> | null = null;

export function registerCleanup(fn: (() => void) | (() => Promise<void>)) {
  cleanupFunctions.push(fn);
}

export function removeCleanup(fn: (() => void) | (() => Promise<void>)) {
  const index = cleanupFunctions.indexOf(fn);
  if (index !== -1) {
    cleanupFunctions.splice(index, 1);
  }
}

export function registerSyncCleanup(fn: () => void) {
  syncCleanupFunctions.push(fn);
}

export function removeSyncCleanup(fn: () => void) {
  const index = syncCleanupFunctions.indexOf(fn);
  if (index !== -1) {
    syncCleanupFunctions.splice(index, 1);
  }
}

/**
 * Resets the internal cleanup state for testing purposes.
 * This allows tests to run in isolation without vi.resetModules().
 */
export function resetCleanupForTesting() {
  cleanupFunctions.length = 0;
  syncCleanupFunctions.length = 0;
  configForDispose = null;
  isShuttingDown = false;
  cleanupState = CleanupState.IDLE;
  cleanupPromise = null;
}

export function runSyncCleanup() {
  for (const fn of syncCleanupFunctions) {
    try {
      fn();
    } catch {
      // Ignore errors during cleanup.
    }
  }
  syncCleanupFunctions.length = 0;
}

/**
 * Holds the config so exit cleanup can dispose it.
 * This must be called early in the application lifecycle.
 */
export function registerConfigForDispose(config: Config) {
  configForDispose = config;
}

export async function runExitCleanup(): Promise<void> {
  if (cleanupState === CleanupState.COMPLETED) {
    return;
  }
  if (cleanupState === CleanupState.RUNNING && cleanupPromise) {
    await cleanupPromise;
    return;
  }
  cleanupState = CleanupState.RUNNING;
  cleanupPromise = (async () => {
    try {
      // drain stdin to prevent printing garbage on exit
      // https://github.com/google-gemini/gemini-cli/issues/16801
      try {
        await drainStdin();
      } catch {
        // Ignore errors during stdin draining to ensure cleanup continues.
      }

      runSyncCleanup();
      for (const fn of cleanupFunctions) {
        try {
          await fn();
        } catch {
          // Ignore errors during cleanup.
        }
      }
      cleanupFunctions.length = 0; // Clear the array

      // Close persistent browser sessions before disposing config（同步 no-op）
      resetBrowserSession();

      if (configForDispose) {
        try {
          await configForDispose.dispose();
        } catch {
          // Ignore errors during disposal
        }
      }
    } finally {
      cleanupState = CleanupState.COMPLETED;
      cleanupPromise = null;
    }
  })();

  await cleanupPromise;
}

async function drainStdin() {
  if (!process.stdin?.isTTY) return;
  // Resume stdin and attach a no-op listener to drain the buffer.
  // We use removeAllListeners to ensure we don't trigger other handlers.
  process.stdin
    .resume()
    .removeAllListeners('data')
    .on('data', () => {});
  // Give it a moment to flush the OS buffer.
  await new Promise((resolve) => setTimeout(resolve, 50));
}

/**
 * Gracefully shuts down the process, ensuring cleanup runs exactly once.
 * Guards against concurrent shutdown from signals (SIGHUP, SIGTERM, SIGINT)
 * and TTY loss detection racing each other.
 *
 * @see https://github.com/google-gemini/gemini-cli/issues/15874
 */
async function gracefulShutdown(reason: string) {
  if (isShuttingDown) {
    return;
  }
  isShuttingDown = true;

  await runExitCleanup();
  // 信号退出保留惯例退出码，宿主（PTY/脚本）据此区分正常结束与被杀
  const exitCode =
    reason === 'SIGINT'
      ? 130
      : reason === 'SIGTERM'
        ? 143
        : reason === 'SIGHUP'
          ? 129
          : ExitCodes.SUCCESS;
  process.exit(exitCode);
}

export function setupSignalHandlers() {
  process.on('SIGHUP', () => gracefulShutdown('SIGHUP'));
  process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
  process.on('SIGINT', () => gracefulShutdown('SIGINT'));
}

export function setupTtyCheck(): () => void {
  let intervalId: ReturnType<typeof setInterval> | null = null;
  let isCheckingTty = false;

  intervalId = setInterval(async () => {
    if (isCheckingTty || isShuttingDown) {
      return;
    }

    if (process.env['SANDBOX']) {
      return;
    }

    if (!process.stdin.isTTY && !process.stdout.isTTY) {
      isCheckingTty = true;

      if (intervalId) {
        clearInterval(intervalId);
        intervalId = null;
      }

      await gracefulShutdown('TTY loss');
    }
  }, 5000);

  // Don't keep the process alive just for this interval
  intervalId.unref();

  return () => {
    if (intervalId) {
      clearInterval(intervalId);
      intervalId = null;
    }
  };
}

export async function cleanupCheckpoints() {
  const storage = new Storage(process.cwd());
  await storage.initialize();
  const tempDir = storage.getProjectTempDir();
  const checkpointsDir = join(tempDir, 'checkpoints');
  try {
    await fs.rm(checkpointsDir, { recursive: true, force: true });
  } catch {
    // Ignore errors if the directory doesn't exist or fails to delete.
  }
}

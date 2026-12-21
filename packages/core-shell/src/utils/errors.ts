/**
 * @license
 * Copyright 2025 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

// langvis：Google API 错误解析（TOS/配额/认证）随本地 LLM 调用退场，只留通用错误形状。

export function isNodeError(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && 'code' in error;
}

export function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

export function getErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  if (
    typeof error === 'object' &&
    error !== null &&
    'message' in error &&
    typeof (error as { message: unknown }).message === 'string'
  ) {
    // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion
    return (error as { message: string }).message;
  }
  try {
    return String(error);
  } catch {
    return 'Failed to get error details';
  }
}

export function getErrorType(error: unknown): string {
  if (!(error instanceof Error)) return 'unknown';

  // Use the constructor name if the standard error name is missing or generic.
  const name =
    error.name && error.name !== 'Error'
      ? error.name
      : (error.constructor?.name ?? 'Error');

  // Strip leading underscore from error names. Bundlers like esbuild sometimes
  // rename classes to avoid scope collisions.
  return name.replace(/^_+/, '');
}

export class FatalError extends Error {
  constructor(
    message: string,
    readonly exitCode: number,
  ) {
    super(message);
    this.name = 'FatalError';
  }
}

export class FatalInputError extends FatalError {
  constructor(message: string) {
    super(message, 42);
    this.name = 'FatalInputError';
  }
}

export class FatalConfigError extends FatalError {
  constructor(message: string) {
    super(message, 52);
    this.name = 'FatalConfigError';
  }
}

export class FatalTurnLimitedError extends FatalError {
  constructor(message: string) {
    super(message, 53);
    this.name = 'FatalTurnLimitedError';
  }
}

export class FatalToolExecutionError extends FatalError {
  constructor(message: string) {
    super(message, 54);
    this.name = 'FatalToolExecutionError';
  }
}

export class FatalUntrustedWorkspaceError extends FatalError {
  constructor(message: string) {
    super(message, 55);
    this.name = 'FatalUntrustedWorkspaceError';
  }
}

export class FatalCancellationError extends FatalError {
  constructor(message: string, exitCode = 130) {
    super(message, exitCode); // Standard exit code for SIGINT by default
    this.name = 'FatalCancellationError';
  }
}

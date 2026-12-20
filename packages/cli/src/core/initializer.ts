/**
 * @license
 * Copyright 2025 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  type Config,
  StartSessionEvent,
  logCliConfiguration,
} from '@google/gemini-cli-core';
import { type LoadedSettings } from '../config/settings.js';
import { validateTheme } from './theme.js';

export interface InitializationResult {
  themeError: string | null;
  geminiMdFileCount: number;
}

/**
 * Orchestrates the application's startup initialization.
 * This runs BEFORE the React UI is rendered.
 * @param config The application config.
 * @param settings The loaded application settings.
 * @returns The results of the initialization.
 */
export async function initializeApp(
  config: Config,
  settings: LoadedSettings,
): Promise<InitializationResult> {
  const themeError = validateTheme(settings);

  logCliConfiguration(
    config,
    new StartSessionEvent(config, config.getToolRegistry()),
  );

  return {
    themeError,
    geminiMdFileCount: config.getGeminiMdFileCount(),
  };
}

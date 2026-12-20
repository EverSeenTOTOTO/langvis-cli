/**
 * @license
 * Copyright 2026 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import * as path from 'node:path';
import * as fs from 'node:fs';
import { homedir, GEMINI_DIR } from '../utils/paths.js';
import { WhisperTranscriptionProvider } from './whisperTranscriptionProvider.js';
import type { TranscriptionProvider } from './transcriptionProvider.js';

// langvis：Google Live 转写随认证链退场，语音输入只走本地 whisper-stream。
export class TranscriptionFactory {
  static createProvider(
    voiceConfig: { whisperModel?: string } | undefined,
  ): TranscriptionProvider {
    const modelsDir = path.join(homedir(), GEMINI_DIR, 'whisper_models');
    if (!fs.existsSync(modelsDir)) {
      fs.mkdirSync(modelsDir, { recursive: true });
    }

    const modelName = voiceConfig?.whisperModel ?? 'ggml-base.en.bin';
    const modelPath = path.join(modelsDir, modelName);

    return new WhisperTranscriptionProvider({
      modelPath,
      threads: 4,
      step: 0,
      length: 5000,
    });
  }
}

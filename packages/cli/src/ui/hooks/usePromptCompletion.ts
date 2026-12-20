/**
 * @license
 * Copyright 2025 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import { useMemo } from 'react';
import type { TextBuffer } from '../components/shared/text-buffer.js';

export const PROMPT_COMPLETION_MIN_LENGTH = 5;
export const PROMPT_COMPLETION_DEBOUNCE_MS = 250;

export interface PromptCompletion {
  text: string;
  isLoading: boolean;
  isActive: boolean;
  accept: () => void;
  clear: () => void;
  markSelected: (selectedText: string) => void;
}

export interface UsePromptCompletionOptions {
  buffer: TextBuffer;
}

// langvis：幽灵文本补全需要本地 LLM 调用，随本地循环退场；保留接口形状给 Composer。
export function usePromptCompletion(
  _options: UsePromptCompletionOptions,
): PromptCompletion {
  return useMemo<PromptCompletion>(
    () => ({
      text: '',
      isLoading: false,
      isActive: false,
      accept: () => {},
      clear: () => {},
      markSelected: () => {},
    }),
    [],
  );
}

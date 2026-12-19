/**
 * @license
 * Copyright 2026 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import { renderWithProviders } from '../../test-utils/render.js';
import { TurnUsageDisplay } from './TurnUsageDisplay.js';
import { describe, it, expect } from 'vitest';
import type { RunUsage } from '@google/gemini-cli-core';

const usage = (over: Partial<RunUsage>): RunUsage => ({
  promptTokens: 48210,
  completionTokens: 3011,
  cachedTokens: 21000,
  estPromptTokens: 50988,
  estCompletionTokens: 2870,
  source: 'provider',
  ...over,
});

describe('TurnUsageDisplay', () => {
  it('服务商回报：输入、输出、缓存命中，千分位', async () => {
    const { lastFrame, unmount } = await renderWithProviders(
      <TurnUsageDisplay runUsage={usage({})} />,
    );
    expect(lastFrame()).toContain('Turn 48,210 in · 3,011 out · cache 21,000');
    unmount();
  });

  it('估算：末尾标注，没有缓存段', async () => {
    const { lastFrame, unmount } = await renderWithProviders(
      <TurnUsageDisplay
        runUsage={usage({ cachedTokens: null, source: 'estimate' })}
      />,
    );
    const output = lastFrame();
    expect(output).toContain('Turn 48,210 in · 3,011 out (est.)');
    expect(output).not.toContain('cache');
    unmount();
  });

  it('部分估算带标注；没有用量或来源为 none 时整行不渲染', async () => {
    const mixed = await renderWithProviders(
      <TurnUsageDisplay runUsage={usage({ source: 'mixed' })} />,
    );
    expect(mixed.lastFrame()).toContain('(partly est.)');
    mixed.unmount();

    const none = await renderWithProviders(
      <TurnUsageDisplay runUsage={usage({ source: 'none' })} />,
    );
    expect(none.lastFrame({ allowEmpty: true })).toBe('');
    none.unmount();

    const missing = await renderWithProviders(
      <TurnUsageDisplay runUsage={null} />,
    );
    expect(missing.lastFrame({ allowEmpty: true })).toBe('');
    missing.unmount();
  });
});

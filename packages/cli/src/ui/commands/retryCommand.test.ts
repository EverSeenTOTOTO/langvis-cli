/**
 * @license
 * Copyright 2026 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { coreEvents, langvisClient } from '@google/gemini-cli-core';
import type { LangvisMessage } from '@google/gemini-cli-core';
import { createMockCommandContext } from '../../test-utils/mockCommandContext.js';
import { MessageType } from '../types.js';
import { lastRetryableTurn, retryCommand } from './retryCommand.js';
import type { CommandContext } from './types.js';

vi.mock('@google/gemini-cli-core', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@google/gemini-cli-core')>();
  vi.spyOn(actual.coreEvents, 'emitFeedback').mockImplementation(() => {});
  return {
    ...actual,
    getLangvisConversationId: vi.fn().mockReturnValue('conv_1'),
    langvisClient: {
      getMessages: vi.fn(),
      retry: vi.fn(),
    },
  };
});

const msg = (m: Partial<LangvisMessage> & { id: string }): LangvisMessage => ({
  role: 'assistant',
  content: 'answer',
  createdAt: '2026-12-12T00:00:00.000Z',
  ...m,
});

describe('lastRetryableTurn', () => {
  it('最新回答以 interrupted/failed 收尾 → 可重试,turn 锚取其前最近的 user 消息', () => {
    expect(
      lastRetryableTurn([
        msg({ id: 'u1', role: 'user', content: 'q1' }),
        msg({ id: 'a1', status: 'completed' }),
        msg({ id: 'u2', role: 'user', content: 'q2' }),
        msg({ id: 'a2', status: 'interrupted', partial: true }),
      ]),
    ).toEqual({ turnId: 'u2', status: 'interrupted' });
    expect(
      lastRetryableTurn([
        msg({ id: 'u1', role: 'user', content: 'q1' }),
        msg({ id: 'a1', status: 'failed' }),
      ]),
    ).toEqual({ turnId: 'u1', status: 'failed' });
  });

  it('最新回答已完成/已取消,或轮次仍在途(只有 user 气泡) → 无可重试', () => {
    expect(
      lastRetryableTurn([
        msg({ id: 'u1', role: 'user', content: 'q1' }),
        msg({ id: 'a1', status: 'completed' }),
      ]),
    ).toBeUndefined();
    expect(
      lastRetryableTurn([
        msg({ id: 'u1', role: 'user', content: 'q1' }),
        msg({ id: 'a1', status: 'cancelled', content: 'Cancelled by user' }),
      ]),
    ).toBeUndefined();
    // 在途轮次:中断的旧 attempt 之后是新的 user 消息
    expect(
      lastRetryableTurn([
        msg({ id: 'u1', role: 'user', content: 'q1' }),
        msg({ id: 'a1', status: 'interrupted' }),
        msg({ id: 'u2', role: 'user', content: 'q2' }),
      ]),
    ).toBeUndefined();
    expect(lastRetryableTurn([])).toBeUndefined();
  });
});

describe('retryCommand', () => {
  let context: CommandContext;

  beforeEach(() => {
    vi.clearAllMocks();
    context = createMockCommandContext();
  });

  it('最新轮次已中断 → 对其 turn 发起重试,并提示 attempt', async () => {
    vi.mocked(langvisClient.getMessages).mockResolvedValue({
      messages: [
        msg({ id: 'u1', role: 'user', content: 'q1' }),
        msg({ id: 'a1', status: 'interrupted', partial: true }),
      ],
    });
    vi.mocked(langvisClient.retry).mockResolvedValue({
      success: true,
      jobId: 'job_2',
      attempt: 2,
    });

    await retryCommand.action!(context, '');

    expect(langvisClient.retry).toHaveBeenCalledWith('conv_1', 'u1');
    expect(coreEvents.emitFeedback).toHaveBeenCalledWith(
      'info',
      expect.stringContaining('attempt 2'),
    );
    expect(context.ui.addItem).not.toHaveBeenCalled();
  });

  it('没有可重试的轮次 → 提示,不发请求', async () => {
    vi.mocked(langvisClient.getMessages).mockResolvedValue({
      messages: [
        msg({ id: 'u1', role: 'user', content: 'q1' }),
        msg({ id: 'a1', status: 'completed' }),
      ],
    });

    await retryCommand.action!(context, '');

    expect(langvisClient.retry).not.toHaveBeenCalled();
    expect(context.ui.addItem).toHaveBeenCalledWith(
      expect.objectContaining({
        type: MessageType.INFO,
        text: expect.stringContaining('Nothing to retry'),
      }),
    );
  });

  it('重试请求失败 → 错误条目,不抛出', async () => {
    vi.mocked(langvisClient.getMessages).mockResolvedValue({
      messages: [
        msg({ id: 'u1', role: 'user', content: 'q1' }),
        msg({ id: 'a1', status: 'failed' }),
      ],
    });
    vi.mocked(langvisClient.retry).mockRejectedValue(
      new Error('409 duplicate'),
    );

    await retryCommand.action!(context, '');

    expect(context.ui.addItem).toHaveBeenCalledWith(
      expect.objectContaining({
        type: MessageType.ERROR,
        text: expect.stringContaining('409 duplicate'),
      }),
    );
  });
});

/**
 * @license
 * Copyright 2026 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import { langvisMessagesToItems, langvisMessagesToRecord } from './messages.js';
import type { LangvisMessage } from './types.js';

const msg = (m: Partial<LangvisMessage> & { id: string }): LangvisMessage => ({
  role: 'assistant',
  content: 'answer',
  createdAt: '2026-12-12T00:00:00.000Z',
  ...m,
});

describe('langvis 消息快照 → 历史项', () => {
  it('空内容跳过；中断/失败的回答后补可重试提示，完成/取消/在途不补', () => {
    const items = langvisMessagesToItems([
      msg({ id: 'u1', role: 'user', content: 'q1' }),
      msg({ id: 'a1', status: 'interrupted', partial: true }),
      msg({ id: 'u2', role: 'user', content: 'q2' }),
      msg({ id: 'a2', status: 'failed' }),
      msg({ id: 'u3', role: 'user', content: 'q3' }),
      msg({ id: 'a3', status: 'completed' }),
      msg({ id: 'a4', status: 'cancelled', content: 'Cancelled by user' }),
      msg({ id: 'a5', status: 'running', content: '' }),
    ]);
    expect(items.map((i) => [i.type, i.id, i.text])).toEqual([
      ['user', 'u1', 'q1'],
      ['gemini', 'a1', 'answer'],
      ['info', 'a1', '⚠️ 生成中断（上游断流或服务实例退出）—— /retry 重试'],
      ['user', 'u2', 'q2'],
      ['gemini', 'a2', 'answer'],
      ['info', 'a2', '❌ 生成失败 —— /retry 重试'],
      ['user', 'u3', 'q3'],
      ['gemini', 'a3', 'answer'],
      ['gemini', 'a4', 'Cancelled by user'],
    ]);
  });

  it('会话记录形态：提示行带独立 id（消息 id + :notice），气泡保留原 id/时间', () => {
    const record = langvisMessagesToRecord([
      msg({ id: 'u1', role: 'user', content: 'q1' }),
      msg({ id: 'a1', status: 'interrupted' }),
    ]);
    expect(record).toEqual([
      {
        id: 'u1',
        timestamp: '2026-12-12T00:00:00.000Z',
        type: 'user',
        content: [{ text: 'q1' }],
      },
      {
        id: 'a1',
        timestamp: '2026-12-12T00:00:00.000Z',
        type: 'gemini',
        content: [{ text: 'answer' }],
      },
      {
        id: 'a1:notice',
        timestamp: '2026-12-12T00:00:00.000Z',
        type: 'info',
        content: [
          { text: '⚠️ 生成中断（上游断流或服务实例退出）—— /retry 重试' },
        ],
      },
    ]);
  });
});

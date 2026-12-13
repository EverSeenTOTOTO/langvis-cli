/**
 * @license
 * Copyright 2026 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

// langvis 消息快照 → 终端历史的纯函数（启动恢复 / /resume / resync 重画共用一套规则）。

import type { ConversationRecord } from '../services/chatRecordingTypes.js';
import type { LangvisMessage } from './types.js';

/** 终态非完成的 assistant 气泡 → 紧随其后的提示行；不需要提示 → undefined。 */
export function langvisTurnNotice(message: LangvisMessage): string | undefined {
  if (message.role === 'user') return undefined;
  switch (message.status) {
    case 'interrupted':
      return '⚠️ 生成中断（上游断流或服务实例退出）—— /retry 重试';
    case 'failed':
      return '❌ 生成失败 —— /retry 重试';
    case 'cancelled':
      return undefined;
    default:
      return undefined;
  }
}

export interface LangvisHistoryItem {
  /** 'user' | 'gemini' 原样对应 UI 的 MessageType；'info' 是我们补的提示行。 */
  type: 'user' | 'gemini' | 'info';
  text: string;
  /** 对话气泡带消息 id/时间；提示行带它所属的那条消息的 id（resume 记录需要）。 */
  id?: string;
  timestamp?: string;
}

const isString = (value: unknown): value is string => typeof value === 'string';

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null
    ? // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion
      (value as Record<string, unknown>)
    : undefined;
}

/** resync 事件载荷里的快照形状校验（事件 data 是 unknown）。 */
export function isLangvisMessageArray(
  value: unknown,
): value is LangvisMessage[] {
  if (!Array.isArray(value)) return false;
  return value.every((m) => {
    const r = asRecord(m);
    return (
      r !== undefined &&
      isString(r['id']) &&
      isString(r['role']) &&
      isString(r['content']) &&
      isString(r['createdAt'])
    );
  });
}

/** 快照 → 会话记录消息（启动恢复 / /resume 重放用），规则同上。 */
export function langvisMessagesToRecord(
  messages: LangvisMessage[],
): ConversationRecord['messages'] {
  const out: ConversationRecord['messages'] = [];
  for (const item of langvisMessagesToItems(messages)) {
    const base = { id: item.id ?? '', timestamp: item.timestamp ?? '' };
    out.push(
      item.type === 'info'
        ? {
            ...base,
            id: `${item.id ?? ''}:notice`,
            type: 'info',
            content: [{ text: item.text }],
          }
        : { ...base, type: item.type, content: [{ text: item.text }] },
    );
  }
  return out;
}

/** 快照气泡 → 历史项序列：空内容跳过；中断/失败的回答后补一行可重试提示。 */
export function langvisMessagesToItems(
  messages: LangvisMessage[],
): LangvisHistoryItem[] {
  const items: LangvisHistoryItem[] = [];
  for (const m of messages) {
    if (!m.content.trim()) continue;
    items.push({
      type: m.role === 'user' ? 'user' : 'gemini',
      text: m.content,
      id: m.id,
      timestamp: m.createdAt,
    });
    const notice = langvisTurnNotice(m);
    if (notice) {
      items.push({
        type: 'info',
        text: notice,
        id: m.id,
        timestamp: m.createdAt,
      });
    }
  }
  return items;
}

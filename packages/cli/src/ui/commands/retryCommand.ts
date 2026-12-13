/**
 * @license
 * Copyright 2026 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  coreEvents,
  getLangvisConversationId,
  langvisClient,
  type LangvisMessage,
} from '@google/gemini-cli-core';
import {
  type CommandContext,
  CommandKind,
  type SlashCommand,
} from './types.js';
import { MessageType } from '../types.js';

// 只有会话的**最新**轮次可重试（新 attempt 追加在日志末尾，旧轮次原地重试会把它排到后面的轮次之后）：
// 末条必须是 interrupted/failed 收尾的回答；末条是 user 消息说明已有更新的轮次在途/排队。
export function lastRetryableTurn(
  messages: LangvisMessage[],
): { turnId: string; status: string } | undefined {
  const last = messages.at(-1);
  if (
    !last ||
    last.role === 'user' ||
    (last.status !== 'interrupted' && last.status !== 'failed')
  ) {
    return undefined;
  }
  const anchor = messages.findLast((m) => m.role === 'user');
  return anchor ? { turnId: anchor.id, status: last.status } : undefined;
}

export const retryCommand: SlashCommand = {
  name: 'retry',
  description: 'Retry the last turn that was interrupted or failed',
  kind: CommandKind.BUILT_IN,
  autoExecute: true,
  action: async (context: CommandContext): Promise<void> => {
    const conversationId = getLangvisConversationId();
    if (!conversationId) {
      context.ui.addItem({
        type: MessageType.ERROR,
        text: 'No conversation bound — start a chat first.',
      });
      return;
    }

    let turn: { turnId: string; status: string } | undefined;
    try {
      const { messages } = await langvisClient.getMessages(conversationId);
      turn = lastRetryableTurn(messages);
    } catch (error) {
      context.ui.addItem({
        type: MessageType.ERROR,
        text: `Failed to load messages: ${error instanceof Error ? error.message : String(error)}`,
      });
      return;
    }
    if (!turn) {
      context.ui.addItem({
        type: MessageType.INFO,
        text: 'Nothing to retry — the last turn completed, was cancelled, or is still in progress.',
      });
      return;
    }

    try {
      const result = await langvisClient.retry(conversationId, turn.turnId);
      coreEvents.emitFeedback(
        'info',
        `↻ Retrying (${turn.status}, attempt ${result.attempt})…`,
      );
    } catch (error) {
      context.ui.addItem({
        type: MessageType.ERROR,
        text: `Retry failed: ${error instanceof Error ? error.message : String(error)}`,
      });
    }
  },
};

/**
 * @license
 * Copyright 2025 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  langvisClient,
  setLangvisConversation,
  fetchAndCacheLangvisModels,
  fetchAndCacheLangvisSkills,
  setLangvisConversationRecord,
  LangvisNotLoggedInError,
  langvisMessagesToRecord,
  type ResumedSessionData,
} from '@google/gemini-cli-core';

import type { LoadedSettings } from '../config/settings.js';
import { defaultApprovalConfig } from '../utils/langvisDefaults.js';

// ─── langvis：后端会话校验 + cwd 会话绑定 ───

/**
 * 校验 langvis 登录（cookies.json 或 LANGVIS_EMAIL/PASSWORD 兜底），
 * 然后把当前 cwd 绑定到一个 conversation（复用该 workspace 最新会话，否则新建）。
 * 复用已有会话时附带 ResumedSessionData——UI 启动自动重放历史。
 */
export async function initializeLangvis(settings?: LoadedSettings): Promise<{
  conversationId: string;
  resumed?: ResumedSessionData;
}> {
  try {
    await langvisClient.requireSession();
  } catch (e) {
    if (!(e instanceof LangvisNotLoggedInError)) throw e;
    const email = process.env['LANGVIS_EMAIL'];
    const password = process.env['LANGVIS_PASSWORD'];
    if (!email || !password) {
      throw new LangvisNotLoggedInError();
    }
    await langvisClient.signIn(email, password);
  }

  const cwd = process.cwd();
  const { conversations } =
    await langvisClient.listConversationsByWorkspace(cwd);
  // 新会话用占位名——首条消息后自动改为消息摘要（会话列表可读性）
  const existing = conversations[0];
  const conversation =
    existing ??
    (await langvisClient.createConversation(
      'New chat',
      cwd,
      settings ? defaultApprovalConfig(settings) : undefined,
    ));
  setLangvisConversation(conversation.id);
  setLangvisConversationRecord(conversation);
  // 预热模型定义集与 skills——必须 await：Config 构造时快照 getLangvisModelDefinitions()，
  // 缓存未就绪则 /model 对话框只剩 Manual 且永不刷新。并行化把串行两次往返压为一次。
  await Promise.all([
    fetchAndCacheLangvisModels(),
    fetchAndCacheLangvisSkills(),
  ]);

  // 复用已有会话：拉取历史构造 ResumedSessionData，UI 挂载后自动重放
  let resumed: ResumedSessionData | undefined;
  if (existing) {
    const { messages } = await langvisClient.getMessages(conversation.id);
    resumed = {
      filePath: conversation.id,
      conversation: {
        sessionId: conversation.id,
        projectHash: '',
        startTime: conversation.createdAt,
        lastUpdated: conversation.createdAt,
        messages: langvisMessagesToRecord(messages),
      },
    };
  }
  return { conversationId: conversation.id, resumed };
}

/**
 * @license
 * Copyright 2025 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  uiTelemetryService,
  resetBrowserSession,
  langvisClient,
  setLangvisConversation,
  setLangvisConversationRecord,
} from '@google/gemini-cli-core';
import { CommandKind, type SlashCommand } from './types.js';
import { randomUUID } from 'node:crypto';
import { defaultApprovalConfig } from '../../utils/langvisDefaults.js';

export const clearCommand: SlashCommand = {
  name: 'clear',
  altNames: ['new'],
  description: 'Clear the screen and start a new session',
  kind: CommandKind.BUILT_IN,
  autoExecute: true,
  action: async (context, _args) => {
    const geminiClient = context.services.agentContext?.geminiClient;
    const config = context.services.agentContext?.config;

    // Reset user steering hints
    config?.injectionService.clear();

    // Start a new conversation recording with a new session ID
    // We MUST do this before calling resetChat() so the new ChatRecordingService
    // initialized by GeminiChat picks up the new session ID.
    let newSessionId: string | undefined;
    if (config) {
      newSessionId = randomUUID();
      config.resetNewSessionState(newSessionId);
    }

    if (geminiClient) {
      context.ui.setDebugMessage('Clearing terminal and resetting chat.');

      // Close persistent browser sessions before resetting chat
      // (langvis 壳中为同步 no-op，无 Promise 可 await)
      resetBrowserSession();

      // If resetChat fails, the exception will propagate and halt the command,
      // which is the correct behavior to signal a failure to the user.
      await geminiClient.resetChat();
    } else {
      context.ui.setDebugMessage('Clearing terminal.');
    }

    // langvis：清屏必须换绑新 conversation——否则下一条消息仍发往旧会话
    const conversation = await langvisClient.createConversation(
      'New chat',
      process.cwd(),
      defaultApprovalConfig(context.services.settings),
    );
    setLangvisConversation(conversation.id);
    setLangvisConversationRecord(conversation);
    config?.setSessionId(conversation.id);

    uiTelemetryService.clear(newSessionId);
    context.ui.clear();
  },
};

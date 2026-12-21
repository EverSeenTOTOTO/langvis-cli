/**
 * @license
 * Copyright 2025 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import {} from '@google/gemini-cli-core';
import {
  type CommandContext,
  CommandKind,
  type SlashCommand,
} from './types.js';
import { MessageType } from '../types.js';

const setModelCommand: SlashCommand = {
  name: 'set',
  description:
    'Set the model to use. Usage: /model set <model-name> [--persist]',
  kind: CommandKind.BUILT_IN,
  autoExecute: false,
  action: async (context: CommandContext, args: string) => {
    const parts = args.trim().split(/\s+/).filter(Boolean);
    const persist = parts.includes('--persist');
    const nonFlagParts = parts.filter((part) => part !== '--persist');

    if (nonFlagParts.length === 0) {
      context.ui.addItem({
        type: MessageType.ERROR,
        text: 'Usage: /model set <model-name> [--persist]',
      });
      return;
    }

    const modelName = nonFlagParts[0];

    if (context.services.agentContext?.config) {
      const config = context.services.agentContext.config;
      context.ui.addItem({
        type: MessageType.INFO,
        text: `Switching to ${modelName}…`,
      });
      try {
        await config.setModel(modelName, !persist);
        context.ui.addItem({
          type: MessageType.INFO,
          text: `Model set to ${modelName}${persist ? ' (persisted)' : ''}`,
        });
      } catch (e) {
        context.ui.addItem({
          type: MessageType.ERROR,
          text: `Model switch failed: ${
            e instanceof Error ? e.message : String(e)
          }`,
        });
      }
    }
  },
};

const manageModelCommand: SlashCommand = {
  name: 'manage',
  description: 'Opens a dialog to configure the model',
  kind: CommandKind.BUILT_IN,
  autoExecute: true,
  action: async () => ({ type: 'dialog', dialog: 'model' }),
};

export const modelCommand: SlashCommand = {
  name: 'model',
  description: 'Manage model configuration',
  kind: CommandKind.BUILT_IN,
  autoExecute: false,
  subCommands: [manageModelCommand, setModelCommand],
  action: async (context: CommandContext, args: string) => {
    if (args.trim().length > 0) {
      return setModelCommand.action?.(context, args);
    }
    return manageModelCommand.action?.(context, args);
  },
};

/**
 * @license
 * Copyright 2025 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import type { DiffStat } from '../tools/tools.js';

export type SerializableConfirmationDetails =
  | {
      type: 'sandbox_expansion';
      title: string;
      command: string;
      rootCommand: string;
      systemMessage?: string;
    }
  | {
      type: 'info';
      title: string;
      systemMessage?: string;
      prompt: string;
      urls?: string[];
    }
  | {
      type: 'edit';
      title: string;
      systemMessage?: string;
      fileName: string;
      filePath: string;
      fileDiff: string;
      originalContent: string | null;
      newContent: string;
      isModifying?: boolean;
      diffStat?: DiffStat;
      isBuildFile?: boolean;
    }
  | {
      type: 'exec';
      title: string;
      systemMessage?: string;
      command: string;
      rootCommand: string;
      rootCommands: string[];
      commands?: string[];
      untrustedFlags?: string[];
      modifiedBuildFiles?: string[];
    }
  | {
      type: 'mcp';
      title: string;
      systemMessage?: string;
      serverName: string;
      toolName: string;
      toolDisplayName: string;
      toolArgs?: Record<string, unknown>;
      toolDescription?: string;
      toolParameterSchema?: unknown;
    }
  | {
      type: 'ask_user';
      title: string;
      systemMessage?: string;
      questions: Question[];
    }
  | {
      type: 'exit_plan_mode';
      title: string;
      systemMessage?: string;
      planPath: string;
    };

export interface QuestionOption {
  label: string;
  description: string;
}

export enum QuestionType {
  CHOICE = 'choice',
  TEXT = 'text',
  YESNO = 'yesno',
}

export interface Question {
  question: string;
  header: string;
  /** Question type: 'choice' renders selectable options, 'text' renders free-form input, 'yesno' renders a Yes/No choice with an optional 'Other' feedback field. */
  type: QuestionType;
  /** Selectable choices. REQUIRED when type='choice'. IGNORED for 'text' and 'yesno'. */
  options?: QuestionOption[];
  /** Allow multiple selections. Only applies when type='choice'. */
  multiSelect?: boolean;
  /** Placeholder hint text. For type='text', shown in the input field. For type='choice' and 'yesno', shown in the 'Other' custom input. */
  placeholder?: string;
  /** Allow the question to consume more vertical space instead of being strictly capped. */
  unconstrainedHeight?: boolean;
}

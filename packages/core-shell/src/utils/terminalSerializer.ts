/**
 * @license
 * Copyright 2026 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

// 摘自 core/utils/terminalSerializer.ts。PTY 序列化（@xterm/headless）已随本地 shell
// 执行一起删除，只留输出形状：工具产出的 ANSI 行仍是界面渲染 tool_call 的数据模型。

export interface AnsiToken {
  text: string;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  dim: boolean;
  inverse: boolean;
  isUninitialized: boolean;
  fg: string;
  bg: string;
}

export type AnsiLine = AnsiToken[];

export type AnsiOutput = AnsiLine[];

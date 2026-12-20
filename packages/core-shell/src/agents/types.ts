/**
 * @license
 * Copyright 2025 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

// 子 agent 的定义与调度都在 langvis 后端；这里只留 TUI 渲染子代理进度所需的形状。

/**
 * Describes the possible termination modes for an agent.
 */
export enum AgentTerminateMode {
  ERROR = 'ERROR',
  TIMEOUT = 'TIMEOUT',
  GOAL = 'GOAL',
  MAX_TURNS = 'MAX_TURNS',
  ABORTED = 'ABORTED',
  ERROR_NO_COMPLETE_TASK_CALL = 'ERROR_NO_COMPLETE_TASK_CALL',
}

export enum SubagentState {
  RUNNING = 'running',
  COMPLETED = 'completed',
  ERROR = 'error',
  CANCELLED = 'cancelled',
}

export interface SubagentActivityItem {
  id: string;
  type: 'thought' | 'tool_call';
  content: string;
  displayName?: string;
  description?: string;
  args?: string;
  status: SubagentState;
}

export interface SubagentProgress {
  isSubagentProgress: true;
  agentName: string;
  recentActivity: SubagentActivityItem[];
  state?: SubagentState;
  result?: string;
  terminateReason?: AgentTerminateMode;
}

export function isSubagentProgress(obj: unknown): obj is SubagentProgress {
  return (
    typeof obj === 'object' &&
    obj !== null &&
    'isSubagentProgress' in obj &&
    obj.isSubagentProgress === true
  );
}

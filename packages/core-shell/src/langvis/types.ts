/**
 * @license
 * Copyright 2025 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

// langvis 后端的传输契约（镜像主仓 src/shared/types/{events,entities}.ts 子集）。

export type RunEvent =
  | { type: 'start' }
  | { type: 'text_chunk'; content: string }
  | { type: 'thought'; content: string }
  | {
      type: 'tool_call';
      callId: string;
      toolName: string;
      toolArgs: Record<string, unknown>;
    }
  | { type: 'tool_progress'; callId: string; data: unknown }
  | { type: 'tool_result'; callId: string; toolName: string; output: unknown }
  | {
      type: 'tool_error';
      callId: string;
      toolName: string;
      error: string;
      code?: string;
    }
  | { type: 'final' }
  | { type: 'cancelled'; reason: string }
  /** 基础设施中断（上游断流/实例挂掉）：终态，可 /retry。 */
  | { type: 'interrupted'; reason: string }
  | { type: 'error'; error: string; code?: string }
  | { type: 'audio'; filePath: string; voice?: string }
  | { type: 'loop_usage'; used: number; total: number }
  /** 上游瞬时失败的透明重试信号（非终态）：这次请求尚无产出，传输层正退避重发。 */
  | {
      type: 'upstream_retry';
      attempt: number;
      max: number;
      code: string;
      delayMs: number;
    }
  /** 视图刚被一条 summary 行替换（历史太大 / 本轮太长）；历史不受影响。 */
  | {
      type: 'context_compacted';
      scope: 'conversation' | 'turn';
      beforeTokens: number;
      afterTokens: number;
    };

/** seq = 事件在作业流上的位置（单调）；客户端回传最后处理到的一条作续传游标。 */
export type EnrichedEvent = RunEvent & {
  runId: string;
  at: number;
  seq?: string;
};

export type LangvisJobStatus =
  | 'pending'
  | 'running'
  | 'completed'
  | 'failed'
  | 'interrupted'
  | 'cancelled';

export interface LangvisJob {
  jobId: string;
  turnId: string;
  status: LangvisJobStatus;
  attempt: number;
  owner: string | null;
}

/** 续传游标：已处理到该作业流的 seq（含）；重连回传，服务端从其后补发。 */
export interface StreamCursor {
  jobId: string;
  seq: string;
}

export type StreamFrame =
  | { type: 'connected' }
  | {
      type: 'job';
      jobId: string;
      turnId: string;
      status: LangvisJobStatus;
      attempt: number;
      reason?: string;
    }
  | {
      type: 'run_events';
      messageId: string;
      runId: string;
      events: EnrichedEvent[];
    }
  | { type: 'queued'; content: string; assistantMessageId: string }
  /** 游标失效（流被裁剪/过期）：以消息快照为准重画，在途作业随后从头回放。 */
  | { type: 'resync'; reason: string }
  /** 服务端回收空闲连接：不再自动重连，转低频轮询；有作业或要发消息时再挂流。 */
  | { type: 'idle_close' }
  /** runUsage：最近一个作业运行的用量（含子运行）——只有终态后的那一帧非空；连接首帧为 null。 */
  | {
      type: 'conversation_usage';
      used: number;
      total: number;
      runUsage?: RunUsage | null;
    }
  | { type: 'loop_usage'; runId: string; used: number; total: number };

/** 一轮的 token 用量：服务商回报优先，估算兜底（source 标明）。 */
export interface RunUsage {
  promptTokens: number;
  completionTokens: number;
  cachedTokens: number | null;
  estPromptTokens: number;
  estCompletionTokens: number;
  source: 'provider' | 'estimate' | 'mixed' | 'none';
}

/** 帧里的 runUsage 是 unknown 到这里才认：带 promptTokens 与 source 的对象才算。 */
export const isRunUsage = (value: unknown): value is RunUsage =>
  typeof value === 'object' &&
  value !== null &&
  'promptTokens' in value &&
  'source' in value;

export interface LangvisConversation {
  id: string;
  name: string;
  config: Record<string, unknown>;
  workspacePath?: string | null;
  createdAt: string;
  /** workspace 列表端点附加的统计。 */
  messageCount?: number;
  lastUserMessage?: string | null;
}

export interface LangvisMessage {
  id: string;
  role: string;
  content: string;
  createdAt: string;
  /** assistant 气泡：attempt 终态；user 气泡：仅在 turn 在途（pending/running）时带。 */
  status?: string;
  /** assistant 气泡由半截文本构成（生成被中断/失败/取消）。 */
  partial?: boolean;
}

export interface LangvisSkill {
  id: string;
  name: string;
  description: string;
}

export interface LangvisModel {
  id: string;
  name?: string;
  provider?: string;
}

/** rewind 点 = user 消息（turn 锚点）；messageId=user 消息 id。 */
export interface LangvisTurn {
  messageId: string;
  createdAt: string;
  userPreview: string;
}

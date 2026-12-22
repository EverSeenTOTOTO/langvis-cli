/**
 * @license
 * Copyright 2025 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

// langvis 的 AgentProtocol 实现：SSE run_events 增量 → AgentEvent 翻译。
// 导出名 LegacyAgentProtocol（AppContainer.tsx 以此名消费，零改动）。

import { randomUUID } from 'node:crypto';
import { debugLogger } from '../utils/debugLogger.js';
import type {
  AgentEvent,
  AgentProtocol,
  AgentSend,
  Unsubscribe,
} from '../agent/types.js';
import { LangvisClient } from './client.js';
import { getLangvisConversationRecord } from './models.js';
import { LangvisSSE, type LangvisSSEHandlers } from './sse.js';
import type {
  EnrichedEvent,
  LangvisConversation,
  LangvisJob,
  LangvisMessage,
  StreamCursor,
  StreamFrame,
} from './types.js';

const TERMINAL_EVENTS = new Set(['final', 'cancelled', 'error', 'interrupted']);
/** 空闲轮询节律：服务端回收了连接之后，按此间隔查"有没有在途作业"。 */
const IDLE_POLL_MS = 20_000;

/** 会话需要的后端面——收窄成接口，测试注入假实现（LangvisClient 结构上满足）。 */
export interface LangvisSessionBackend {
  authedFetch(path: string, init?: RequestInit): Promise<Response>;
  getMessages(conversationId: string): Promise<{ messages: LangvisMessage[] }>;
  startChat(
    conversationId: string,
    content: string,
    clientRequestId?: string,
  ): Promise<{ success: boolean; messageId: string; jobId: string }>;
  cancel(conversationId: string): Promise<void>;
  /** requestId = 表单请求的 id：子 agent 上报的请求靠它把答案送回发起提问的那个子 run。 */
  submitHumanInput(
    runId: string,
    data: Record<string, unknown>,
    requestId?: string,
  ): Promise<void>;
  cancelHumanInput(runId: string, requestId?: string): Promise<void>;
  updateConversation(conversation: LangvisConversation): Promise<void>;
  getActiveJob(conversationId: string): Promise<LangvisJob | null>;
}

/** SSE 长连的最小面（测试用假实现直接驱动帧）。 */
export interface LangvisSSELike {
  start(): void;
  stop(): void;
}

export type LangvisSSEFactory = (
  handlers: LangvisSSEHandlers,
) => LangvisSSELike;

export const langvisClient = new LangvisClient();

// ─── conversation 绑定（装配层在登录后设置） ───

let conversationId: string | undefined;

export function setLangvisConversation(id: string): void {
  if (conversationId === id) return;
  conversationId = id;
  // UI 订阅回调随会话迁移：LegacyAgentProtocol 是 UI 全期单例（AppContainer 只在
  // mount 时 subscribe 一次），而 dispose 会清 listeners——不迁移的话 /clear 换新
  // 会话后，新 session 零听众，run 事件全部静默丢失（消息发出、回复永不出）。
  pendingListeners = session?.detachListeners() ?? [];
  session?.dispose();
  session = undefined;
}

export function getLangvisConversationId(): string | undefined {
  return conversationId;
}

// ─── 会话：单 conversation 的 SSE 长连 + 事件分发 ───

type Listener = (event: AgentEvent) => void;

export class LangvisSession {
  private readonly listeners = new Set<Listener>();
  private readonly trajectory: AgentEvent[] = [];
  private sse: LangvisSSELike | undefined;
  private eventSeq = 0;
  private disposed = false;
  private opened = false;
  /** 首次 connected 的就绪承诺；首连失败即作废，下次 ensureStarted 重新等（SSE 自身仍在退避重连）。 */
  private ready:
    | {
        promise: Promise<void>;
        resolve: () => void;
        reject: (err: Error) => void;
      }
    | undefined;
  /** 续传游标：最近一条已下发事件在作业流上的位置；重连回传，服务端从其后补发。 */
  private cursor: StreamCursor | undefined;
  /** 快照重画期间到达的帧先攒着——快照必须先于在途回放落到 UI。 */
  private paused = false;
  private readonly pausedFrames: StreamFrame[] = [];
  /** 服务端回收了空闲连接：SSE 已断，靠定时轮询探作业；下次 ensureStarted 重新挂流。 */
  private idleClosed = false;
  private idleTimer: ReturnType<typeof setTimeout> | undefined;
  // response_user 不作为工具展示（正文已由 text_chunk 流出）——按 callId 静默其全部事件
  private readonly silencedCalls = new Set<string>();
  // bash 流式输出的尾部窗口（callId → 最近输出），tool_update 经 progressMessage 喂 UI
  private readonly liveOutput = new Map<string, string>();
  private readonly announcedChildren = new Set<string>();
  private subagentParent: string | undefined;
  // 子 agent 聚合：childRunId → {parentCallId, brief, activities[], state, result}
  // 展示走虚拟 callId（父#child）+ _meta.subagentProgress 对象（SubagentGroupDisplay 现成渲染）
  private readonly children = new Map<
    string,
    {
      parentCallId: string;
      brief: string;
      activities: Array<{
        id: string;
        type: 'thought' | 'tool_call';
        content: string;
        displayName?: string;
        status: string;
      }>;
      state?: 'running' | 'completed' | 'error' | 'cancelled';
      result?: string;
    }
  >();

  constructor(
    private readonly conversationId: string,
    private readonly client: LangvisSessionBackend = langvisClient,
    private readonly createSse: LangvisSSEFactory = (handlers) =>
      new LangvisSSE(
        this.client,
        this.conversationId,
        handlers,
        () => this.cursor,
      ),
  ) {}

  /** 幂等启动；首次 connected 帧到达即 resolve（此后调用直接 resolve）。
   *  空闲回收过的话在此重新挂流（发消息、或轮询发现作业时都会走到这里）。 */
  ensureStarted(): Promise<void> {
    if (this.idleClosed) {
      this.idleClosed = false;
      clearTimeout(this.idleTimer);
      this.idleTimer = undefined;
      this.sse = undefined;
      this.opened = false;
      this.ready = undefined;
    }
    if (!this.sse) {
      if (!this.conversationId) {
        return Promise.reject(new Error('langvis: conversation not bound'));
      }
      this.opened = false;
      this.sse = this.createSse({
        onIdleClose: () => this.beginIdlePolling(),
        onOpen: () => {
          if (this.opened) return; // 重连不再重复 initialize
          this.opened = true;
          this.emit({
            id: this.nextId(),
            streamId: 'session',
            timestamp: new Date().toISOString(),
            type: 'initialize',
            sessionId: this.conversationId,
            workspace: process.cwd(),
            agentId: 'langvis',
          });
          this.ready?.resolve();
          this.ready = undefined;
        },
        onFrame: (frame) => this.handleFrame(frame),
        onClose: (err) => {
          if (!this.opened) {
            this.ready?.reject(
              err ?? new Error('langvis sse closed before connect'),
            );
            this.ready = undefined;
            return;
          }
          if (this.disposed) return;
          this.emit({
            id: this.nextId(),
            streamId: 'session',
            timestamp: new Date().toISOString(),
            type: 'error',
            status: 'UNAVAILABLE',
            message: `langvis stream lost: ${err?.message ?? 'closed'} (auto-reconnecting)`,
            fatal: false,
          });
        },
      });
      this.sse.start();
    }
    if (this.opened) return Promise.resolve();
    this.ready ??= this.newReady();
    return this.ready.promise;
  }

  private newReady(): NonNullable<LangvisSession['ready']> {
    let resolve!: () => void;
    let reject!: (err: Error) => void;
    const promise = new Promise<void>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    // 防 unhandled rejection：订阅早于 send 的场景下就绪承诺可能无人 await
    // （挂在派生承诺上——就绪承诺本身仍要能被拒绝）
    promise.catch(() => {});
    return { promise, resolve, reject };
  }

  subscribe(cb: Listener): Unsubscribe {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
      // 回调可能已随会话切换迁移到新 session（见 setLangvisConversation），一并摘除
      if (session && session !== this) session.listeners.delete(cb);
    };
  }

  /** 会话切换前快照订阅回调，供新 session 继承（见 setLangvisConversation）。 */
  detachListeners(): Listener[] {
    return [...this.listeners];
  }

  get events(): readonly AgentEvent[] {
    return this.trajectory;
  }

  async send(payload: AgentSend): Promise<{ streamId: string | null }> {
    await this.ensureStarted();
    if (payload.elicitations) {
      // AskUser 回复：requestId 是 callId，runId 在 _meta 里
      for (const e of payload.elicitations) {
        const meta =
          typeof e._meta === 'object' && e._meta !== null
            ? e._meta
            : typeof payload._meta === 'object' && payload._meta !== null
              ? payload._meta
              : undefined;
        const runId = (meta as { runId?: unknown } | undefined)?.['runId'];
        if (typeof runId !== 'string') {
          debugLogger.warn('elicitation missing runId', e.requestId);
          continue;
        }
        // 放弃表单走取消：服务端把它当"用户拒绝"，而不是一份空答案。
        if (e.action === 'accept') {
          await this.client.submitHumanInput(runId, e.content, e.requestId);
        } else {
          await this.client.cancelHumanInput(runId, e.requestId);
        }
      }
      return { streamId: null };
    }
    if (payload.message) {
      const text = payload.message.content
        .filter((p) => p.type === 'text')
        .map((p) => (p as { text: string }).text)
        .join('\n');
      // clientRequestId = 本次提交的幂等键：网络层重发同键不会重复入队
      const { messageId } = await this.client.startChat(
        this.conversationId,
        text,
        randomUUID(),
      );
      this.maybeRenameConversation(text);
      return { streamId: messageId };
    }
    if (payload.action) {
      debugLogger.warn('langvis action send not supported', payload.action);
      return { streamId: null };
    }
    // update（模型/配置切换）暂不下发——Phase 2 接 config 端点
    return { streamId: null };
  }

  async abort(): Promise<void> {
    // 取消是 best-effort：run 已结束/会话已释放时服务器 404 SESSION_NOT_FOUND
    // 正是想要的终态——吞掉防未捕获拒绝击穿 CLI（fire-and-forget 调用方居多）。
    await this.client.cancel(this.conversationId).catch((e: unknown) => {
      debugLogger.warn('langvis cancel failed (best-effort)', e);
    });
  }

  /** 占位名会话在首条消息后改为消息摘要（fire-and-forget，失败静默）。 */
  private maybeRenameConversation(text: string): void {
    const conversation = getLangvisConversationRecord();
    if (!conversation || conversation.name !== 'New chat') return;
    const name = text.trim().slice(0, 50) || 'New chat';
    conversation.name = name;
    void this.client
      .updateConversation(conversation)
      .catch((e: unknown) =>
        debugLogger.warn('failed renaming conversation', e),
      );
  }

  dispose(): void {
    this.disposed = true;
    clearTimeout(this.idleTimer);
    this.sse?.stop();
    this.listeners.clear();
  }

  // ─── 帧翻译 ───

  handleFrame(frame: StreamFrame): void {
    if (this.paused) {
      this.pausedFrames.push(frame);
      return;
    }
    if (frame.type === 'run_events') {
      // 游标随下发推进：seq 是作业流条目 id（单调），重连时回传；终态已送达即作废
      // （流只在在途期间有意义——留着旧游标重连只会撞上过期流、触发一次多余的重画）
      const last = frame.events.at(-1);
      if (last?.seq !== undefined) {
        this.cursor = { jobId: frame.runId, seq: last.seq };
      }
      for (const ev of frame.events) {
        for (const agentEvent of this.translate(ev, frame.messageId)) {
          this.emit(agentEvent);
        }
      }
      if (frame.events.some((ev) => TERMINAL_EVENTS.has(ev.type))) {
        this.cursor = undefined;
      }
      return;
    }
    if (frame.type === 'job') {
      // 挂上时/新作业开始时告知在途作业（排队中，或在别的实例上跑）——UI 据此进入 Responding
      this.emit({
        id: this.nextId(),
        streamId: frame.jobId,
        timestamp: new Date().toISOString(),
        type: 'custom',
        kind: 'job',
        data: {
          jobId: frame.jobId,
          turnId: frame.turnId,
          status: frame.status,
          attempt: frame.attempt,
          ...(frame.reason ? { reason: frame.reason } : {}),
        },
      });
      return;
    }
    if (frame.type === 'resync') {
      void this.resync(frame.reason);
      return;
    }
    if (frame.type === 'loop_usage') {
      // 上下文用量走 custom，不借上游的 usage 事件——那是"每次请求的 token"语义，借道会污染上游的统计
      this.emit({
        id: this.nextId(),
        streamId: frame.runId,
        timestamp: new Date().toISOString(),
        type: 'custom',
        kind: 'loop_usage',
        data: { used: frame.used, total: frame.total },
      });
    }
    if (frame.type === 'conversation_usage') {
      // 会话级上下文用量——custom 事件下发（used/total，UI 状态栏消费）
      this.emit({
        id: this.nextId(),
        streamId: 'session',
        timestamp: new Date().toISOString(),
        type: 'custom',
        kind: 'conversation_usage',
        // runUsage 只在终态后那一帧非空；透传给状态行的本轮用量行。
        data: {
          used: frame.used,
          total: frame.total,
          ...(frame.runUsage && { runUsage: frame.runUsage }),
        },
      });
    }
    if (frame.type === 'queued') {
      // steering：活跃 run 期间到达的消息已持久化排队——UI 加 queued 条目
      this.emit({
        id: this.nextId(),
        streamId: 'session',
        timestamp: new Date().toISOString(),
        type: 'custom',
        kind: 'queued',
        data: { content: frame.content },
      });
    }
  }

  /** 空闲回收后：不再持有长连，低频轮询活跃作业；一旦有作业（或本端要发消息）重新挂流。 */
  private beginIdlePolling(): void {
    this.idleClosed = true;
    this.opened = false;
    this.scheduleIdlePoll();
  }

  private scheduleIdlePoll(): void {
    if (this.disposed || this.idleTimer) return;
    this.idleTimer = setTimeout(() => {
      this.idleTimer = undefined;
      void this.pollActiveJob();
    }, IDLE_POLL_MS);
    this.idleTimer.unref?.();
  }

  private async pollActiveJob(): Promise<void> {
    if (this.disposed || !this.idleClosed) return;
    try {
      if (await this.client.getActiveJob(this.conversationId)) {
        await this.ensureStarted();
        return;
      }
    } catch (e) {
      debugLogger.warn('langvis idle poll failed', e);
    }
    this.scheduleIdlePoll();
  }

  /** 游标失效（流被裁剪/过期）：拉消息快照交给 UI 重画；其间到达的帧（在途作业从头回放）压后。 */
  private async resync(reason: string): Promise<void> {
    this.paused = true;
    let messages: LangvisMessage[] = [];
    try {
      ({ messages } = await this.client.getMessages(this.conversationId));
    } catch (e) {
      debugLogger.warn('langvis resync snapshot failed', e);
    }
    this.cursor = undefined;
    this.emit({
      id: this.nextId(),
      streamId: 'session',
      timestamp: new Date().toISOString(),
      type: 'custom',
      kind: 'resync',
      data: { reason, messages },
    });
    this.paused = false;
    for (const f of this.pausedFrames.splice(0)) this.handleFrame(f);
  }

  private translate(ev: EnrichedEvent, streamId: string): AgentEvent[] {
    const ts = new Date(ev.at).toISOString();
    const base = { streamId, timestamp: ts };
    const id = () => this.nextId();

    switch (ev.type) {
      case 'start':
        return [{ ...base, id: id(), type: 'agent_start' }];

      case 'text_chunk':
        return [
          {
            ...base,
            id: id(),
            type: 'message',
            role: 'agent',
            content: [{ type: 'text', text: ev.content }],
          },
        ];

      case 'thought':
        return [
          {
            ...base,
            id: id(),
            type: 'message',
            role: 'agent',
            content: [{ type: 'thought', thought: ev.content }],
          },
        ];

      case 'tool_call':
        if (ev.toolName === 'response_user') {
          this.silencedCalls.add(ev.callId);
          return [];
        }
        if (ev.toolName === 'call_subagents') {
          // 父调用静默——展示由子代理虚拟 callId 承载（childEvents）
          this.silencedCalls.add(ev.callId);
          this.subagentParent = ev.callId;
          return [];
        }
        return [
          {
            ...base,
            id: id(),
            type: 'tool_request',
            requestId: ev.callId,
            name: ev.toolName,
            args: ev.toolArgs,
            display: { name: ev.toolName },
            _meta: {
              legacyState: {
                displayName: ev.toolName,
                description: describeArgs(ev.toolName, ev.toolArgs),
                kind: inferKindFromToolName(ev.toolName),
              },
            },
          },
        ];

      case 'tool_progress': {
        if (this.silencedCalls.has(ev.callId)) return [];
        const d: Record<string, unknown> | undefined =
          typeof ev.data === 'object' && ev.data !== null
            ? // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion
              (ev.data as Record<string, unknown>)
            : undefined;
        // bash 流式输出：{type:'stdout'|'stderr', text} → progressMessage（尾部窗口）
        const streamType = strOf(d?.['type']);
        const streamText = strOf(d?.['text']);
        if (
          (streamType === 'stdout' || streamType === 'stderr') &&
          streamText !== undefined
        ) {
          const text = streamText;
          const prev = this.liveOutput.get(ev.callId) ?? '';
          const merged = (prev + text).slice(-240);
          this.liveOutput.set(ev.callId, merged);
          const lastLine = merged.split('\n').filter(Boolean).pop() ?? merged;
          return [
            {
              ...base,
              id: id(),
              type: 'tool_update',
              requestId: ev.callId,
              _meta: {
                legacyState: {
                  status: 'executing',
                  progressMessage: lastLine,
                },
              },
            },
          ];
        }
        // 子代理负载：启动通报 {childRunId, brief, query} / 事件转发 {childRunId, event}
        const childRunId = (d as { childRunId?: unknown } | undefined)?.[
          'childRunId'
        ];
        if (typeof childRunId === 'string' && this.subagentParent) {
          const forwarded = (d as { event?: unknown } | undefined)?.['event'];
          const child = this.children.get(childRunId);
          const brief = strOf(d?.['brief']);
          if (!child && brief !== undefined) {
            this.children.set(childRunId, {
              parentCallId: this.subagentParent,
              brief: brief.slice(0, 60),
              activities: [],
            });
            return this.childEvents(childRunId, base);
          }
          if (child && forwarded && typeof forwarded === 'object') {
            const fe = forwarded as {
              type?: string;
              content?: string;
              toolName?: string;
              callId?: string;
              toolArgs?: Record<string, unknown>;
              output?: unknown;
              error?: string;
            };
            if (fe.type === 'thought' && typeof fe.content === 'string') {
              child.activities.push({
                id: `${childRunId}:t${child.activities.length}`,
                type: 'thought',
                content: fe.content.slice(0, 160),
                status: 'running',
              });
            } else if (
              fe.type === 'tool_call' &&
              typeof fe.toolName === 'string'
            ) {
              child.activities.push({
                id: fe.callId ?? `${childRunId}:c${child.activities.length}`,
                type: 'tool_call',
                content: JSON.stringify(fe.toolArgs ?? {}).slice(0, 160),
                displayName: fe.toolName,
                status: 'running',
              });
            } else if (
              (fe.type === 'tool_result' || fe.type === 'tool_error') &&
              typeof fe.callId === 'string'
            ) {
              const act = child.activities.find((a) => a.id === fe.callId);
              if (act)
                act.status = fe.type === 'tool_error' ? 'error' : 'completed';
            } else if (
              fe.type === 'text_chunk' &&
              typeof fe.content === 'string'
            ) {
              child.result = (child.result ?? '') + fe.content;
            } else if (fe.type === 'final') {
              child.state = 'completed';
            } else if (fe.type === 'cancelled') {
              child.state = 'cancelled';
            } else if (fe.type === 'error') {
              child.state = 'error';
              child.result = fe.error ?? child.result;
            }
            return this.childEvents(childRunId, base);
          }
          if (child) return this.childEvents(childRunId, base);
          return [];
        }

        const out: AgentEvent[] = [
          {
            ...base,
            id: id(),
            type: 'tool_update',
            requestId: ev.callId,
            _meta: { legacyState: { status: 'executing' } },
          },
        ];
        const status = (d as { status?: unknown } | undefined)?.['status'];
        const message = (d as { message?: unknown } | undefined)?.['message'];
        const schema = (d as { schema?: unknown } | undefined)?.['schema'];
        const schemaRecord =
          typeof schema === 'object' && schema !== null
            ? // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion
              (schema as Record<string, unknown>)
            : undefined;
        if (status === 'awaiting_input' && typeof message === 'string') {
          out.push({
            ...base,
            id: id(),
            type: 'elicitation_request',
            display: 'inline',
            requestId: ev.callId,
            message,
            requestedSchema: schemaRecord ?? { type: 'object' },
            _meta: { runId: ev.runId },
          });
        }
        return out;
      }

      case 'tool_result':
        if (ev.toolName === 'call_subagents') {
          this.subagentParent = undefined;
          return [];
        }
        if (ev.toolName === 'edit_file') {
          // diff 渲染：observation 带 old/new → DisplayDiff（渲染器现成）
          const o = asRecordish(ev.output);
          const path = typeof o?.['path'] === 'string' ? o['path'] : undefined;
          const before =
            typeof o?.['oldString'] === 'string' ? o['oldString'] : undefined;
          const after =
            typeof o?.['newString'] === 'string' ? o['newString'] : undefined;
          if (path && before !== undefined && after !== undefined) {
            return [
              {
                ...base,
                id: id(),
                type: 'tool_response',
                requestId: ev.callId,
                name: ev.toolName,
                content: [{ type: 'text', text: `edited ${path}` }],
                display: {
                  name: ev.toolName,
                  result: {
                    type: 'diff',
                    path,
                    beforeText: before,
                    afterText: after,
                  },
                },
              },
            ];
          }
        }
        if (
          ev.toolName === 'response_user' ||
          this.silencedCalls.has(ev.callId)
        ) {
          return [];
        }
        {
          const shown = toolResultText(ev.output);
          return [
            {
              ...base,
              id: id(),
              type: 'tool_response',
              requestId: ev.callId,
              name: ev.toolName,
              content: [{ type: 'text', text: shown.full }],
              display: {
                resultSummary: shown.summary,
                // 展开视图读的是 display.result：不给就只剩标题行，产出整段看不见
                result: { type: 'text', text: shown.full },
              },
            },
          ];
        }

      case 'tool_error':
        if (
          ev.toolName === 'response_user' ||
          this.silencedCalls.has(ev.callId)
        ) {
          return [];
        }
        return [
          {
            ...base,
            id: id(),
            type: 'tool_response',
            requestId: ev.callId,
            name: ev.toolName,
            isError: true,
            content: [{ type: 'text', text: ev.error }],
            display: { resultSummary: ev.error },
          },
        ];

      case 'final':
        return [{ ...base, id: id(), type: 'agent_end', reason: 'completed' }];

      case 'cancelled':
        return [{ ...base, id: id(), type: 'agent_end', reason: 'aborted' }];

      case 'interrupted':
        // 基础设施中断是终态：先 agent_end（半截文本随之落定到历史），再补可重试标记——
        // 顺序反过来标记会排在半截文本上面。
        return [
          { ...base, id: id(), type: 'agent_end', reason: 'failed' },
          {
            ...base,
            id: id(),
            type: 'error',
            status: 'UNAVAILABLE',
            message: `Generation interrupted: ${ev.reason} — /retry to retry`,
            fatal: true,
          },
        ];

      case 'error':
        // error 即终态（后端 fail 后不补发 final）——必须跟 agent_end，
        // 否则 UI 的 streamingState 吊死在 Thinking
        return [
          { ...base, id: id(), type: 'agent_end', reason: 'failed' },
          {
            ...base,
            id: id(),
            type: 'error',
            status: rpcStatusOf(ev.code),
            message: ev.error,
            fatal: true,
          },
        ];

      case 'loop_usage':
        return [
          {
            ...base,
            id: id(),
            type: 'custom',
            kind: 'loop_usage',
            data: { used: ev.used, total: ev.total },
          },
        ];

      case 'audio':
        return [
          {
            ...base,
            id: id(),
            type: 'custom',
            kind: 'audio',
            data: { filePath: ev.filePath, voice: ev.voice },
          },
        ];

      case 'upstream_retry':
        return [
          {
            ...base,
            id: id(),
            type: 'custom',
            kind: 'upstream_retry',
            data: {
              attempt: ev.attempt,
              max: ev.max,
              code: ev.code,
              delayMs: ev.delayMs,
            },
          },
        ];

      case 'context_compacted':
        return [
          {
            ...base,
            id: id(),
            type: 'custom',
            kind: 'context_compacted',
            data: {
              scope: ev.scope,
              beforeTokens: ev.beforeTokens,
              afterTokens: ev.afterTokens,
            },
          },
        ];

      default:
        return [];
    }
  }

  private nextId(): string {
    this.eventSeq += 1;
    return randomUUID();
  }

  /** 子代理进度 → 虚拟 callId 的 tool_request/tool_update（resultDisplay=SubagentProgress 对象）。 */
  private childEvents(
    childRunId: string,
    base: { streamId: string; timestamp: string },
  ): AgentEvent[] {
    const child = this.children.get(childRunId);
    if (!child) return [];
    const id = () => this.nextId();
    const callId = `${child.parentCallId}#${childRunId}`;
    const out: AgentEvent[] = [];
    if (!this.announcedChildren.has(callId)) {
      this.announcedChildren.add(callId);
      out.push({
        ...base,
        id: id(),
        type: 'tool_request',
        requestId: callId,
        name: 'subagent',
        args: { brief: child.brief },
        display: { name: child.brief },
        _meta: {
          legacyState: { displayName: child.brief, kind: Kind.Agent },
        },
      });
    }
    out.push({
      ...base,
      id: id(),
      type: 'tool_update',
      requestId: callId,
      _meta: {
        subagentProgress: {
          isSubagentProgress: true,
          agentName: child.brief,
          recentActivity: child.activities.slice(-8),
          state: child.state ?? 'running',
          ...(child.result !== undefined ? { result: child.result } : {}),
        },
        legacyState: {
          status:
            child.state === 'completed' || child.state === 'cancelled'
              ? 'success'
              : child.state === 'error'
                ? 'error'
                : 'executing',
        },
      },
    });
    return out;
  }

  private emit(event: AgentEvent): void {
    this.trajectory.push(event);
    for (const cb of this.listeners) {
      try {
        cb(event);
      } catch (e) {
        debugLogger.warn('agent event listener threw', e);
      }
    }
  }
}

// ─── UI 消费的协议壳（AppContainer 每次 mount new 一个，全部委托会话单例） ───

let session: LangvisSession | undefined;
// 会话切换时待迁移的订阅回调（setLangvisConversation 写入，getSession 消费）
let pendingListeners: Listener[] = [];

function getSession(): LangvisSession {
  if (!conversationId) {
    throw new Error(
      'langvis: conversation not bound (call setLangvisConversation first)',
    );
  }
  session ??= new LangvisSession(conversationId);
  if (pendingListeners.length > 0) {
    for (const cb of pendingListeners) session.subscribe(cb);
    pendingListeners = [];
  }
  return session;
}

export class LegacyAgentProtocol implements AgentProtocol {
  constructor(_opts?: { config?: unknown; getPreferredEditor?: unknown }) {
    void _opts;
  }

  send(payload: AgentSend): Promise<{ streamId: string | null }> {
    return getSession().send(payload);
  }

  subscribe(callback: (event: AgentEvent) => void): Unsubscribe {
    const session = getSession();
    // 订阅即挂流：启动时若已有在途作业（上次进程留下的、或别的端发起的），
    // 其增量立刻从头回放——不必等到本进程首次 send。
    void session.ensureStarted().catch(() => {});
    return session.subscribe(callback);
  }

  abort(): Promise<void> {
    return getSession().abort();
  }

  get events(): readonly AgentEvent[] {
    return getSession().events;
  }
}

// ─── 工具类别推断（不污染上游 tools.ts 的 merge 面） ───

import { Kind } from '../tools/tools.js';

function inferKindFromToolName(name: string): Kind {
  const n = name.toLowerCase();
  if (/read|view|get|list|search|grep|find|glob/.test(n)) return Kind.Read;
  if (/edit|write|patch|apply/.test(n)) return Kind.Edit;
  if (/delete|remove/.test(n)) return Kind.Delete;
  if (/move|rename/.test(n)) return Kind.Move;
  if (/bash|shell|exec|run|spawn/.test(n)) return Kind.Execute;
  if (/agent|subagent|delegate/.test(n)) return Kind.Agent;
  if (/fetch|http|web|request/.test(n)) return Kind.Fetch;
  if (/ask|confirm|dialog|user/.test(n)) return Kind.Communicate;
  if (/think|plan/.test(n)) return Kind.Think;
  return Kind.Other;
}

// ─── 工具输出摘要 ───

/** 后端 RunErrorCode → AgentEvent error.status（rpc 风格，UI 据此映射文案/重试提示）。 */
function rpcStatusOf(code: string | undefined): string {
  switch (code) {
    case 'rate_limited':
      return 'RESOURCE_EXHAUSTED';
    case 'auth':
      return 'UNAUTHENTICATED';
    case 'provider':
    case 'timeout':
      return 'UNAVAILABLE';
    case 'context_overflow':
      return 'OUT_OF_RANGE';
    case 'parse':
      return 'INVALID_ARGUMENT';
    default:
      return 'INTERNAL';
  }
}

/**
 * 工具产出的终端呈现：`summary` 一行，`full` 是展开后看到的全文。
 * bash 类产出是 `{exitCode, stdout, stderr}`——stdout 按真实换行给，摘要只报退出码与行数；
 * 其余产出原样转文本。
 */
function toolResultText(output: unknown): {
  summary: string;
  full: string;
} {
  const record = asRecordish(output);
  const stdout =
    typeof record?.['stdout'] === 'string' ? record['stdout'] : undefined;
  if (stdout !== undefined) {
    const stderr =
      typeof record?.['stderr'] === 'string' ? record['stderr'] : '';
    const exitCode = record?.['exitCode'];
    const full = stderr ? `${stdout}\n${stderr}` : stdout;
    const exit = typeof exitCode === 'number' ? `exit ${exitCode}` : 'running';
    return { summary: `${exit} · ${full.split('\n').length} 行`, full };
  }
  const full =
    typeof output === 'string'
      ? output
      : (JSON.stringify(output, null, 2) ?? '');
  const firstLine = full.split('\n')[0] ?? '';
  return {
    summary: firstLine.length > 100 ? `${firstLine.slice(0, 100)}…` : firstLine,
    full,
  };
}

function asRecordish(v: unknown): Record<string, unknown> | undefined {
  return typeof v === 'object' && v !== null
    ? // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion
      (v as Record<string, unknown>)
    : undefined;
}

function strOf(v: unknown): string | undefined {
  return typeof v === 'string' ? v : undefined;
}

// 标题行已经打了工具名（ToolInfo 的粗体 name）：描述只放入参，否则显示成「bash bash ls -la」
function describeArgs(name: string, args: Record<string, unknown>): string {
  const keys = Object.keys(args);
  const first = keys.length > 0 ? args[keys[0]] : undefined;
  const preview =
    typeof first === 'string' ? first : (JSON.stringify(first) ?? '');
  return preview.slice(0, 120) || name;
}

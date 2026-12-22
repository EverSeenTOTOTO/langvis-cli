/**
 * @license
 * Copyright 2026 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  LangvisSession,
  type LangvisSessionBackend,
} from './agent-protocol.js';
import type { AgentEvent, CustomEvent } from '../agent/types.js';
import type { LangvisMessage } from './types.js';

// 会话协议：SSE 帧 → AgentEvent；续传游标、resync 快照重画、终态事件次序、首连失败后的就绪重置。

const frame = (data: unknown) => `data: ${JSON.stringify(data)}\n\n`;

function controllableResponse() {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const enc = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      controller = c;
    },
  });
  return {
    response: new Response(body, { status: 200 }),
    write: (chunk: string) => controller.enqueue(enc.encode(chunk)),
    close: () => {
      try {
        controller.close();
      } catch {
        // reader 已被 cancel：流已关闭
      }
    },
  };
}

const runEvents = (events: Array<Record<string, unknown>>, runId = 'job_1') =>
  frame({
    type: 'run_events',
    messageId: 'evt_1',
    runId,
    events: events.map((e, i) => ({
      runId,
      at: i,
      seq: `1734089600000-${i}`,
      ...e,
    })),
  });

function setup(
  opts: { failFirstConnect?: boolean; messages?: LangvisMessage[] } = {},
) {
  // 每次建连一条新的可控流:conns[n] 对应第 n+1 次连接
  const conns: Array<ReturnType<typeof controllableResponse>> = [];
  const backend: LangvisSessionBackend = {
    authedFetch: vi.fn(async () => {
      if (opts.failFirstConnect && conns.length === 0) {
        conns.push(controllableResponse()); // 失败的尝试也占一个槽位
        throw new Error('ECONNREFUSED');
      }
      const conn = controllableResponse();
      conns.push(conn);
      return conn.response;
    }),
    getMessages: vi.fn().mockResolvedValue({ messages: opts.messages ?? [] }),
    startChat: vi.fn().mockResolvedValue({
      success: true,
      messageId: 'evt_1',
      jobId: 'job_1',
    }),
    cancel: vi.fn().mockResolvedValue(undefined),
    submitHumanInput: vi.fn().mockResolvedValue(undefined),
    cancelHumanInput: vi.fn().mockResolvedValue(undefined),
    updateConversation: vi.fn().mockResolvedValue(undefined),
    getActiveJob: vi.fn().mockResolvedValue(null),
  };
  const session = new LangvisSession('conv_1', backend);
  const events: AgentEvent[] = [];
  session.subscribe((e) => events.push(e));
  return {
    session,
    events,
    conns,
    /** 首条连接(绝大多数用例只用到它)。 */
    get conn() {
      return conns[0];
    },
    backend,
  };
}

async function flush() {
  for (let i = 0; i < 40; i++) await Promise.resolve();
}

/** 建连完成（connected 帧已到）——返回后就绪承诺已 resolve。 */
async function connectedSetup(
  opts: Parameters<typeof setup>[0] = {},
): Promise<ReturnType<typeof setup>> {
  const ctx = setup(opts);
  const ready = ctx.session.ensureStarted();
  await flush();
  ctx.conns[0].write(frame({ type: 'connected' }));
  await flush();
  await expect(ready).resolves.toBeUndefined();
  return ctx;
}

const custom = (events: AgentEvent[], kind: string): CustomEvent[] =>
  events.filter(
    (e): e is CustomEvent => e.type === 'custom' && e.kind === kind,
  );

describe('LangvisSession —— 帧翻译与续传', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('connected → initialize;job 帧 → custom job(在途作业身份)', async () => {
    const { events, conn } = await connectedSetup();
    conn.write(
      frame({
        type: 'job',
        jobId: 'job_1',
        turnId: 'evt_1',
        status: 'running',
        attempt: 1,
      }),
    );
    await flush();
    expect(events.map((e) => e.type)).toEqual(['initialize', 'custom']);
    expect(custom(events, 'job')[0]?.data).toEqual({
      jobId: 'job_1',
      turnId: 'evt_1',
      status: 'running',
      attempt: 1,
    });
  });

  it('conversation_usage 透传本轮用量:终态帧带 runUsage,首帧不带', async () => {
    const { events, conn } = await connectedSetup();
    conn.write(frame({ type: 'conversation_usage', used: 3, total: 9 }));
    conn.write(
      frame({
        type: 'conversation_usage',
        used: 5,
        total: 9,
        runUsage: {
          promptTokens: 48210,
          completionTokens: 3011,
          cachedTokens: 21000,
          estPromptTokens: 50988,
          estCompletionTokens: 2870,
          source: 'provider',
        },
      }),
    );
    await flush();
    const frames = custom(events, 'conversation_usage').map((e) => e.data);
    expect(frames[0]).toEqual({ used: 3, total: 9 });
    expect(frames[1]).toMatchObject({
      used: 5,
      total: 9,
      runUsage: { promptTokens: 48210, source: 'provider' },
    });
  });

  it('loop_usage → custom(loop_usage):上下文用量不再借上游的 usage 事件', async () => {
    const { events, conn } = await connectedSetup();
    conn.write(
      frame({ type: 'loop_usage', runId: 'job_1', used: 42, total: 100 }),
    );
    conn.write(
      frame({
        type: 'run_events',
        messageId: 'evt_1',
        runId: 'job_1',
        events: [
          {
            type: 'loop_usage',
            used: 43,
            total: 100,
            runId: 'job_1',
            at: 1,
            seq: '7',
          },
        ],
      }),
    );
    await flush();
    expect(custom(events, 'loop_usage').map((e) => e.data)).toEqual([
      { used: 42, total: 100 },
      { used: 43, total: 100 },
    ]);
    expect(events.filter((e) => e.type === 'usage')).toEqual([]);
  });

  it('tool_result:display.result 带全文(展开可见),stdout 按真实换行、摘要只报退出码与行数', async () => {
    const { events, conn } = await connectedSetup();
    conn.write(
      runEvents([
        {
          type: 'tool_call',
          callId: 'tc_1',
          toolName: 'bash',
          toolArgs: { command: 'ls' },
        },
        {
          type: 'tool_result',
          callId: 'tc_1',
          toolName: 'bash',
          output: { exitCode: 0, stdout: 'bundle\ndocs\npackages', stderr: '' },
        },
      ]),
    );
    await flush();
    // 标题已带工具名，描述只放入参——不然显示成「bash bash ls」
    expect(events.find((e) => e.type === 'tool_request')).toMatchObject({
      name: 'bash',
      _meta: { legacyState: { description: 'ls' } },
    });
    const response = events.find((e) => e.type === 'tool_response');
    expect(response).toMatchObject({
      type: 'tool_response',
      requestId: 'tc_1',
      display: {
        resultSummary: 'exit 0 · 3 行',
        result: { type: 'text', text: 'bundle\ndocs\npackages' },
      },
    });
  });

  it('run_events 推进游标;断线重连带 sinceJob/sinceSeq(最后一条已下发的 seq)', async () => {
    const { session, events, conn, backend } = await connectedSetup();
    conn.write(runEvents([{ type: 'start' }]));
    conn.write(runEvents([{ type: 'text_chunk', content: 'he' }]));
    await flush();
    expect(events.map((e) => e.type)).toEqual([
      'initialize',
      'agent_start',
      'message',
    ]);

    conn.close();
    await flush();
    await vi.advanceTimersByTimeAsync(5_000);
    await flush();
    expect(backend.authedFetch).toHaveBeenLastCalledWith(
      '/api/chat/activate/conv_1?sinceJob=job_1&sinceSeq=1734089600000-0',
      expect.anything(),
    );
    session.dispose();
  });

  it('interrupted 终态:先 agent_end(半截文本落定),后错误标记(可 /retry)', async () => {
    const { events, conn } = await connectedSetup();
    conn.write(
      runEvents([
        { type: 'text_chunk', content: 'half answer' },
        { type: 'interrupted', reason: 'worker lease expired' },
      ]),
    );
    await flush();
    expect(events.slice(1).map((e) => e.type)).toEqual([
      'message',
      'agent_end',
      'error',
    ]);
    expect(events.at(-1)).toMatchObject({
      type: 'error',
      status: 'UNAVAILABLE',
      fatal: true,
      message: expect.stringContaining('worker lease expired'),
    });
  });

  it('error 终态:agent_end 在前,错误在后(rpc 状态码映射)', async () => {
    const { events, conn } = await connectedSetup();
    conn.write(runEvents([{ type: 'error', error: 'boom', code: 'auth' }]));
    await flush();
    expect(events.slice(1)).toMatchObject([
      { type: 'agent_end', reason: 'failed' },
      { type: 'error', status: 'UNAUTHENTICATED', message: 'boom' },
    ]);
  });

  it('非终态信号(透明重试 / 上下文压缩) → custom 事件原样透出,不触发 agent_end', async () => {
    const { events, conn } = await connectedSetup();
    conn.write(
      runEvents([
        {
          type: 'upstream_retry',
          attempt: 1,
          max: 3,
          code: 'server',
          delayMs: 1000,
        },
        {
          type: 'context_compacted',
          scope: 'conversation',
          beforeTokens: 42000,
          afterTokens: 9000,
        },
      ]),
    );
    await flush();
    expect(events.slice(1)).toMatchObject([
      {
        type: 'custom',
        kind: 'upstream_retry',
        data: { attempt: 1, max: 3, code: 'server', delayMs: 1000 },
      },
      {
        type: 'custom',
        kind: 'context_compacted',
        data: {
          scope: 'conversation',
          beforeTokens: 42000,
          afterTokens: 9000,
        },
      },
    ]);
  });

  it('resync:快照先落到 UI,其后到达的在途回放压后重放', async () => {
    const { session, events, conn, backend } = await connectedSetup();
    let resolveSnapshot!: (v: { messages: LangvisMessage[] }) => void;
    vi.mocked(backend.getMessages).mockReturnValueOnce(
      new Promise((resolve) => (resolveSnapshot = resolve)),
    );

    // 失效前的旧游标(seq=5):重画后不得再被回传
    conn.write(
      frame({
        type: 'run_events',
        messageId: 'evt_old',
        runId: 'job_1',
        events: [
          { type: 'start', runId: 'job_1', at: 0, seq: '1734089600000-5' },
        ],
      }),
    );
    await flush();
    events.length = 0;
    conn.write(
      frame({ type: 'resync', reason: 'stream trimmed below cursor' }),
    );
    conn.write(runEvents([{ type: 'start' }]));
    await flush();
    // 快照未到:回放不得先于重画落到 UI
    expect(events).toEqual([]);

    resolveSnapshot({
      messages: [
        {
          id: 'evt_1',
          role: 'user',
          content: 'q',
          createdAt: '2026-12-12T00:00:00.000Z',
        },
      ],
    });
    await flush();
    expect(events.map((e) => e.type)).toEqual(['custom', 'agent_start']);
    expect(custom(events, 'resync')[0]?.data).toMatchObject({
      reason: 'stream trimmed below cursor',
    });

    // 旧游标已作废:断线重连带的是回放推进出的新位置(不是失效前的 seq=5)
    conn.close();
    await flush();
    await vi.advanceTimersByTimeAsync(5_000);
    await flush();
    expect(backend.authedFetch).toHaveBeenLastCalledWith(
      '/api/chat/activate/conv_1?sinceJob=job_1&sinceSeq=1734089600000-0',
      expect.anything(),
    );
    session.dispose();
  });

  it('首连失败 → 就绪承诺拒绝;重连连上后再次 ensureStarted 直接 resolve,initialize 只发一次', async () => {
    const { session, events, conns } = setup({ failFirstConnect: true });
    await expect(session.ensureStarted()).rejects.toThrow('ECONNREFUSED');
    expect(conns).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(5_000);
    await flush();
    expect(conns).toHaveLength(2);
    conns[1].write(frame({ type: 'connected' }));
    await flush();
    await expect(session.ensureStarted()).resolves.toBeUndefined();
    expect(events.filter((e) => e.type === 'initialize')).toHaveLength(1);
    session.dispose();
  });

  it('终态已送达 → 游标作废:此后重连不带 since(不撞过期流、不多余重画)', async () => {
    const { session, conns, backend } = await connectedSetup();
    conns[0].write(runEvents([{ type: 'start' }, { type: 'final' }]));
    await flush();
    conns[0].close();
    await flush();
    await vi.advanceTimersByTimeAsync(5_000);
    await flush();
    expect(backend.authedFetch).toHaveBeenLastCalledWith(
      '/api/chat/activate/conv_1',
      expect.anything(),
    );
    session.dispose();
  });

  it('idle_close:不重连,转低频轮询;轮询到在途作业后重新挂流', async () => {
    const { session, conns, backend } = await connectedSetup();
    conns[0].write(frame({ type: 'idle_close' }));
    await flush();
    // 一分钟内绝不重连;轮询每 20s 一次(无作业 → 继续等)
    await vi.advanceTimersByTimeAsync(60_000);
    await flush();
    expect(backend.authedFetch).toHaveBeenCalledTimes(1);
    expect(backend.getActiveJob).toHaveBeenCalledTimes(3);

    vi.mocked(backend.getActiveJob).mockResolvedValueOnce({
      jobId: 'job_9',
      turnId: 'evt_9',
      status: 'running',
      attempt: 1,
      owner: null,
    });
    await vi.advanceTimersByTimeAsync(20_000);
    await flush();
    expect(backend.authedFetch).toHaveBeenCalledTimes(2);
    // 重新挂流后服务端从头回放在途作业
    conns[1].write(frame({ type: 'connected' }));
    conns[1].write(runEvents([{ type: 'start' }]));
    await flush();
    expect(session.events.at(-1)?.type).toBe('agent_start');
    session.dispose();
  });

  it('空闲回收期间 send:先重新挂流再发送', async () => {
    const { session, conns, backend } = await connectedSetup();
    conns[0].write(frame({ type: 'idle_close' }));
    await flush();
    const sending = session.send({
      message: { content: [{ type: 'text', text: 'again' }] },
    });
    await flush();
    conns[1].write(frame({ type: 'connected' }));
    await expect(sending).resolves.toEqual({ streamId: 'evt_1' });
    expect(backend.authedFetch).toHaveBeenCalledTimes(2);
    session.dispose();
  });

  it('send:每条消息带 clientRequestId 幂等键;streamId = turn 锚', async () => {
    const { session, backend } = await connectedSetup();
    const { streamId } = await session.send({
      message: { content: [{ type: 'text', text: 'hi' }] },
    });
    expect(backend.startChat).toHaveBeenCalledWith(
      'conv_1',
      'hi',
      expect.stringMatching(/^[0-9a-f-]{36}$/),
    );
    expect(streamId).toBe('evt_1');
  });

  it('表单回复：提交与取消都带 requestId（子 agent 上报的请求靠它回到发起提问的子 run）', async () => {
    const { session, backend } = await connectedSetup();

    await session.send({
      elicitations: [
        {
          requestId: 'tc_parent#run_child',
          action: 'accept',
          content: { confirmed: true },
          _meta: { runId: 'job_parent' },
        },
      ],
    });
    expect(backend.submitHumanInput).toHaveBeenCalledWith(
      'job_parent',
      { confirmed: true },
      'tc_parent#run_child',
    );

    await session.send({
      elicitations: [
        {
          requestId: 'tc_parent#run_child',
          action: 'cancel',
          content: {},
          _meta: { runId: 'job_parent' },
        },
      ],
    });
    expect(backend.cancelHumanInput).toHaveBeenCalledWith(
      'job_parent',
      'tc_parent#run_child',
    );
    expect(backend.submitHumanInput).toHaveBeenCalledTimes(1);
  });
});

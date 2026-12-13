/**
 * @license
 * Copyright 2026 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { activateUrl, LangvisSSE, type LangvisAuthFetcher } from './sse.js';
import type { StreamFrame } from './types.js';

// SSE 传输契约：分帧解析 + 游标回传（重连带最新进度）。

const frame = (data: unknown) => `data: ${JSON.stringify(data)}\n\n`;

/** 可控的 SSE 响应：测试随时往 body 里写、或关掉它（模拟服务端断开）。 */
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
        // reader 已被 cancel（sse.stop）：流已关闭
      }
    },
  };
}

describe('activateUrl', () => {
  it('无游标 = 裸激活端点；有游标 = 回传 sinceJob/sinceSeq', () => {
    expect(activateUrl('conv_1')).toBe('/api/chat/activate/conv_1');
    expect(
      activateUrl('conv_1', { jobId: 'job_a', seq: '1734089600000-7' }),
    ).toBe('/api/chat/activate/conv_1?sinceJob=job_a&sinceSeq=1734089600000-7');
  });
});

describe('LangvisSSE', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  async function flush() {
    for (let i = 0; i < 20; i++) await Promise.resolve();
  }

  it('connected 触发 onOpen 且只触发一次；data 帧逐条下发；心跳注释忽略', async () => {
    const conn = controllableResponse();
    const fetcher: LangvisAuthFetcher = {
      authedFetch: vi.fn().mockResolvedValue(conn.response),
    };
    const frames: StreamFrame[] = [];
    const onOpen = vi.fn();
    const sse = new LangvisSSE(fetcher, 'conv_1', {
      onFrame: (f) => frames.push(f),
      onOpen,
      onClose: vi.fn(),
    });
    sse.start();
    await flush();

    conn.write(': ping\n\n');
    conn.write(frame({ type: 'connected' }));
    conn.write(frame({ type: 'connected' }));
    conn.write(frame({ type: 'conversation_usage', used: 3, total: 9 }));
    await flush();

    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(frames).toEqual([{ type: 'conversation_usage', used: 3, total: 9 }]);
    sse.stop();
  });

  it('流被服务端断开 → 按游标重连：游标取重连那一刻的最新值', async () => {
    const first = controllableResponse();
    const second = controllableResponse();
    const urls: string[] = [];
    const fetcher: LangvisAuthFetcher = {
      authedFetch: vi.fn(async (url: string) => {
        urls.push(url);
        return urls.length === 1 ? first.response : second.response;
      }),
    };
    let cursor: { jobId: string; seq: string } | undefined;
    const onClose = vi.fn();
    const frames: StreamFrame[] = [];
    const sse = new LangvisSSE(
      fetcher,
      'conv_1',
      { onFrame: (f) => frames.push(f), onOpen: vi.fn(), onClose },
      () => cursor,
    );
    sse.start();
    await flush();
    expect(urls).toEqual(['/api/chat/activate/conv_1']);

    first.write(frame({ type: 'connected' }));
    await flush();
    // 断线前处理到 seq=12；断线后（重连前）游标又前进到 15——重连必须带 15
    cursor = { jobId: 'job_1', seq: '1734089600000-12' };
    first.close();
    await flush();
    expect(onClose).not.toHaveBeenCalled(); // 正常结束走重连，不算错误

    cursor = { jobId: 'job_1', seq: '1734089600000-15' };
    await vi.advanceTimersByTimeAsync(5_000);
    await flush();
    expect(urls[1]).toBe(
      '/api/chat/activate/conv_1?sinceJob=job_1&sinceSeq=1734089600000-15',
    );
    expect(frames.length).toBe(0);
    sse.stop();
  });

  it('首连网络失败 → onClose(错误)；退避后自动重连', async () => {
    const urls: string[] = [];
    const conn = controllableResponse();
    const fetcher: LangvisAuthFetcher = {
      authedFetch: vi.fn(async (url: string) => {
        urls.push(url);
        if (urls.length === 1) throw new Error('ECONNREFUSED');
        return conn.response;
      }),
    };
    const onClose = vi.fn();
    const sse = new LangvisSSE(fetcher, 'conv_1', {
      onFrame: vi.fn(),
      onOpen: vi.fn(),
      onClose,
    });
    sse.start();
    await flush();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onClose.mock.calls[0][0]?.message).toBe('ECONNREFUSED');

    await vi.advanceTimersByTimeAsync(5_000);
    await flush();
    expect(urls).toHaveLength(2);
    sse.stop();
  });

  it('idle_close:服务端回收空闲连接 → onIdleClose,且不重连', async () => {
    const conn = controllableResponse();
    const fetcher: LangvisAuthFetcher = {
      authedFetch: vi.fn().mockResolvedValue(conn.response),
    };
    const onIdleClose = vi.fn();
    const onClose = vi.fn();
    const sse = new LangvisSSE(fetcher, 'conv_1', {
      onFrame: vi.fn(),
      onOpen: vi.fn(),
      onClose,
      onIdleClose,
    });
    sse.start();
    await flush();
    conn.write(frame({ type: 'connected' }));
    conn.write(frame({ type: 'idle_close' }));
    await flush();

    expect(onIdleClose).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(fetcher.authedFetch).toHaveBeenCalledTimes(1);
    expect(sse.isClosed).toBe(true);
  });

  it('stop 之后不再重连', async () => {
    const conn = controllableResponse();
    const fetcher: LangvisAuthFetcher = {
      authedFetch: vi.fn().mockResolvedValue(conn.response),
    };
    const sse = new LangvisSSE(fetcher, 'conv_1', {
      onFrame: vi.fn(),
      onOpen: vi.fn(),
      onClose: vi.fn(),
    });
    sse.start();
    await flush();
    sse.stop();
    conn.close();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetcher.authedFetch).toHaveBeenCalledTimes(1);
  });
});

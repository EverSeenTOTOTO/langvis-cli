/**
 * @license
 * Copyright 2026 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act } from 'react';
import type { LegacyAgentProtocol } from '@google/gemini-cli-core';
import { renderHookWithProviders } from '../../test-utils/render.js';

// --- MOCKS ---

const mockLegacyAgentProtocol = vi.hoisted(() => ({
  send: vi.fn().mockResolvedValue({ streamId: 'test-stream-id' }),
  subscribe: vi.fn().mockReturnValue(() => {}),
  abort: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../contexts/SessionContext.js', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    useSessionStats: vi.fn(() => ({
      startNewPrompt: vi.fn(),
    })),
  };
});

// --- END MOCKS ---

import { useAgentStream } from './useAgentStream.js';
import { MessageType, StreamingState } from '../types.js';

describe('useAgentStream', () => {
  const mockAddItem = vi.fn();
  const mockOnCancelSubmit = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should initialize on mount', async () => {
    await renderHookWithProviders(() =>
      useAgentStream({
        agent: mockLegacyAgentProtocol as unknown as LegacyAgentProtocol,
        addItem: mockAddItem,
        onCancelSubmit: mockOnCancelSubmit,
        isShellFocused: false,
      }),
    );

    expect(mockLegacyAgentProtocol.subscribe).toHaveBeenCalled();
  });

  it('should call agent.send when submitQuery is called', async () => {
    const { result } = await renderHookWithProviders(() =>
      useAgentStream({
        agent: mockLegacyAgentProtocol as unknown as LegacyAgentProtocol,
        addItem: mockAddItem,
        onCancelSubmit: mockOnCancelSubmit,
        isShellFocused: false,
      }),
    );

    await act(async () => {
      await result.current.submitQuery('hello');
    });

    expect(mockLegacyAgentProtocol.send).toHaveBeenCalledWith({
      message: { content: [{ type: 'text', text: 'hello' }] },
    });
    expect(mockAddItem).toHaveBeenCalledWith(
      expect.objectContaining({ type: MessageType.USER, text: 'hello' }),
      expect.any(Number),
    );
  });

  it('should update streamingState based on agent_start and agent_end events', async () => {
    const { result } = await renderHookWithProviders(() =>
      useAgentStream({
        agent: mockLegacyAgentProtocol as unknown as LegacyAgentProtocol,
        addItem: mockAddItem,
        onCancelSubmit: mockOnCancelSubmit,
        isShellFocused: false,
      }),
    );

    const eventHandler = vi.mocked(mockLegacyAgentProtocol.subscribe).mock
      .calls[0][0];

    expect(result.current.streamingState).toBe(StreamingState.Idle);

    act(() => {
      eventHandler({
        type: 'agent_start',
        id: '1',
        timestamp: '',
        streamId: '',
      });
    });
    expect(result.current.streamingState).toBe(StreamingState.Responding);

    act(() => {
      eventHandler({
        type: 'agent_end',
        reason: 'completed',
        id: '2',
        timestamp: '',
        streamId: '',
      });
    });
    expect(result.current.streamingState).toBe(StreamingState.Idle);
  });

  it('should accumulate text content and update pendingHistoryItems', async () => {
    const { result } = await renderHookWithProviders(() =>
      useAgentStream({
        agent: mockLegacyAgentProtocol as unknown as LegacyAgentProtocol,
        addItem: mockAddItem,
        onCancelSubmit: mockOnCancelSubmit,
        isShellFocused: false,
      }),
    );

    const eventHandler = vi.mocked(mockLegacyAgentProtocol.subscribe).mock
      .calls[0][0];

    act(() => {
      eventHandler({
        type: 'message',
        role: 'agent',
        content: [{ type: 'text', text: 'Hello' }],
        id: '1',
        timestamp: '',
        streamId: '',
      });
    });

    expect(result.current.pendingHistoryItems).toHaveLength(1);
    expect(result.current.pendingHistoryItems[0]).toMatchObject({
      type: 'gemini',
      text: 'Hello',
    });

    act(() => {
      eventHandler({
        type: 'message',
        role: 'agent',
        content: [{ type: 'text', text: ' world' }],
        id: '2',
        timestamp: '',
        streamId: '',
      });
    });

    expect(result.current.pendingHistoryItems[0].text).toBe('Hello world');
  });

  it('should process thought events and update thought state', async () => {
    const { result } = await renderHookWithProviders(() =>
      useAgentStream({
        agent: mockLegacyAgentProtocol as unknown as LegacyAgentProtocol,
        addItem: mockAddItem,
        onCancelSubmit: mockOnCancelSubmit,
        isShellFocused: false,
      }),
    );

    const eventHandler = vi.mocked(mockLegacyAgentProtocol.subscribe).mock
      .calls[0][0];

    act(() => {
      eventHandler({
        type: 'message',
        role: 'agent',
        content: [{ type: 'thought', thought: '**Thinking** about tests' }],
        id: '1',
        timestamp: '',
        streamId: '',
      });
    });

    expect(result.current.thought).toEqual({
      subject: 'Thinking',
      description: 'about tests',
    });
  });

  it('should call agent.abort when cancelOngoingRequest is called', async () => {
    const { result } = await renderHookWithProviders(() =>
      useAgentStream({
        agent: mockLegacyAgentProtocol as unknown as LegacyAgentProtocol,
        addItem: mockAddItem,
        onCancelSubmit: mockOnCancelSubmit,
        isShellFocused: false,
      }),
    );

    await act(async () => {
      await result.current.cancelOngoingRequest();
    });

    expect(mockLegacyAgentProtocol.abort).toHaveBeenCalled();
    expect(mockOnCancelSubmit).toHaveBeenCalledWith(false, true);
  });
  it('custom job(在途作业) → Responding', async () => {
    const { result } = await renderHookWithProviders(() =>
      useAgentStream({
        agent: mockLegacyAgentProtocol as unknown as LegacyAgentProtocol,
        addItem: mockAddItem,
        onCancelSubmit: mockOnCancelSubmit,
        isShellFocused: false,
      }),
    );
    const eventHandler = vi.mocked(mockLegacyAgentProtocol.subscribe).mock
      .calls[0][0];
    expect(result.current.streamingState).toBe(StreamingState.Idle);

    act(() => {
      eventHandler({
        type: 'custom',
        kind: 'job',
        id: '1',
        timestamp: '',
        streamId: 'job_1',
        data: { jobId: 'job_1', status: 'running', attempt: 1 },
      });
    });
    expect(result.current.streamingState).toBe(StreamingState.Responding);
  });

  it('custom 非终态信号(context_compacted / upstream_retry) → 各一行 INFO,不改变流状态', async () => {
    const { result } = await renderHookWithProviders(() =>
      useAgentStream({
        agent: mockLegacyAgentProtocol as unknown as LegacyAgentProtocol,
        addItem: mockAddItem,
        onCancelSubmit: mockOnCancelSubmit,
        isShellFocused: false,
      }),
    );
    const eventHandler = vi.mocked(mockLegacyAgentProtocol.subscribe).mock
      .calls[0][0];

    act(() => {
      eventHandler({
        type: 'custom',
        kind: 'context_compacted',
        id: '1',
        timestamp: '',
        streamId: 'job_1',
        data: { scope: 'conversation', beforeTokens: 42000, afterTokens: 9000 },
      });
      eventHandler({
        type: 'custom',
        kind: 'upstream_retry',
        id: '2',
        timestamp: '',
        streamId: 'job_1',
        data: { attempt: 1, max: 3, code: 'server', delayMs: 1000 },
      });
    });

    expect(mockAddItem).toHaveBeenCalledTimes(2);
    expect(mockAddItem.mock.calls.map(([item]) => item)).toEqual([
      { type: MessageType.INFO, text: '🗜 上下文已压缩 42k→9k' },
      { type: MessageType.INFO, text: '⚠ upstream server — retrying 1/3…' },
    ]);
    expect(result.current.streamingState).toBe(StreamingState.Idle);
  });

  it('custom resync → 在途渲染清零、历史清空后按快照重画、回到 Idle', async () => {
    const mockClearItems = vi.fn();
    const mockRefreshStatic = vi.fn();
    const { result } = await renderHookWithProviders(() =>
      useAgentStream({
        agent: mockLegacyAgentProtocol as unknown as LegacyAgentProtocol,
        addItem: mockAddItem,
        clearItems: mockClearItems,
        refreshStatic: mockRefreshStatic,
        onCancelSubmit: mockOnCancelSubmit,
        isShellFocused: false,
      }),
    );
    const eventHandler = vi.mocked(mockLegacyAgentProtocol.subscribe).mock
      .calls[0][0];

    // 重画前有在途正文（尚未落入历史）
    act(() => {
      eventHandler({
        type: 'agent_start',
        id: '1',
        timestamp: '',
        streamId: 'evt_1',
      });
      eventHandler({
        type: 'message',
        role: 'agent',
        content: [{ type: 'text', text: 'stale half' }],
        id: '2',
        timestamp: '',
        streamId: 'evt_1',
      });
    });
    expect(result.current.streamingState).toBe(StreamingState.Responding);
    expect(result.current.pendingHistoryItems.length).toBeGreaterThan(0);

    act(() => {
      eventHandler({
        type: 'custom',
        kind: 'resync',
        id: '3',
        timestamp: '',
        streamId: 'session',
        data: {
          reason: 'stream trimmed below cursor',
          messages: [
            {
              id: 'evt_1',
              role: 'user',
              content: 'q1',
              createdAt: '2026-12-12T00:00:00.000Z',
            },
            {
              id: 'evt_2',
              role: 'assistant',
              content: 'full answer',
              createdAt: '2026-12-12T00:00:01.000Z',
              status: 'completed',
            },
          ],
        },
      });
    });

    expect(mockClearItems).toHaveBeenCalledTimes(1);
    // 快照按服务端时间戳、以 isResuming 身份落入历史（不重复写会话记录）
    expect(mockAddItem).toHaveBeenCalledWith(
      expect.objectContaining({ type: MessageType.USER, text: 'q1' }),
      Date.parse('2026-12-12T00:00:00.000Z'),
      true,
    );
    expect(mockAddItem).toHaveBeenCalledWith(
      expect.objectContaining({
        type: MessageType.GEMINI,
        text: 'full answer',
      }),
      Date.parse('2026-12-12T00:00:01.000Z'),
      true,
    );
    expect(mockRefreshStatic).toHaveBeenCalledTimes(1);
    expect(result.current.streamingState).toBe(StreamingState.Idle);
    // 失效前的在途正文被丢弃
    expect(result.current.pendingHistoryItems).toEqual([]);
    expect(
      mockAddItem.mock.calls.some((c) =>
        (c[0] as { text?: string }).text?.includes('stale half'),
      ),
    ).toBe(false);
  });
});

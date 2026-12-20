/**
 * @license
 * Copyright 2025 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook } from '../../test-utils/render.js';
import { act } from 'react';
import {
  useSessionBrowser,
  convertSessionToHistoryFormats,
} from './useSessionBrowser.js';
import path from 'node:path';
import { getSessionFiles, type SessionInfo } from '../../utils/sessionUtils.js';
import {
  type Config,
  type ConversationRecord,
  type MessageRecord,
  loadConversationRecord,
} from '@google/gemini-cli-core';
import { coreEvents } from '@google/gemini-cli-core';

// Mock modules
vi.mock('fs/promises');
vi.mock('path');
vi.mock('../../utils/sessionUtils.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../utils/sessionUtils.js')>();
  return {
    ...actual,
    getSessionFiles: vi.fn(),
  };
});
vi.mock('@google/gemini-cli-core', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@google/gemini-cli-core')>();
  return {
    ...actual,
    uiTelemetryService: {
      clear: vi.fn(),
      hydrate: vi.fn(),
    },
    loadConversationRecord: vi.fn(),
  };
});

const MOCKED_PROJECT_TEMP_DIR = '/test/project/temp';
const MOCKED_CHATS_DIR = '/test/project/temp/chats';
const MOCKED_SESSION_ID = 'test-session-123';
const MOCKED_CURRENT_SESSION_ID = 'current-session-id';

describe('useSessionBrowser', () => {
  const mockedPath = vi.mocked(path);
  const mockedGetSessionFiles = vi.mocked(getSessionFiles);

  const mockConfig = {
    storage: {
      getProjectTempDir: vi.fn(),
    },
    setSessionId: vi.fn(),
    getSessionId: vi.fn(),
    getGeminiClient: vi.fn().mockReturnValue({
      getChatRecordingService: vi.fn().mockReturnValue({
        deleteSession: vi.fn(),
      }),
    }),
  } as unknown as Config;

  const mockOnLoadHistory = vi.fn();

  beforeEach(() => {
    vi.resetAllMocks();
    vi.spyOn(coreEvents, 'emitFeedback').mockImplementation(() => {});
    mockedPath.join.mockImplementation((...args) => args.join('/'));
    vi.mocked(mockConfig.storage.getProjectTempDir).mockReturnValue(
      MOCKED_PROJECT_TEMP_DIR,
    );
    vi.mocked(mockConfig.getSessionId).mockReturnValue(
      MOCKED_CURRENT_SESSION_ID,
    );
  });

  it('should successfully resume a session', async () => {
    const MOCKED_FILENAME = 'session-2025-01-01-test-session-123.json';
    const mockConversation: ConversationRecord = {
      sessionId: 'existing-session-456',
      messages: [{ type: 'user', content: 'Hello' } as MessageRecord],
    } as ConversationRecord;

    const mockSession = {
      id: MOCKED_SESSION_ID,
      fileName: MOCKED_FILENAME,
    } as SessionInfo;
    mockedGetSessionFiles.mockResolvedValue([mockSession]);
    vi.mocked(loadConversationRecord).mockResolvedValue(mockConversation);

    const { result } = await renderHook(() =>
      useSessionBrowser(mockConfig, mockOnLoadHistory),
    );

    await act(async () => {
      await result.current.handleResumeSession(mockSession);
    });
    expect(loadConversationRecord).toHaveBeenCalledWith(
      `${MOCKED_CHATS_DIR}/${MOCKED_FILENAME}`,
    );
    expect(mockConfig.setSessionId).toHaveBeenCalledWith(
      'existing-session-456',
    );
    expect(result.current.isSessionBrowserOpen).toBe(false);
    expect(mockOnLoadHistory).toHaveBeenCalled();
  });

  it('should handle file read error', async () => {
    const MOCKED_FILENAME = 'session-2025-01-01-test-session-123.json';
    const mockSession = {
      id: MOCKED_SESSION_ID,
      fileName: MOCKED_FILENAME,
    } as SessionInfo;
    vi.mocked(loadConversationRecord).mockRejectedValue(
      new Error('File not found'),
    );

    const { result } = await renderHook(() =>
      useSessionBrowser(mockConfig, mockOnLoadHistory),
    );

    await act(async () => {
      await result.current.handleResumeSession(mockSession);
    });

    expect(coreEvents.emitFeedback).toHaveBeenCalledWith(
      'error',
      'Error resuming session:',
      expect.any(Error),
    );
    expect(result.current.isSessionBrowserOpen).toBe(false);
  });

  it('should handle JSON parse error', async () => {
    const MOCKED_FILENAME = 'invalid.json';
    const mockSession = {
      id: MOCKED_SESSION_ID,
      fileName: MOCKED_FILENAME,
    } as SessionInfo;
    vi.mocked(loadConversationRecord).mockResolvedValue(null);

    const { result } = await renderHook(() =>
      useSessionBrowser(mockConfig, mockOnLoadHistory),
    );

    await act(async () => {
      await result.current.handleResumeSession(mockSession);
    });

    expect(coreEvents.emitFeedback).toHaveBeenCalledWith(
      'error',
      'Error resuming session:',
      expect.any(Error),
    );
    expect(result.current.isSessionBrowserOpen).toBe(false);
  });
});

// The convertSessionToHistoryFormats tests are self-contained and do not need changes.
describe('convertSessionToHistoryFormats', () => {
  it('should convert thinking tokens (thoughts) to thinking history items', () => {
    const messages: MessageRecord[] = [
      {
        type: 'gemini',
        content: 'Hi there',
        thoughts: [
          {
            subject: 'Thinking...',
            description: 'I should say hello.',
            timestamp: new Date().toISOString(),
          },
        ],
      } as MessageRecord,
    ];

    const result = convertSessionToHistoryFormats(messages);

    expect(result.uiHistory).toHaveLength(2);
    expect(result.uiHistory[0]).toMatchObject({
      type: 'thinking',
      thought: {
        subject: 'Thinking...',
        description: 'I should say hello.',
      },
    });
    expect(result.uiHistory[1]).toMatchObject({
      type: 'gemini',
      text: 'Hi there',
    });
  });
});

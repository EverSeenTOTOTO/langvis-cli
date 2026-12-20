/**
 * @license
 * Copyright 2025 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import { renderWithProviders } from '../../test-utils/render.js';
import { createMockSettings } from '../../test-utils/settings.js';
import { makeFakeConfig, CoreToolCallStatus } from '@google/gemini-cli-core';
import { waitFor } from '../../test-utils/async.js';
import { MainContent } from './MainContent.js';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Box, Text } from 'ink';
import { type IndividualToolCallDisplay } from '../types.js';
import { act, useState, type JSX } from 'react';
import { useAlternateBuffer } from '../hooks/useAlternateBuffer.js';

vi.mock('@google/gemini-cli-core', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@google/gemini-cli-core')>();
  return {
    ...actual,
    validatePlanPath: vi
      .fn()
      .mockResolvedValue('Storage must be initialized before use'),
    validatePlanContent: vi
      .fn()
      .mockResolvedValue('Storage must be initialized before use'),
  };
});
import {
  UIStateContext,
  useUIState,
  type UIState,
} from '../contexts/UIStateContext.js';

// Mock dependencies
vi.mock('ink-spinner', () => ({
  default: () => <Text>⠋</Text>,
}));

const mockUseSettings = vi.fn().mockReturnValue({
  merged: {
    ui: {
      inlineThinkingMode: 'off',
    },
  },
});

vi.mock('../contexts/SettingsContext.js', async () => {
  const actual = await vi.importActual('../contexts/SettingsContext.js');
  return {
    ...actual,
    useSettings: () => mockUseSettings(),
  };
});

vi.mock('../contexts/AppContext.js', async () => {
  const actual = await vi.importActual('../contexts/AppContext.js');
  return {
    ...actual,
    useAppContext: () => ({
      version: '1.0.0',
    }),
  };
});

vi.mock('../hooks/useAlternateBuffer.js', () => ({
  useAlternateBuffer: vi.fn(),
}));

vi.mock('../hooks/useConfirmingTool.js', () => ({
  useConfirmingTool: vi.fn(),
}));

vi.mock('./AppHeader.js', () => ({
  AppHeader: ({ showDetails = true }: { showDetails?: boolean }) => (
    <Text>{showDetails ? 'AppHeader(full)' : 'AppHeader(minimal)'}</Text>
  ),
}));

vi.mock('./shared/ScrollableList.js', () => ({
  ScrollableList: ({
    data,
    renderItem,
  }: {
    data: unknown[];
    renderItem: (props: { item: unknown }) => JSX.Element;
  }) => (
    <Box flexDirection="column">
      <Text>ScrollableList</Text>
      {data.map((item: unknown, index: number) => (
        <Box key={index}>{renderItem({ item })}</Box>
      ))}
    </Box>
  ),
  SCROLL_TO_ITEM_END: 0,
}));

describe('MainContent', () => {
  const defaultMockUiState = {
    history: [
      { id: 1, type: 'user', text: 'Hello' },
      { id: 2, type: 'gemini', text: 'Hi there' },
    ],
    pendingHistoryItems: [],
    mainAreaWidth: 80,
    staticAreaMaxItemHeight: 20,
    availableTerminalHeight: 24,
    slashCommands: [],
    constrainHeight: false,
    thought: null,
    isEditorDialogOpen: false,
    activePtyId: undefined,
    embeddedShellFocused: false,
    historyRemountKey: 0,
    cleanUiDetailsVisible: true,
    bannerData: { defaultText: '', warningText: '' },
    bannerVisible: false,
    copyModeEnabled: false,
    terminalWidth: 100,
  };

  beforeEach(() => {
    vi.mocked(useAlternateBuffer).mockReturnValue(false);
    mockUseSettings.mockReturnValue({
      merged: {
        ui: {
          inlineThinkingMode: 'off',
        },
      },
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders in normal buffer mode', async () => {
    const { lastFrame, unmount } = await renderWithProviders(<MainContent />, {
      uiState: defaultMockUiState as Partial<UIState>,
    });
    await waitFor(() => expect(lastFrame()).toContain('AppHeader(full)'));
    const output = lastFrame();

    expect(output).toContain('AppHeader');
    expect(output).toContain('Hello');
    expect(output).toContain('Hi there');
    unmount();
  });

  it('renders in alternate buffer mode', async () => {
    vi.mocked(useAlternateBuffer).mockReturnValue(true);
    const { lastFrame, unmount } = await renderWithProviders(<MainContent />, {
      uiState: defaultMockUiState as Partial<UIState>,
    });
    const output = lastFrame();
    expect(output).toContain('AppHeader(full)');
    expect(output).toContain('Hello');
    expect(output).toContain('Hi there');
    unmount();
  });

  it('renders minimal header in minimal mode (alternate buffer)', async () => {
    vi.mocked(useAlternateBuffer).mockReturnValue(true);

    const { lastFrame, unmount } = await renderWithProviders(<MainContent />, {
      uiState: {
        ...defaultMockUiState,
        cleanUiDetailsVisible: false,
      } as Partial<UIState>,
    });
    await waitFor(() => expect(lastFrame()).toContain('Hello'));
    const output = lastFrame();

    expect(output).toContain('AppHeader(minimal)');
    expect(output).not.toContain('AppHeader(full)');
    expect(output).toContain('Hello');
    unmount();
  });

  it('restores full header details after toggle in alternate buffer mode', async () => {
    vi.mocked(useAlternateBuffer).mockReturnValue(true);

    let setShowDetails: ((visible: boolean) => void) | undefined;
    const ToggleHarness = () => {
      const outerState = useUIState();
      const [showDetails, setShowDetailsState] = useState(
        outerState.cleanUiDetailsVisible,
      );
      setShowDetails = setShowDetailsState;

      return (
        <UIStateContext.Provider
          value={{ ...outerState, cleanUiDetailsVisible: showDetails }}
        >
          <MainContent />
        </UIStateContext.Provider>
      );
    };

    const { lastFrame } = await renderWithProviders(<ToggleHarness />, {
      uiState: {
        ...defaultMockUiState,
        cleanUiDetailsVisible: false,
      } as Partial<UIState>,
    });

    await waitFor(() => expect(lastFrame()).toContain('AppHeader(minimal)'));
    if (!setShowDetails) {
      throw new Error('setShowDetails was not initialized');
    }
    const setShowDetailsSafe = setShowDetails;

    act(() => {
      setShowDetailsSafe(true);
    });

    await waitFor(() => expect(lastFrame()).toContain('AppHeader(full)'));
  });

  it('always renders full header details in normal buffer mode', async () => {
    vi.mocked(useAlternateBuffer).mockReturnValue(false);
    const { lastFrame } = await renderWithProviders(<MainContent />, {
      uiState: {
        ...defaultMockUiState,
        cleanUiDetailsVisible: false,
      } as Partial<UIState>,
    });

    await waitFor(() => expect(lastFrame()).toContain('AppHeader(full)'));
    expect(lastFrame()).not.toContain('AppHeader(minimal)');
  });

  it('does not constrain height in alternate buffer mode', async () => {
    vi.mocked(useAlternateBuffer).mockReturnValue(true);
    const { lastFrame, unmount } = await renderWithProviders(<MainContent />, {
      uiState: defaultMockUiState as Partial<UIState>,
    });
    const output = lastFrame();
    expect(output).toContain('AppHeader(full)');
    expect(output).toContain('Hello');
    expect(output).toContain('Hi there');
    unmount();
  });

  it('renders multiple history items with single line padding between them', async () => {
    vi.mocked(useAlternateBuffer).mockReturnValue(true);
    const uiState = {
      ...defaultMockUiState,
      history: [
        { id: 1, type: 'gemini', text: 'Gemini message 1\n'.repeat(10) },
        { id: 2, type: 'gemini', text: 'Gemini message 2\n'.repeat(10) },
      ],
      constrainHeight: true,
      staticAreaMaxItemHeight: 5,
    };

    const { lastFrame, unmount } = await renderWithProviders(<MainContent />, {
      uiState: uiState as Partial<UIState>,
      config: makeFakeConfig({ useAlternateBuffer: true }),
      settings: createMockSettings({ ui: { useAlternateBuffer: true } }),
    });

    const output = lastFrame();
    expect(output).toMatchSnapshot();
    unmount();
  });

  it('renders mixed history items (user + gemini) with single line padding between them', async () => {
    vi.mocked(useAlternateBuffer).mockReturnValue(true);
    const uiState = {
      ...defaultMockUiState,
      history: [
        { id: 1, type: 'user', text: 'User message' },
        { id: 2, type: 'gemini', text: 'Gemini response\n'.repeat(10) },
      ],
      constrainHeight: true,
      staticAreaMaxItemHeight: 5,
    };

    const { lastFrame, unmount } = await renderWithProviders(<MainContent />, {
      uiState: uiState as unknown as Partial<UIState>,
      config: makeFakeConfig({ useAlternateBuffer: true }),
      settings: createMockSettings({ ui: { useAlternateBuffer: true } }),
    });

    const output = lastFrame();
    expect(output).toMatchSnapshot();
    unmount();
  });

  it('renders a subagent with a complete box including bottom border', async () => {
    const subagentCall = {
      callId: 'subagent-1',
      name: 'codebase_investigator',
      description: 'Investigating codebase',
      status: CoreToolCallStatus.Executing,
      kind: 'agent',
      resultDisplay: {
        isSubagentProgress: true,
        agentName: 'codebase_investigator',
        recentActivity: [
          {
            id: '1',
            type: 'tool_call',
            content: 'run_shell_command',
            args: '{"command": "echo hello"}',
            status: 'running',
          },
        ],
        state: 'running',
      },
    } as Partial<IndividualToolCallDisplay> as IndividualToolCallDisplay;

    const uiState = {
      ...defaultMockUiState,
      history: [{ id: 1, type: 'user', text: 'Investigate' }],
      pendingHistoryItems: [
        {
          type: 'tool_group' as const,
          tools: [subagentCall],
          borderBottom: true,
        },
      ],
    };

    const { lastFrame, unmount } = await renderWithProviders(<MainContent />, {
      uiState: uiState as Partial<UIState>,
      config: makeFakeConfig({ useAlternateBuffer: false }),
    });

    await waitFor(() => {
      expect(lastFrame()).toContain('codebase_investigator');
    });

    expect(lastFrame()).toMatchSnapshot();
    unmount();
  });

  it('renders a split tool group without a gap between static and pending areas', async () => {
    const toolCalls = [
      {
        callId: 'tool-1',
        name: 'test-tool',
        description: 'A tool for testing',
        resultDisplay: 'Part 1',
        status: CoreToolCallStatus.Success,
      } as IndividualToolCallDisplay,
    ];

    const pendingToolCalls = [
      {
        callId: 'tool-2',
        name: 'test-tool',
        description: 'A tool for testing',
        resultDisplay: 'Part 2',
        status: CoreToolCallStatus.Success,
      } as IndividualToolCallDisplay,
    ];

    const uiState = {
      ...defaultMockUiState,
      history: [
        {
          id: 1,
          type: 'tool_group' as const,
          tools: toolCalls,
          borderBottom: false,
        },
      ],
      pendingHistoryItems: [
        {
          type: 'tool_group' as const,
          tools: pendingToolCalls,
          borderTop: false,
          borderBottom: true,
        },
      ],
    };

    const { lastFrame, unmount } = await renderWithProviders(<MainContent />, {
      uiState: uiState as Partial<UIState>,
    });

    await waitFor(() => {
      const output = lastFrame();
      // Verify Part 1 and Part 2 are rendered.
      expect(output).toContain('Part 1');
      expect(output).toContain('Part 2');
    });

    // The snapshot will be the best way to verify there is no gap (empty line) between them.
    expect(lastFrame()).toMatchSnapshot();
    unmount();
  });

  it('renders a spurious line when a tool group has only hidden tools and borderBottom true', async () => {
    const { ApprovalMode, WRITE_FILE_DISPLAY_NAME } = await import(
      '@google/gemini-cli-core'
    );
    const uiState = {
      ...defaultMockUiState,
      history: [{ id: 1, type: 'user', text: 'Apply plan' }],
      pendingHistoryItems: [
        {
          type: 'tool_group' as const,
          tools: [
            {
              callId: 'tool-1',
              name: WRITE_FILE_DISPLAY_NAME,
              approvalMode: ApprovalMode.PLAN,
              status: CoreToolCallStatus.Success,
              resultDisplay: 'hidden',
            } as Partial<IndividualToolCallDisplay> as IndividualToolCallDisplay,
          ],
          borderBottom: true,
        },
      ],
    };

    const { lastFrame, unmount } = await renderWithProviders(<MainContent />, {
      uiState: uiState as Partial<UIState>,
      config: makeFakeConfig({ useAlternateBuffer: false }),
    });

    await waitFor(() => {
      expect(lastFrame()).toContain('Apply plan');
    });

    // This snapshot will show no spurious line because the group is now correctly suppressed.
    expect(lastFrame()).toMatchSnapshot();
    unmount();
  });

  it('renders multiple thinking messages sequentially correctly', async () => {
    mockUseSettings.mockReturnValue({
      merged: {
        ui: {
          inlineThinkingMode: 'expanded',
        },
      },
    });
    vi.mocked(useAlternateBuffer).mockReturnValue(true);

    const uiState = {
      ...defaultMockUiState,
      history: [
        { id: 0, type: 'user' as const, text: 'Plan a solution' },
        {
          id: 1,
          type: 'thinking' as const,
          thought: {
            subject: 'Initial analysis',
            description:
              'This is a multiple line paragraph for the first thinking message of how the model analyzes the problem.',
          },
        },
        {
          id: 2,
          type: 'thinking' as const,
          thought: {
            subject: 'Planning execution',
            description:
              'This a second multiple line paragraph for the second thinking message explaining the plan in detail so that it wraps around the terminal display.',
          },
        },
        {
          id: 3,
          type: 'thinking' as const,
          thought: {
            subject: 'Refining approach',
            description:
              'And finally a third multiple line paragraph for the third thinking message to refine the solution.',
          },
        },
      ],
    };

    const renderResult = await renderWithProviders(<MainContent />, {
      uiState: uiState as Partial<UIState>,
    });

    const output = renderResult.lastFrame();
    expect(output).toContain('Initial analysis');
    expect(output).toContain('Planning execution');
    expect(output).toContain('Refining approach');
    expect(output).toMatchSnapshot();
    await expect(renderResult).toMatchSvgSnapshot();
    renderResult.unmount();
  });

  describe('MainContent Tool Output Height Logic', () => {
    // 工具输出的高度约束：ASB 下按可用高度滚动，普通模式按静态区上限。
    const testCases = [
      {
        name: 'ASB mode - Constrained height',
        isAlternateBuffer: true,
        constrainHeight: true,
        shouldShowLine1: false,
        staticAreaMaxItemHeight: 15,
      },
      {
        name: 'Normal mode - Constrained height',
        isAlternateBuffer: false,
        constrainHeight: true,
        // 没有本地 shell 的专用截断：普通模式下工具输出按静态区上限滚动，首行保留。
        shouldShowLine1: true,
        staticAreaMaxItemHeight: 15,
      },
      {
        name: 'Normal mode - Unconstrained height',
        isAlternateBuffer: false,
        constrainHeight: false,
        shouldShowLine1: true,
        staticAreaMaxItemHeight: 15,
      },
    ];

    it.each(testCases)(
      '$name',
      async ({
        isAlternateBuffer,
        constrainHeight,
        shouldShowLine1,
        staticAreaMaxItemHeight,
      }) => {
        vi.mocked(useAlternateBuffer).mockReturnValue(isAlternateBuffer);
        const uiState = {
          ...defaultMockUiState,
          history: [],
          pendingHistoryItems: [
            {
              type: 'tool_group',
              id: -1,
              tools: [
                {
                  callId: 'call_1',
                  name: 'read_file',
                  status: CoreToolCallStatus.Executing,
                  description: 'Running a long command...',
                  // 20 lines of output.
                  // Default max is 15, so Line 1-5 will be truncated/scrolled out if not expanded.
                  resultDisplay: Array.from(
                    { length: 20 },
                    (_, i) => `Line ${i + 1}`,
                  ).join('\n'),
                  confirmationDetails: undefined,
                },
              ],
            },
          ],
          availableTerminalHeight: 30, // In ASB mode, focused shell should get ~28 lines
          staticAreaMaxItemHeight,
          terminalHeight: 50,
          terminalWidth: 100,
          mainAreaWidth: 100,
          thought: null,
          constrainHeight,
          isEditorDialogOpen: false,
          slashCommands: [],
          historyRemountKey: 0,
          cleanUiDetailsVisible: true,
          bannerData: {
            defaultText: '',
            warningText: '',
          },
          bannerVisible: false,
        };

        const { lastFrame, unmount } = await renderWithProviders(
          <MainContent />,
          {
            uiState: uiState as Partial<UIState>,
            config: makeFakeConfig({ useAlternateBuffer: isAlternateBuffer }),
            settings: createMockSettings({
              ui: { useAlternateBuffer: isAlternateBuffer },
            }),
          },
        );

        const output = lastFrame();

        // Sanity checks - Use regex with word boundary to avoid matching "Line 10" etc.
        const line1Regex = /\bLine 1\b/;
        if (shouldShowLine1) {
          expect(output).toMatch(line1Regex);
        } else {
          expect(output).not.toMatch(line1Regex);
        }

        // All cases should show the last line
        expect(output).toContain('Line 20');

        // Snapshots for visual verification
        expect(output).toMatchSnapshot();
        unmount();
      },
    );
  });
});

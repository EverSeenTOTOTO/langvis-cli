/**
 * @license
 * Copyright 2025 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import type React from 'react';
import { Box, Text } from 'ink';
import type { IndividualToolCallDisplay } from '../../types.js';
import { StickyHeader } from '../StickyHeader.js';
import { ToolResultDisplay } from './ToolResultDisplay.js';
import {
  ToolStatusIndicator,
  ToolInfo,
  TrailingIndicator,
  McpProgressIndicator,
  type TextEmphasis,
} from './ToolShared.js';
import {
  CoreToolCallStatus,
  Kind,
  isSubagentProgress,
} from '@google/gemini-cli-core';
import { SUBAGENT_MAX_LINES } from '../../constants.js';
import { useToolActions } from '../../contexts/ToolActionsContext.js';
import { theme } from '../../semantic-colors.js';

export type { TextEmphasis };

/** diff 类产出（编辑调用的要点）——收起时也留着，别的产出等展开再看。 */
function isDiffResult(resultDisplay: string | object | undefined): boolean {
  if (typeof resultDisplay !== 'object' || resultDisplay === null) return false;
  const record = resultDisplay as { fileDiff?: unknown; type?: unknown };
  return 'fileDiff' in record || record.type === 'diff';
}

export interface ToolMessageProps extends IndividualToolCallDisplay {
  availableTerminalHeight?: number;
  terminalWidth: number;
  emphasis?: TextEmphasis;
  renderOutputAsMarkdown?: boolean;
  isFirst: boolean;
  borderColor: string;
  borderDimColor: boolean;
}

export const ToolMessage: React.FC<ToolMessageProps> = ({
  callId,
  name,
  description,
  display,
  resultDisplay,
  status,
  kind,
  availableTerminalHeight,
  terminalWidth,
  emphasis = 'medium',
  renderOutputAsMarkdown = true,
  isFirst,
  borderColor,
  borderDimColor,
  progressMessage,
  originalRequestName,
  progress,
  progressTotal,
}) => {
  const { isExpanded: isExpandedInContext } = useToolActions();

  const isExpanded =
    (isExpandedInContext ? isExpandedInContext(callId) : false) ||
    availableTerminalHeight === undefined;

  // 收起时只留标题行：产出正文要展开（Ctrl+O）才看。
  // 不藏的四类：失败原因、diff（编辑调用的要点）、子 agent 的卡片与进度。
  const showResult =
    isExpanded ||
    status === CoreToolCallStatus.Error ||
    kind === Kind.Agent ||
    isDiffResult(resultDisplay) ||
    isSubagentProgress(resultDisplay);

  const safeTerminalWidth = Math.max(0, Math.floor(terminalWidth || 0));

  return (
    // It is crucial we don't replace this <> with a Box because otherwise the
    // sticky header inside it would be sticky to that box rather than to the
    // parent component of this ToolMessage.
    <>
      <StickyHeader
        width={safeTerminalWidth}
        isFirst={isFirst}
        borderColor={borderColor}
        borderDimColor={borderDimColor}
      >
        <ToolStatusIndicator status={status} name={name} />
        <ToolInfo
          name={name}
          status={status}
          description={description}
          emphasis={emphasis}
          progressMessage={progressMessage}
          originalRequestName={originalRequestName}
          isExpanded={isExpanded}
        />
        {emphasis === 'high' && <TrailingIndicator />}
      </StickyHeader>
      <Box
        width={safeTerminalWidth}
        minWidth={0}
        borderStyle="round"
        borderColor={borderColor}
        borderDimColor={borderDimColor}
        borderTop={false}
        borderBottom={false}
        borderLeft={true}
        borderRight={true}
        paddingX={1}
        flexDirection="column"
      >
        {status === CoreToolCallStatus.Executing && progress !== undefined && (
          <McpProgressIndicator
            progress={progress}
            total={progressTotal}
            message={progressMessage}
            barWidth={20}
          />
        )}
        {!showResult && display?.resultSummary && (
          <Box height={1} overflow="hidden">
            <Text color={theme.text.secondary} wrap="truncate-end">
              → {display.resultSummary}
            </Text>
          </Box>
        )}
        {showResult && (
          <ToolResultDisplay
            resultDisplay={resultDisplay}
            availableTerminalHeight={availableTerminalHeight}
            terminalWidth={safeTerminalWidth}
            renderOutputAsMarkdown={renderOutputAsMarkdown}
            maxLines={
              kind === Kind.Agent && availableTerminalHeight !== undefined
                ? SUBAGENT_MAX_LINES
                : undefined
            }
            overflowDirection={kind === Kind.Agent ? 'bottom' : 'top'}
          />
        )}
      </Box>
    </>
  );
};

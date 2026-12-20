/**
 * @license
 * Copyright 2025 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import type React from 'react';
import { Box, Text } from 'ink';
import { theme } from '../semantic-colors.js';

interface ContextSummaryDisplayProps {
  geminiMdFileCount: number;
  contextFileNames: string[];
  skillCount: number;
  backgroundProcessCount?: number;
}

export const ContextSummaryDisplay: React.FC<ContextSummaryDisplayProps> = ({
  geminiMdFileCount,
  contextFileNames,
  skillCount,
  backgroundProcessCount = 0,
}) => {
  if (
    geminiMdFileCount === 0 &&
    skillCount === 0 &&
    backgroundProcessCount === 0
  ) {
    return null;
  }

  const geminiMdText = (() => {
    if (geminiMdFileCount === 0) {
      return '';
    }
    const allNamesTheSame = new Set(contextFileNames).size < 2;
    const name = allNamesTheSame ? contextFileNames[0] : 'context';
    return `${geminiMdFileCount} ${name} file${
      geminiMdFileCount > 1 ? 's' : ''
    }`;
  })();

  const skillText = (() => {
    if (skillCount === 0) {
      return '';
    }
    return `${skillCount} skill${skillCount > 1 ? 's' : ''}`;
  })();

  const backgroundText = (() => {
    if (backgroundProcessCount === 0) {
      return '';
    }
    return `${backgroundProcessCount} Background process${
      backgroundProcessCount > 1 ? 'es' : ''
    }`;
  })();

  const summaryParts = [geminiMdText, skillText, backgroundText].filter(
    Boolean,
  );

  return (
    <Box paddingX={1} flexDirection="row" flexWrap="wrap">
      {summaryParts.map((part, index) => (
        <Box key={index} flexDirection="row">
          {index > 0 && <Text color={theme.text.secondary}>{' · '}</Text>}
          <Text color={theme.text.secondary}>{part}</Text>
        </Box>
      ))}
    </Box>
  );
};

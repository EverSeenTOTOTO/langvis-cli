/**
 * @license
 * Copyright 2026 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import { Text } from 'ink';
import type { RunUsage } from '@google/gemini-cli-core';
import { theme } from '../semantic-colors.js';

const fmt = (n: number) => n.toLocaleString('en-US');

/**
 * 本轮用量（状态行的一小段）：与运行记录同源的 token 数——服务商回报为准，估算带标注。
 * 没有用量就不渲染：旧服务端不带 runUsage，观测开关关着时也没有。
 */
export const TurnUsageDisplay = ({
  runUsage,
}: {
  runUsage: RunUsage | null | undefined;
}) => {
  if (!runUsage || runUsage.source === 'none') return null;
  const parts = [
    `Turn ${fmt(runUsage.promptTokens)} in`,
    `${fmt(runUsage.completionTokens)} out`,
  ];
  if (runUsage.cachedTokens !== null) {
    parts.push(`cache ${fmt(runUsage.cachedTokens)}`);
  }
  const note =
    runUsage.source === 'estimate'
      ? ' (est.)'
      : runUsage.source === 'mixed'
        ? ' (partly est.)'
        : '';
  return (
    <Text color={theme.text.secondary}>
      {parts.join(' · ')}
      {note}
    </Text>
  );
};

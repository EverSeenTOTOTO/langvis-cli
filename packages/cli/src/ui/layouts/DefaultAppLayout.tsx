/**
 * @license
 * Copyright 2025 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import type React from 'react';
import { Box } from 'ink';
import { Notifications } from '../components/Notifications.js';
import { MainContent } from '../components/MainContent.js';
import { DialogManager } from '../components/DialogManager.js';
import { Composer } from '../components/Composer.js';
import { ExitWarning } from '../components/ExitWarning.js';
import { useUIState } from '../contexts/UIStateContext.js';
import { useAlternateBuffer } from '../hooks/useAlternateBuffer.js';
import { CopyModeWarning } from '../components/CopyModeWarning.js';
import { useInputState } from '../contexts/InputContext.js';

export const DefaultAppLayout: React.FC = () => {
  const uiState = useUIState();
  const { copyModeEnabled } = useInputState();
  const isAlternateBuffer = useAlternateBuffer();

  const { terminalHeight } = uiState;
  // 内联模式下，动态 UI 一旦和终端一样高，Ink 就会整屏重绘（擦掉回滚区、把之前的
  // <Static> 输出重打一遍）。这里让它至少矮一行；内容一时超高时裁掉顶部，保证输入可见。
  // 外层包裹常驻，切换上限不会重挂 <Static>。
  const capInlineHeight = !isAlternateBuffer && uiState.constrainHeight;
  // If in alternate buffer mode, need to leave room to draw the scrollbar on
  // the right side of the terminal.
  return (
    <Box
      flexDirection="column"
      flexShrink={0}
      flexGrow={0}
      maxHeight={capInlineHeight ? Math.max(1, terminalHeight - 1) : undefined}
      overflowY={capInlineHeight ? 'hidden' : undefined}
      justifyContent={capInlineHeight ? 'flex-end' : undefined}
    >
      <Box
        flexDirection="column"
        width={uiState.terminalWidth}
        height={isAlternateBuffer ? terminalHeight : undefined}
        paddingBottom={isAlternateBuffer ? 1 : undefined}
        flexShrink={0}
        flexGrow={0}
        ref={uiState.rootUiRef}
      >
        <MainContent />
        <Box
          flexDirection="column"
          ref={uiState.mainControlsRef}
          flexShrink={0}
          flexGrow={0}
          width={uiState.terminalWidth}
          height={copyModeEnabled ? uiState.stableControlsHeight : undefined}
        >
          <Notifications />
          <CopyModeWarning />

          {uiState.customDialog ? (
            uiState.customDialog
          ) : uiState.dialogsVisible ? (
            <DialogManager
              terminalWidth={uiState.terminalWidth}
              addItem={uiState.historyManager.addItem}
            />
          ) : (
            <Composer isFocused={true} />
          )}

          <ExitWarning />
        </Box>
      </Box>
    </Box>
  );
};

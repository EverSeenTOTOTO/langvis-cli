/**
 * @license
 * Copyright 2026 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import type React from 'react';
import { createContext, useContext } from 'react';

// langvis：本地工具审批（confirm / cancel 走 MessageBus）已随本地工具循环删除，
// 这里只剩工具组的展开/收起状态。

interface ToolActionsContextValue {
  isExpanded: (callId: string) => boolean;
  toggleExpansion: (callId: string) => void;
  toggleAllExpansion: (callIds: string[]) => void;
}

const ToolActionsContext = createContext<ToolActionsContextValue | null>(null);

export const useToolActions = (): ToolActionsContextValue => {
  const context = useContext(ToolActionsContext);
  if (!context) {
    throw new Error('useToolActions must be used within a ToolActionsProvider');
  }
  return context;
};

interface ToolActionsProviderProps {
  children: React.ReactNode;
  isExpanded: (callId: string) => boolean;
  toggleExpansion: (callId: string) => void;
  toggleAllExpansion: (callIds: string[]) => void;
}

export const ToolActionsProvider: React.FC<ToolActionsProviderProps> = (
  props: ToolActionsProviderProps,
) => {
  const { children, isExpanded, toggleExpansion, toggleAllExpansion } = props;

  return (
    <ToolActionsContext.Provider
      value={{
        isExpanded,
        toggleExpansion,
        toggleAllExpansion,
      }}
    >
      {children}
    </ToolActionsContext.Provider>
  );
};

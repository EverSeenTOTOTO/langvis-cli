/**
 * @license
 * Copyright 2026 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import { act, useState, useCallback } from 'react';
import { describe, it, expect } from 'vitest';
import { renderHook } from '../../test-utils/render.js';
import { ToolActionsProvider, useToolActions } from './ToolActionsContext.js';

describe('ToolActionsContext', () => {
  const WrapperReactComp = ({ children }: { children: React.ReactNode }) => {
    const [expandedTools, setExpandedTools] = useState<Set<string>>(new Set());

    const isExpanded = useCallback(
      (callId: string) => expandedTools.has(callId),
      [expandedTools],
    );

    const toggleExpansion = useCallback((callId: string) => {
      setExpandedTools((prev) => {
        const next = new Set(prev);
        if (next.has(callId)) {
          next.delete(callId);
        } else {
          next.add(callId);
        }
        return next;
      });
    }, []);

    const toggleAllExpansion = useCallback((callIds: string[]) => {
      setExpandedTools((prev) => {
        const next = new Set(prev);
        const anyCollapsed = callIds.some((id) => !next.has(id));

        if (anyCollapsed) {
          callIds.forEach((id) => next.add(id));
        } else {
          callIds.forEach((id) => next.delete(id));
        }
        return next;
      });
    }, []);
    return (
      <ToolActionsProvider
        isExpanded={isExpanded}
        toggleExpansion={toggleExpansion}
        toggleAllExpansion={toggleAllExpansion}
      >
        {children}
      </ToolActionsProvider>
    );
  };

  it('expands a single tool on toggleExpansion', async () => {
    const { result } = await renderHook(() => useToolActions(), {
      wrapper: WrapperReactComp,
    });

    act(() => {
      result.current.toggleExpansion('call-1');
    });
    expect(result.current.isExpanded('call-1')).toBe(true);

    act(() => {
      result.current.toggleExpansion('call-1');
    });
    expect(result.current.isExpanded('call-1')).toBe(false);
  });

  describe('toggleAllExpansion', () => {
    it('expands all when none are expanded', async () => {
      const { result } = await renderHook(() => useToolActions(), {
        wrapper: WrapperReactComp,
      });

      act(() => {
        result.current.toggleAllExpansion(['call-1', 'call-2']);
      });

      expect(result.current.isExpanded('call-1')).toBe(true);
      expect(result.current.isExpanded('call-2')).toBe(true);
    });

    it('expands all when some are expanded', async () => {
      const { result } = await renderHook(() => useToolActions(), {
        wrapper: WrapperReactComp,
      });

      act(() => {
        result.current.toggleExpansion('call-1');
      });
      expect(result.current.isExpanded('call-1')).toBe(true);
      expect(result.current.isExpanded('call-2')).toBe(false);

      act(() => {
        result.current.toggleAllExpansion(['call-1', 'call-2']);
      });

      expect(result.current.isExpanded('call-1')).toBe(true);
      expect(result.current.isExpanded('call-2')).toBe(true);
    });

    it('collapses all when all are expanded', async () => {
      const { result } = await renderHook(() => useToolActions(), {
        wrapper: WrapperReactComp,
      });

      act(() => {
        result.current.toggleExpansion('call-1');
        result.current.toggleExpansion('call-2');
      });
      expect(result.current.isExpanded('call-1')).toBe(true);
      expect(result.current.isExpanded('call-2')).toBe(true);

      act(() => {
        result.current.toggleAllExpansion(['call-1', 'call-2']);
      });

      expect(result.current.isExpanded('call-1')).toBe(false);
      expect(result.current.isExpanded('call-2')).toBe(false);
    });
  });
});

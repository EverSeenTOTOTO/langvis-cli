/**
 * @license
 * Copyright 2025 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import { resumeCommand } from './resumeCommand.js';
import type { CommandContext } from './types.js';

describe('resumeCommand', () => {
  it('should open the session browser for bare /resume', async () => {
    const result = await resumeCommand.action?.({} as CommandContext, '');
    expect(result).toEqual({
      type: 'dialog',
      dialog: 'sessionBrowser',
    });
  });

  it('has no local-checkpoint subcommands (history lives on the server)', () => {
    expect(resumeCommand.subCommands ?? []).toEqual([]);
  });
});

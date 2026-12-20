/**
 * @license
 * Copyright 2025 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import { renderWithProviders } from '../../test-utils/render.js';
import { ConfigInitDisplay } from './ConfigInitDisplay.js';
import { describe, it, expect, vi } from 'vitest';
import { Text } from 'ink';

// Mock GeminiSpinner
vi.mock('./GeminiSpinner.js', () => ({
  GeminiSpinner: () => <Text>Spinner</Text>,
}));

describe('ConfigInitDisplay', () => {
  it('renders initial state', async () => {
    const { lastFrame } = await renderWithProviders(<ConfigInitDisplay />);
    expect(lastFrame()).toMatchSnapshot();
  });

  it('renders the given message', async () => {
    const { lastFrame } = await renderWithProviders(
      <ConfigInitDisplay message="Loading langvis..." />,
    );
    expect(lastFrame()).toContain('Loading langvis...');
  });
});

/**
 * @license
 * Copyright 2026 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */
import { defineConfig } from 'vitest/config';

// core-shell 单测（目前只有 langvis 适配层）：直跑源码，不经 dist——cli 的测试解析的是构建产物，
// 改了这里必须先 build 才会在 cli 侧生效。
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
    globals: true,
  },
});

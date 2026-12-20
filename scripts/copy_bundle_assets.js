/**
 * @license
 * Copyright 2025 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

// langvis：上游在这一步拷贝沙箱 profile（.sb）、docs/ 与扩展示例到 bundle/；
// 三者都已随功能删除，这里只保证 bundle/ 目录存在。
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const bundleDir = join(__dirname, '..', 'bundle');

if (!existsSync(bundleDir)) {
  mkdirSync(bundleDir);
}

console.log('Assets copied to bundle/');

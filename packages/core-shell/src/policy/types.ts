/**
 * @license
 * Copyright 2025 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

// 摘自 core/policy/types.ts：策略引擎、规则与安全检查器已删（审批在服务端执行门），
// 只留审批档位与决策枚举给界面和本地 shell 占位判断用。

export enum PolicyDecision {
  ALLOW = 'allow',
  DENY = 'deny',
  ASK_USER = 'ask_user',
}

export enum ApprovalMode {
  DEFAULT = 'default',
  AUTO_EDIT = 'autoEdit',
  YOLO = 'yolo',
  PLAN = 'plan',
}

/**
 * The order of permissiveness for approval modes.
 * Tools allowed in a less permissive mode should also be allowed
 * in more permissive modes.
 */
export const MODES_BY_PERMISSIVENESS = [
  ApprovalMode.PLAN,
  ApprovalMode.DEFAULT,
  ApprovalMode.AUTO_EDIT,
  ApprovalMode.YOLO,
];

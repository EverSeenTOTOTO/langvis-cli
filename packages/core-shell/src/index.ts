/**
 * @license
 * Copyright 2025 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

// core-shell：以 langvis 后端为心脏顶替 @google/gemini-cli-core 的 UI 契约。
// 纯类型/纯函数直接拷自上游；有状态服务为薄壳；按 cli 消费面 tsc 驱动增长。
// langvis/ 目录（协议实现）不在本出口——由 cli 装配层直接引用。

export * from './config/config.js';
export * from './config/agent-loop-context.js';
export * from './config/memory.js';
export * from './config/defaultModelConfigs.js';
export * from './config/models.js';
export {
  tokenLimit,
  DEFAULT_TOKEN_LIMIT,
  GEMMA_4_TOKEN_LIMIT,
} from './config/models.js';
export * from './config/constants.js';
export * from './output/types.js';
export * from './output/json-formatter.js';
export * from './output/stream-json-formatter.js';
export * from './policy/types.js';
export * from './confirmation-bus/types.js';
export * from './commands/types.js';
export * from './core/client.js';
export type { HistoryTurn } from './core/client.js';
export * from './core/logger.js';
export * from './core/turn.js';
export * from './scheduler/types.js';
export { homedir, tmpdir } from './utils/paths.js';
export * from './utils/paths.js';
export * from './utils/checks.js';
export * from './utils/headless.js';
export * from './utils/errors.js';
export * from './utils/fsErrorMessages.js';
export * from './utils/exitCodes.js';
export * from './utils/gitIgnoreParser.js';
export * from './utils/gitUtils.js';
export * from './utils/editor.js';
export * from './utils/fileUtils.js';
export * from './utils/sessionOperations.js';
export * from './utils/planUtils.js';
export * from './utils/fileDiffUtils.js';
export * from './utils/path-validator.js';
export * from './utils/atCommandUtils.js';
export * from './utils/shell-utils.js';
export * from './utils/security.js';
export * from './utils/terminalSerializer.js';
export * from './utils/textUtils.js';
export * from './utils/workspaceContext.js';
export * from './utils/ignorePatterns.js';
export * from './utils/partUtils.js';
export * from './utils/thoughtUtils.js';
export * from './utils/browser.js';
export * from './utils/markdownUtils.js';
export * from './utils/buildFileUtils.js';
export * from './utils/session.js';
export * from './utils/cryptoUtils.js';
export * from './utils/channel.js';
export * from './utils/version.js';
export * from './utils/package.js';
export * from './utils/cache.js';
export * from './utils/pathReader.js';
export * from './utils/stdio.js';
export * from './utils/terminal.js';
export * from './utils/compatibility.js';
export * from './utils/delay.js';
export * from './utils/binaryCheck.js';
export * from './utils/trust.js';
export * from './utils/debugLogger.js';
export * from './utils/events.js';
export * from './utils/ignoreFileParser.js';
export * from './utils/ignorePathUtils.js';
export * from './tools/tools.js';
export * from './tools/tool-error.js';
export * from './tools/tool-names.js';
export * from './tools/memoryTool.js';
export * from './agents/types.js';
export type {
  AgentProtocol,
  AgentEvent,
  AgentEvents,
  AgentEventType,
  AgentSend,
  ContentPart,
  ToolDisplay,
  DisplayContent,
  DisplayText,
  DisplayDiff,
  Trajectory,
  WithMeta,
} from './agent/types.js';
export type { Unsubscribe as AgentUnsubscribe } from './agent/types.js';
export * from './agent/legacy-agent-protocol.js';
export * from './agent/content-utils.js';
export * from './agent/tool-display-utils.js';
export * from './services/chatRecordingService.js';
export * from './services/chatRecordingTypes.js';
export * from './services/fileSystemService.js';
export * from './services/fileDiscoveryService.js';
export * from './services/FolderTrustDiscoveryService.js';
export * from './services/modelConfigService.js';
export * from './services/sessionSummaryUtils.js';
export { Storage } from './config/storage.js';
export * from './config/projectRegistry.js';
export * from './config/storageMigration.js';
export * from './config/injectionService.js';
export * from './resources/resource-registry.js';
export * from './skills/skillLoader.js';
export * from './skills/skillManager.js';
export * from './availability/modelPolicy.js';
export * from './voice/audioRecorder.js';
export * from './voice/transcriptionFactory.js';
export * from './voice/transcriptionProvider.js';
export * from './voice/whisperModelManager.js';
export * from './telemetry/startupProfiler.js';
export * from './telemetry/tool-call-decision.js';
export * from './telemetry/llmRole.js';
export * from './telemetry/uiTelemetry.js';
export * from './tools/read-many-files.js';
export * from './tools/ask-user.js';
export * from './tools/glob.js';
export * from './utils/filesearch/fileSearch.js';
export * from './services/worktreeService.js';
export * from './utils/tool-visibility.js';
export * from './utils/testUtils.js';
export * from './utils/constants.js';
export type { Content, Part, FunctionCall } from '@google/genai';

// ─── langvis 接入面（装配层消费） ───
export {
  langvisClient,
  setLangvisConversation,
  getLangvisConversationId,
} from './langvis/agent-protocol.js';
export { LangvisClient, LangvisNotLoggedInError } from './langvis/client.js';
export type {
  LangvisConversation,
  LangvisJob,
  LangvisMessage,
  LangvisSkill,
  LangvisModel,
  LangvisTurn,
  RunEvent as LangvisRunEvent,
  EnrichedEvent as LangvisEnrichedEvent,
  StreamFrame as LangvisStreamFrame,
  RunUsage,
} from './langvis/types.js';
export { isRunUsage } from './langvis/types.js';
export {
  isLangvisMessageArray,
  langvisMessagesToItems,
  langvisMessagesToRecord,
} from './langvis/messages.js';
export {
  fetchAndCacheLangvisModels,
  fetchAndCacheLangvisSkills,
  getLangvisModelDefinitions,
  setLangvisConversationRecord,
  getLangvisConversationRecord,
  bindLangvisRecordListener,
  getLangvisCurrentModelId,
} from './langvis/models.js';
export { playLangvisAudio } from './langvis/audio.js';
export {
  langvisBaseUrl,
  langvisFileReadPath,
  langvisFileUrl,
} from './langvis/client.js';

/**
 * @license
 * Copyright 2025 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

// langvis：工具执行、审批与调度都在服务端；这里只留 TUI 渲染工具结果所需的形状，
// 以及 @file 读取（ReadManyFilesTool）依赖的最小基类。

import type { FunctionDeclaration, PartListUnion } from '@google/genai';
import { ToolErrorType } from './tool-error.js';
import type { AnsiOutput } from '../utils/terminalSerializer.js';
import type { Question } from '../confirmation-bus/types.js';
import type { ApprovalMode } from '../policy/types.js';
import type { SubagentProgress } from '../agents/types.js';
import type { ToolDisplay } from '../agent/types.js';

export type { ToolDisplay };

/**
 * A single match produced by a grep-like tool result.
 */
export interface GrepMatch {
  filePath: string;
  absolutePath: string;
  lineNumber: number;
  line: string;
  isContext?: boolean;
}

/**
 * Options bag for tool execution.
 */
export interface ExecuteOptions {
  abortSignal: AbortSignal;
  updateOutput?: (output: ToolLiveOutput) => void;
  setExecutionIdCallback?: (executionId: number) => void;
}

/**
 * Represents a validated and ready-to-execute tool call.
 */
export interface ToolInvocation<
  TParams extends object,
  TResult extends ToolResult,
> {
  params: TParams;

  /**
   * Gets a pre-execution description of the tool operation.
   */
  getDescription(): string;

  /**
   * Gets a clean title for display in the UI.
   * If not implemented, the UI may fall back to getDescription().
   */
  getDisplayTitle?(): string;

  /**
   * Gets conversational explanation or secondary metadata.
   */
  getExplanation?(): string;

  /**
   * Determines what file system paths the tool will affect.
   */
  toolLocations(): ToolLocation[];

  /**
   * Executes the tool with the validated parameters.
   */
  execute(options: ExecuteOptions): Promise<TResult>;
}

/**
 * A convenience base class for ToolInvocation.
 */
export abstract class BaseToolInvocation<
  TParams extends object,
  TResult extends ToolResult,
> implements ToolInvocation<TParams, TResult>
{
  constructor(readonly params: TParams) {}

  abstract getDescription(): string;

  getDisplayTitle(): string {
    return this.getDescription();
  }

  getExplanation(): string {
    return '';
  }

  toolLocations(): ToolLocation[] {
    return [];
  }

  abstract execute(options: ExecuteOptions): Promise<TResult>;

  toJSON() {
    return {
      params: this.params,
    };
  }
}

/**
 * A type alias for a tool invocation where the specific parameter and result types are not known.
 */
export type AnyToolInvocation = ToolInvocation<object, ToolResult>;

/**
 * Interface for a tool builder that validates parameters and creates invocations.
 */
export interface ToolBuilder<
  TParams extends object,
  TResult extends ToolResult,
> {
  name: string;
  displayName: string;
  description: string;
  kind: Kind;
  getSchema(modelId?: string): FunctionDeclaration;
  readonly schema: FunctionDeclaration;
  isOutputMarkdown: boolean;
  canUpdateOutput: boolean;
  isReadOnly: boolean;
  build(params: TParams): ToolInvocation<TParams, TResult>;
}

export abstract class DeclarativeTool<
  TParams extends object,
  TResult extends ToolResult,
> implements ToolBuilder<TParams, TResult>
{
  constructor(
    readonly name: string,
    readonly displayName: string,
    readonly description: string,
    readonly kind: Kind,
    readonly parameterSchema: unknown,
    readonly isOutputMarkdown: boolean = true,
    readonly canUpdateOutput: boolean = false,
    readonly extensionName?: string,
    readonly extensionId?: string,
  ) {}

  toJSON() {
    return {
      name: this.name,
      displayName: this.displayName,
      description: this.description,
      kind: this.kind,
      parameterSchema: this.parameterSchema,
    };
  }

  get isReadOnly(): boolean {
    return READ_ONLY_KINDS.includes(this.kind);
  }

  getSchema(_modelId?: string): FunctionDeclaration {
    return {
      name: this.name,
      description: this.description,
      parametersJsonSchema: this.parameterSchema,
    };
  }

  get schema(): FunctionDeclaration {
    return this.getSchema();
  }

  validateToolParams(_params: TParams): string | null {
    return null;
  }

  abstract build(params: TParams): ToolInvocation<TParams, TResult>;

  async buildAndExecute(
    params: TParams,
    signal: AbortSignal,
    updateOutput?: (output: ToolLiveOutput) => void,
    options?: Omit<ExecuteOptions, 'abortSignal' | 'updateOutput'>,
  ): Promise<TResult> {
    const invocation = this.build(params);
    return invocation.execute({
      ...options,
      abortSignal: signal,
      updateOutput,
    });
  }

  private silentBuild(
    params: TParams,
  ): ToolInvocation<TParams, TResult> | Error {
    try {
      return this.build(params);
    } catch (e) {
      if (e instanceof Error) {
        return e;
      }
      return new Error(String(e));
    }
  }

  async validateBuildAndExecute(
    params: TParams,
    abortSignal: AbortSignal,
  ): Promise<ToolResult> {
    const invocationOrError = this.silentBuild(params);
    if (invocationOrError instanceof Error) {
      const errorMessage = invocationOrError.message;
      return {
        llmContent: `Error: Invalid parameters provided. Reason: ${errorMessage}`,
        returnDisplay: errorMessage,
        error: {
          message: errorMessage,
          type: ToolErrorType.INVALID_TOOL_PARAMS,
        },
      };
    }

    try {
      return await invocationOrError.execute({ abortSignal });
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : String(error);
      return {
        llmContent: `Error: Tool call execution failed. Reason: ${errorMessage}`,
        returnDisplay: errorMessage,
        error: {
          message: errorMessage,
          type: ToolErrorType.EXECUTION_FAILED,
        },
      };
    }
  }
}

export abstract class BaseDeclarativeTool<
  TParams extends object,
  TResult extends ToolResult,
> extends DeclarativeTool<TParams, TResult> {
  build(params: TParams): ToolInvocation<TParams, TResult> {
    const validationError = this.validateToolParams(params);
    if (validationError) {
      throw new Error(validationError);
    }
    return this.createInvocation(params);
  }

  override validateToolParams(params: TParams): string | null {
    return this.validateToolParamValues(params);
  }

  protected validateToolParamValues(_params: TParams): string | null {
    // Base implementation can be extended by subclasses.
    return null;
  }

  protected abstract createInvocation(
    params: TParams,
  ): ToolInvocation<TParams, TResult>;
}

/**
 * A type alias for a declarative tool where the specific parameter and result types are not known.
 */
export type AnyDeclarativeTool = DeclarativeTool<object, ToolResult>;

/**
 * Type guard to check if an object is a Tool.
 */
export function isTool(obj: unknown): obj is AnyDeclarativeTool {
  return (
    typeof obj === 'object' &&
    obj !== null &&
    'name' in obj &&
    'build' in obj &&
    // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion
    typeof (obj as AnyDeclarativeTool).build === 'function'
  );
}

export interface ToolResult {
  /**
   * Tool-controlled display information.
   */
  display?: ToolDisplay;
  /**
   * Content meant to be included in LLM history.
   */
  llmContent: PartListUnion;

  /**
   * Markdown string for user display.
   */
  returnDisplay: ToolResultDisplay;

  /**
   * If this property is present, the tool call is considered a failure.
   */
  error?: {
    message: string;
    type?: ToolErrorType;
  };

  /**
   * Optional data payload for passing structured information back to the caller.
   */
  data?: Record<string, unknown>;

  /**
   * Optional request to execute another tool immediately after this one.
   */
  tailToolCallRequest?: {
    name: string;
    args: Record<string, unknown>;
  };
}

export interface TodoList {
  todos: Todo[];
}

export type ToolLiveOutput = string | AnsiOutput | SubagentProgress;

export interface StructuredToolResult {
  summary: string;
}

export function isStructuredToolResult(
  obj: unknown,
): obj is StructuredToolResult {
  return (
    typeof obj === 'object' &&
    obj !== null &&
    'summary' in obj &&
    typeof obj.summary === 'string'
  );
}

export const hasSummary = (res: unknown): res is { summary: string } =>
  isStructuredToolResult(res);

export interface GrepResult extends StructuredToolResult {
  matches: GrepMatch[];
  payload?: string;
}

export interface ListDirectoryResult extends StructuredToolResult {
  files: string[];
  payload?: string;
}

export interface ReadManyFilesResult extends StructuredToolResult {
  files: string[];
  skipped?: Array<{ path: string; reason: string }>;
  include?: string[];
  excludes?: string[];
  targetDir?: string;
  payload?: string;
}

export const isGrepResult = (res: unknown): res is GrepResult =>
  isStructuredToolResult(res) && 'matches' in res && Array.isArray(res.matches);

export const isListResult = (
  res: unknown,
): res is ListDirectoryResult | ReadManyFilesResult =>
  isStructuredToolResult(res) && 'files' in res && Array.isArray(res.files);

export const isReadManyFilesResult = (
  res: unknown,
): res is ReadManyFilesResult => isListResult(res) && 'include' in res;

export type ToolResultDisplay =
  | string
  | FileDiff
  | AnsiOutput
  | TodoList
  | SubagentProgress
  | GrepResult
  | ListDirectoryResult
  | ReadManyFilesResult;

export type TodoStatus =
  | 'pending'
  | 'in_progress'
  | 'completed'
  | 'cancelled'
  | 'blocked';

export interface Todo {
  description: string;
  status: TodoStatus;
}

export interface FileDiff {
  fileDiff: string;
  fileName: string;
  filePath: string;
  originalContent: string | null;
  newContent: string;
  diffStat?: DiffStat;
  isNewFile?: boolean;
  isBuildFile?: boolean;
}

export const isFileDiff = (res: unknown): res is FileDiff =>
  typeof res === 'object' &&
  res !== null &&
  'fileDiff' in res &&
  'fileName' in res &&
  'filePath' in res;

export interface DiffStat {
  model_added_lines: number;
  model_removed_lines: number;
  model_added_chars: number;
  model_removed_chars: number;
  user_added_lines: number;
  user_removed_lines: number;
  user_added_chars: number;
  user_removed_chars: number;
}

export interface ToolEditConfirmationDetails {
  type: 'edit';
  title: string;
  systemMessage?: string;
  onConfirm: (
    outcome: ToolConfirmationOutcome,
    payload?: ToolConfirmationPayload,
  ) => Promise<void>;
  fileName: string;
  filePath: string;
  fileDiff: string;
  originalContent: string | null;
  newContent: string;
  isModifying?: boolean;
  diffStat?: DiffStat;
  isBuildFile?: boolean;
}

export interface ToolEditConfirmationPayload {
  newContent: string;
}

export interface ToolAskUserConfirmationPayload {
  answers: { [questionIndex: string]: string };
}

export interface ToolExitPlanModeConfirmationPayload {
  /** Whether the user approved the plan */
  approved: boolean;
  /** If approved, the approval mode to use for implementation */
  approvalMode?: ApprovalMode;
  /** If rejected, the user's feedback */
  feedback?: string;
}

export type ToolConfirmationPayload =
  | ToolEditConfirmationPayload
  | ToolAskUserConfirmationPayload
  | ToolExitPlanModeConfirmationPayload;

export interface ToolSandboxExpansionConfirmationDetails {
  type: 'sandbox_expansion';
  systemMessage?: string;
  title: string;
  command: string;
  rootCommand: string;
  onConfirm: (outcome: ToolConfirmationOutcome) => Promise<void>;
}

export interface ToolExecuteConfirmationDetails {
  type: 'exec';
  title: string;
  systemMessage?: string;
  onConfirm: (outcome: ToolConfirmationOutcome) => Promise<void>;
  command: string;
  rootCommand: string;
  rootCommands: string[];
  commands?: string[];
  untrustedFlags?: string[];
  modifiedBuildFiles?: string[];
}

export interface ToolMcpConfirmationDetails {
  type: 'mcp';
  title: string;
  systemMessage?: string;
  serverName: string;
  toolName: string;
  toolDisplayName: string;
  toolArgs?: Record<string, unknown>;
  toolDescription?: string;
  toolParameterSchema?: unknown;
  onConfirm: (outcome: ToolConfirmationOutcome) => Promise<void>;
}

export interface ToolInfoConfirmationDetails {
  type: 'info';
  title: string;
  systemMessage?: string;
  onConfirm: (outcome: ToolConfirmationOutcome) => Promise<void>;
  prompt: string;
  urls?: string[];
}

export interface ToolAskUserConfirmationDetails {
  type: 'ask_user';
  title: string;
  systemMessage?: string;
  questions: Question[];
  onConfirm: (
    outcome: ToolConfirmationOutcome,
    payload?: ToolConfirmationPayload,
  ) => Promise<void>;
}

export interface ToolExitPlanModeConfirmationDetails {
  type: 'exit_plan_mode';
  title: string;
  systemMessage?: string;
  planPath: string;
  onConfirm: (
    outcome: ToolConfirmationOutcome,
    payload?: ToolConfirmationPayload,
  ) => Promise<void>;
}

export type ToolCallConfirmationDetails =
  | ToolSandboxExpansionConfirmationDetails
  | ToolEditConfirmationDetails
  | ToolExecuteConfirmationDetails
  | ToolMcpConfirmationDetails
  | ToolInfoConfirmationDetails
  | ToolAskUserConfirmationDetails
  | ToolExitPlanModeConfirmationDetails;

export enum ToolConfirmationOutcome {
  ProceedOnce = 'proceed_once',
  ProceedAlways = 'proceed_always',
  ProceedAlwaysAndSave = 'proceed_always_and_save',
  ProceedAlwaysServer = 'proceed_always_server',
  ProceedAlwaysTool = 'proceed_always_tool',
  ModifyWithEditor = 'modify_with_editor',
  Cancel = 'cancel',
}

export enum Kind {
  Read = 'read',
  Edit = 'edit',
  Delete = 'delete',
  Move = 'move',
  Search = 'search',
  Execute = 'execute',
  Think = 'think',
  Agent = 'agent',
  Fetch = 'fetch',
  Communicate = 'communicate',
  Plan = 'plan',
  SwitchMode = 'switch_mode',
  Other = 'other',
}

// Function kinds that have side effects
export const MUTATOR_KINDS: Kind[] = [
  Kind.Edit,
  Kind.Delete,
  Kind.Move,
  Kind.Execute,
] as const;

// Function kinds that are safe to run in parallel
export const READ_ONLY_KINDS: Kind[] = [
  Kind.Read,
  Kind.Search,
  Kind.Fetch,
] as const;

export interface ToolLocation {
  // Absolute path to the file
  path: string;
  // Which line (if known)
  line?: number;
}

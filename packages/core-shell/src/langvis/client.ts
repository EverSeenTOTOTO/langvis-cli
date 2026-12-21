/**
 * @license
 * Copyright 2025 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

// langvis 后端 HTTP 客户端：cookie-jar fetch + ~/.langvis/cookies.json 持久化登录。

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { CookieJar } from 'tough-cookie';
import { dirname, join } from 'node:path';
import { GEMINI_DIR, homedir } from '../utils/paths.js';
import { debugLogger } from '../utils/debugLogger.js';
import type {
  LangvisConversation,
  LangvisJob,
  LangvisJobStatus,
  LangvisMessage,
  LangvisModel,
  LangvisSkill,
  LangvisTurn,
} from './types.js';

const isJobStatus = (value: unknown): value is LangvisJobStatus =>
  [
    'pending',
    'running',
    'completed',
    'failed',
    'interrupted',
    'cancelled',
  ].some((status) => status === value);

const serverBase = (
  process.env['LANGVIS_SERVER_URL'] ?? 'http://localhost:3000'
).replace(/\/+$/, '');

const cookieStorePath = join(homedir(), GEMINI_DIR, 'cookies.json');

type CookieFetchLike = {
  (url: string, init?: RequestInit): Promise<Response>;
  // fetch-cookie 附带的 tough-cookie jar（声明源与本地依赖不同，按 unknown 收）
  cookieJar: unknown;
};

// JSON 边界解析：宽进严出的唯一收口。
function parseJson<T>(raw: string): T {
  // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion
  return JSON.parse(raw) as T;
}

function asRecord(v: unknown): Record<string, unknown> | undefined {
  return typeof v === 'object' && v !== null
    ? // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion
      (v as Record<string, unknown>)
    : undefined;
}

export class LangvisNotLoggedInError extends Error {
  constructor() {
    super(
      'langvis: not logged in. Run `langvis login` or POST /api/auth/sign-in/email first.',
    );
    this.name = 'LangvisNotLoggedInError';
  }
}

/** 模块级取后端基址（UI 链接拼接用）。 */
export function langvisBaseUrl(): string {
  return serverBase;
}

/** 文件区读取路径（相对服务基址，登录态）：服务端事件里的 filePath 相对文件区根。 */
export function langvisFileReadPath(filePath: string): string {
  return `/api/files/play/${filePath.replace(/^\/+/, '')}`;
}

/** 文件区读取地址（绝对 URL）：服务端要求登录，浏览器打开需带登录态。 */
export function langvisFileUrl(filePath: string): string {
  return `${serverBase}${langvisFileReadPath(filePath)}`;
}

export class LangvisClient {
  private fetchFn: CookieFetchLike | undefined;

  private fromEnvCookie = false;

  private async ensureFetch(): Promise<CookieFetchLike> {
    if (this.fetchFn) return this.fetchFn;
    const fetchCookie = (await import('fetch-cookie')).default;
    let jar: CookieJar | undefined;
    // 宿主注入的会话（服务端 PTY 场景）优先——浏览器会话不落盘覆写本地 cookies.json
    const envCookie = process.env['LANGVIS_SESSION_COOKIE'];
    if (envCookie && envCookie.includes('=')) {
      jar = new CookieJar();
      jar.setCookieSync(envCookie, serverBase);
      this.fromEnvCookie = true;
    }
    if (!jar && existsSync(cookieStorePath)) {
      try {
        jar = CookieJar.deserializeSync(readFileSync(cookieStorePath, 'utf-8'));
      } catch (e) {
        debugLogger.warn('cookie store corrupt, starting fresh', e);
      }
    }
    this.fetchFn = fetchCookie(fetch, jar);
    return this.fetchFn;
  }

  persistCookies(): void {
    if (this.fromEnvCookie) return;
    const jar: unknown = this.fetchFn?.cookieJar;
    if (typeof jar !== 'object' || jar === null) return;
    if (!('serializeSync' in jar)) return;
    const { serializeSync } = jar as { serializeSync?: unknown };
    if (typeof serializeSync !== 'function') return;
    try {
      mkdirSync(dirname(cookieStorePath), { recursive: true });
      writeFileSync(cookieStorePath, JSON.stringify(serializeSync.call(jar)));
    } catch (e) {
      debugLogger.warn('failed persisting cookie store', e);
    }
  }

  private async request<T>(
    path: string,
    init?: RequestInit & { timeoutMs?: number },
  ): Promise<T> {
    const fetchFn = await this.ensureFetch();
    const controller = new AbortController();
    const timer = setTimeout(
      () => controller.abort(),
      init?.timeoutMs ?? 30_000,
    );
    const { method, body } = init ?? {};
    let resp: Response;
    try {
      resp = await fetchFn(`${serverBase}${path}`, {
        method,
        body,
        signal: controller.signal,
        headers: { 'content-type': 'application/json' },
      });
    } finally {
      clearTimeout(timer);
      this.persistCookies();
    }
    if (resp.status === 401) throw new LangvisNotLoggedInError();
    if (!resp.ok) {
      const errBody = await resp.text().catch(() => '');
      throw new Error(
        `langvis ${resp.status} ${path}: ${errBody.slice(0, 300)}`,
      );
    }
    const text = await resp.text();
    // 空响应体（204/void 端点）落为 null 而非 undefined——保持泛型直通
    // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion
    return (text ? parseJson<unknown>(text) : null) as T;
  }

  // ── auth ──

  async signIn(email: string, password: string): Promise<void> {
    try {
      await this.request('/api/auth/sign-in/email', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
    } catch (e) {
      // sign-in 的 401 是「邮箱或密码不对」，不是「未登录」：request() 统一映射成
      // LangvisNotLoggedInError 会让人去修 cookie，实际该查 LANGVIS_EMAIL / LANGVIS_PASSWORD。
      if (e instanceof LangvisNotLoggedInError) {
        throw new Error(
          'langvis: sign-in rejected (401) — 邮箱或密码不对，或该账号在服务端不存在',
        );
      }
      throw e;
    }
  }

  private sessionUserCache: string | null | undefined;

  /** 登录用户邮箱(缓存;未登录 null)。 */
  async sessionUser(): Promise<string | null> {
    if (this.sessionUserCache !== undefined) return this.sessionUserCache;
    const session = await this.request<{ user?: { email?: unknown } } | null>(
      '/api/auth/get-session',
    );
    const email = asRecord(session?.user)?.['email'];
    this.sessionUserCache = typeof email === 'string' ? email : null;
    return this.sessionUserCache;
  }

  /** 未登录抛 LangvisNotLoggedInError。 */
  async requireSession(): Promise<void> {
    if (!(await this.sessionUser())) throw new LangvisNotLoggedInError();
  }

  // ── conversation ──

  async createConversation(
    name: string,
    workspacePath: string,
    config?: Record<string, unknown>,
  ): Promise<LangvisConversation> {
    return this.request('/api/conversation', {
      method: 'POST',
      body: JSON.stringify({ name, config: config ?? {}, workspacePath }),
    });
  }

  async listConversationsByWorkspace(
    workspacePath: string,
  ): Promise<{ conversations: LangvisConversation[] }> {
    return this.request(
      `/api/conversation/workspace?workspacePath=${encodeURIComponent(workspacePath)}`,
    );
  }

  async getConversation(conversationId: string): Promise<LangvisConversation> {
    return this.request(`/api/conversation/${conversationId}`);
  }

  /** 返回迁移后的裸 Message[] 形状（逐项守卫校验）。 */
  async getMessages(
    conversationId: string,
  ): Promise<{ messages: LangvisMessage[] }> {
    const resp = await this.request<unknown>(
      `/api/conversation/${conversationId}/messages`,
    );
    if (!Array.isArray(resp)) {
      throw new Error(
        `langvis: unexpected /messages response shape: ${JSON.stringify(resp).slice(0, 200)}`,
      );
    }
    const messages: LangvisMessage[] = [];
    for (const m of resp) {
      const rec = asRecord(m);
      const id = rec?.['id'];
      const role = rec?.['role'];
      const content = rec?.['content'];
      const createdAt = rec?.['createdAt'];
      if (
        typeof id !== 'string' ||
        typeof role !== 'string' ||
        typeof content !== 'string' ||
        typeof createdAt !== 'string'
      ) {
        throw new Error(
          `langvis: unexpected message shape: ${JSON.stringify(m).slice(0, 200)}`,
        );
      }
      messages.push({
        id,
        role,
        content,
        createdAt,
        ...(typeof rec?.['status'] === 'string'
          ? { status: rec['status'] }
          : {}),
        ...(rec?.['partial'] === true ? { partial: true } : {}),
      });
    }
    return { messages };
  }

  async deleteConversation(conversationId: string): Promise<void> {
    await this.request(`/api/conversation/${conversationId}`, {
      method: 'DELETE',
    });
  }

  // ── rewind（纯对话回退） ──

  /** rewind 点列表：全部 user 消息，新到旧。 */
  async listTurns(conversationId: string): Promise<LangvisTurn[]> {
    const resp = await this.request<unknown>(
      `/api/conversation/${conversationId}/turns`,
    );
    const rec = asRecord(resp);
    const list = rec?.['turns'];
    if (!Array.isArray(list)) return [];
    const out: LangvisTurn[] = [];
    for (const c of list) {
      const r = asRecord(c);
      const messageId = r?.['messageId'];
      if (typeof messageId !== 'string') continue;
      out.push({
        messageId,
        createdAt: typeof r?.['createdAt'] === 'string' ? r['createdAt'] : '',
        userPreview:
          typeof r?.['userPreview'] === 'string' ? r['userPreview'] : '',
      });
    }
    return out;
  }

  /** 截断该 user 消息起的会话（不动文件）。 */
  async rewind(
    conversationId: string,
    messageId: string,
  ): Promise<{ deletedMessages?: number } | null> {
    return this.request(
      `/api/conversation/${conversationId}/rewind/${messageId}`,
      { method: 'POST' },
    );
  }

  /** 全量更新 conversation（PUT；name+config 必填）。 */
  async updateConversation(conversation: LangvisConversation): Promise<void> {
    await this.request(`/api/conversation/${conversation.id}`, {
      method: 'PUT',
      body: JSON.stringify({
        id: conversation.id,
        name: conversation.name,
        config: conversation.config,
      }),
    });
  }

  // ── chat ──

  /** 发消息 = 给会话入队一个 turn（前一个还在跑则排队），返回 turn 锚 messageId（即事件流 streamId）。
   *  clientRequestId 是幂等键：同一键只入队一次（网络失败重发同键不会重复）。 */
  async startChat(
    conversationId: string,
    content: string,
    clientRequestId?: string,
  ): Promise<{ success: boolean; messageId: string; jobId: string }> {
    return this.request(`/api/chat/start/${conversationId}`, {
      method: 'POST',
      body: JSON.stringify({
        conversationId,
        role: 'user',
        content,
        ...(clientRequestId ? { clientRequestId } : {}),
      }),
    });
  }

  /** 会话当前的活跃作业（排队中/在跑）；没有 → null。 */
  async getActiveJob(conversationId: string): Promise<LangvisJob | null> {
    const resp = await this.request<{ job?: unknown } | null>(
      `/api/chat/session/${conversationId}`,
    );
    const job = asRecord(resp?.job);
    const { jobId, turnId, attempt, status, owner } = {
      jobId: job?.['jobId'],
      turnId: job?.['turnId'],
      attempt: job?.['attempt'],
      status: job?.['status'],
      owner: job?.['owner'],
    };
    if (
      typeof jobId !== 'string' ||
      typeof turnId !== 'string' ||
      typeof attempt !== 'number' ||
      !isJobStatus(status)
    ) {
      return null;
    }
    return {
      jobId,
      turnId,
      status,
      attempt,
      owner: typeof owner === 'string' ? owner : null,
    };
  }

  /** 重试已终态（中断/失败/取消）的 turn：服务端开新 attempt，产出经事件流回来。 */
  async retry(
    conversationId: string,
    turnId: string,
  ): Promise<{ success: boolean; jobId: string; attempt: number }> {
    return this.request(`/api/chat/retry/${conversationId}/${turnId}`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
  }

  async cancel(conversationId: string): Promise<void> {
    await this.request(`/api/chat/cancel/${conversationId}`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
  }

  // ── human input (AskUser) ──

  async submitHumanInput(
    runId: string,
    data: Record<string, unknown>,
    requestId?: string,
  ): Promise<void> {
    await this.request(`/api/human-input/${runId}`, {
      method: 'POST',
      body: JSON.stringify({
        runId,
        data,
        action: 'submit',
        ...(requestId && { requestId }),
      }),
    });
  }

  /** 用户明确放弃表单：服务端按取消处理（工具侧视作拒绝，而不是收到一份空答案）。 */
  async cancelHumanInput(runId: string, requestId?: string): Promise<void> {
    await this.request(`/api/human-input/${runId}`, {
      method: 'POST',
      body: JSON.stringify({
        runId,
        data: {},
        action: 'cancel',
        ...(requestId && { requestId }),
      }),
    });
  }

  // ── config surface ──

  async configSchema(): Promise<Record<string, unknown>> {
    return this.request('/api/agent/');
  }

  async skills(): Promise<LangvisSkill[]> {
    return this.request('/api/agent/skills');
  }

  async models(): Promise<LangvisModel[]> {
    const grouped = await this.request<unknown>('/api/models/?type=chat');
    if (!Array.isArray(grouped)) return [];
    const out: LangvisModel[] = [];
    for (const g of grouped) {
      const group = asRecord(g);
      const inner = group?.['models'];
      if (!Array.isArray(inner)) continue;
      // 组名（providerName）在分组外层——下发到每个模型供展示
      const groupName = group?.['providerName'] ?? group?.['providerId'];
      const provider = typeof groupName === 'string' ? groupName : undefined;
      for (const m of inner) {
        const rec = asRecord(m);
        const id = rec?.['id'];
        if (typeof id !== 'string') continue;
        const name = rec?.['name'];
        out.push({
          id,
          name: typeof name === 'string' ? name : undefined,
          provider,
        });
      }
    }
    return out;
  }

  get baseUrl(): string {
    return serverBase;
  }

  /** 认证态的裸 fetch（SSE 流用——需要拿到 body stream 而非 JSON）。 */
  async authedFetch(path: string, init?: RequestInit): Promise<Response> {
    const fetchFn = await this.ensureFetch();
    const resp = await fetchFn(`${serverBase}${path}`, {
      method: init?.method,
      body: init?.body,
      signal: init?.signal,
      headers: { 'content-type': 'application/json' },
    });
    this.persistCookies();
    return resp;
  }
}

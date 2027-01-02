import crypto from 'crypto';
import pool from '@/lib/db';
import { getServerSecret, getServerSecretStatus } from '@/lib/secrets';
import { escapeHtml, notifyDeveloperOnly } from '@/lib/telegram';
import { AiSubscriptionExpiredError, assertAiSubscriptionActive } from './subscription';
import { checkAiBudgetExceeded, isZeroCostModel, recordAiUsage } from './budget';

export type AiProviderKind = 'gemini' | 'openai';

export interface AiDebugContext {
  channel?: string;
  actorKey?: string;
  actorName?: string;
  actorRole?: string;
  userPrompt?: string;
  isDev?: boolean;
}

export class AiReportedError extends Error {
  readonly reported = true;
  constructor(message = AI_GENERIC_ERROR) {
    super(message);
    this.name = 'AiReportedError';
  }
}

export interface AiRuntimeConfig {
  provider: AiProviderKind;
  apiKey: string;
  apiKeys?: string[];
  model: string;
  baseUrl?: string;
}

export interface AiJsonSchemaProperty {
  type: 'string' | 'number' | 'integer' | 'boolean' | 'array' | 'object';
  description?: string;
  enum?: string[];
  nullable?: boolean;
  items?: AiJsonSchemaProperty;
  properties?: Record<string, AiJsonSchemaProperty>;
  required?: string[];
}

export interface AiToolDeclaration {
  name: string;
  description: string;
  parameters: {
    type: 'object';
    properties: Record<string, AiJsonSchemaProperty>;
    required?: string[];
  };
}

export interface AiChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface AiToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

export interface AiLoopCallbacks {
  executeTool: (name: string, args: Record<string, unknown>) => Promise<Record<string, unknown>>;
}

interface GeminiFunctionCallPart {
  functionCall?: {
    id?: string;
    name?: string;
    args?: Record<string, unknown>;
  };
  functionResponse?: {
    id?: string;
    name: string;
    response: { result: Record<string, unknown> };
  };
  text?: string;
  thoughtSignature?: string;
  [key: string]: unknown;
}

interface GeminiContent {
  role: 'user' | 'model';
  parts: GeminiFunctionCallPart[];
}

interface GeminiUsageMetadata {
  promptTokenCount?: number;
  candidatesTokenCount?: number;
  thoughtsTokenCount?: number;
  cachedContentTokenCount?: number;
  promptTokensDetails?: Array<{ modality?: string; tokenCount?: number }>;
}

interface OpenAiToolCall {
  id: string;
  type?: string;
  function?: {
    name?: string;
    arguments?: string;
  };
}

interface OpenAiMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content?: string | null;
  tool_calls?: OpenAiToolCall[];
  tool_call_id?: string;
}

export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
export const ECONOMY_GEMINI_MODEL = 'gemini-3.1-flash-lite';
export const DEFAULT_OPENAI_MODEL = 'gpt-4o-mini';
export const DEFAULT_OPENAI_BASE_URL = 'https://api.openai.com/v1';
export const AI_SUPPORT_HANDLE = '@MitsuSane';
export const AI_GENERIC_ERROR = `Eleven AI тимчасово недоступний. Будь ласка, попередьте ${AI_SUPPORT_HANDLE}.`;

/** Автоматично оновлює застарілі назви Gemini 2.5 на актуальні Gemini 3.x Flash-Lite. */
export function normalizeGeminiModel(raw?: string | null): string {
  const m = String(raw || '').trim();
  if (!m) return DEFAULT_GEMINI_MODEL;
  const low = m.toLowerCase();
  if (low === 'gemini-2.5-flash-lite' || low === 'models/gemini-2.5-flash-lite') {
    return ECONOMY_GEMINI_MODEL;
  }
  if (low === 'gemini-2.5-flash' || low === 'models/gemini-2.5-flash') {
    return DEFAULT_GEMINI_MODEL;
  }
  return m.replace(/^models\//i, '');
}

/** Повертає єдине загальне повідомлення без технічних деталей (ліміти, ключі, HTTP-коди). */
export function withAiSupportNotice(_message?: string): string {
  void _message;
  return AI_GENERIC_ERROR;
}

/**
 * Надсилає детальний технічний звіт ВИКЛЮЧНО розробнику @MitsuSane в Telegram.
 * Іншим адмінам/майстрам/клієнтам ця інформація ніколи не показується.
 */
export async function notifyDevAiError(params: {
  reason: string;
  details?: string;
  status?: number;
  provider?: string;
  model?: string;
  context?: 'chat' | 'voice' | 'config';
  debug?: AiDebugContext;
}): Promise<void> {
  const kind =
    params.status === 429 || /quota|rate limit|resource_exhausted|limit/i.test(params.details || '')
      ? 'Ліміт запитів / квота'
      : params.status === 503 || params.status === 502 || params.status === 504 || /high demand|unavailable|overloaded/i.test(params.details || '')
        ? 'Тимчасове перевантаження серверів (не ліміт і не оплата)'
        : params.status === 401 || params.status === 403
          ? 'Ключ відхилено / немає доступу'
          : params.reason;

  const lines = [
    `🛠 <b>Eleven AI · Приватний звіт</b>`,
    ``,
    `• <b>Подія:</b> ${escapeHtml(kind)}${params.status ? ` (HTTP ${params.status})` : ''}`,
    `• <b>Операція:</b> ${params.context === 'voice' ? 'Голосове розпізнавання' : params.context === 'config' ? 'Перевірка підключення' : 'Чат / інструменти'}`,
  ];

  if (params.debug?.channel || params.debug?.actorName) {
    const who = [params.debug.actorName, params.debug.actorRole ? `(${params.debug.actorRole})` : '']
      .filter(Boolean)
      .join(' ');
    lines.push(
      `• <b>Хто / звідки:</b> ${escapeHtml(who || '—')}${params.debug.channel ? ` · ${escapeHtml(params.debug.channel)}` : ''}`
    );
  }
  if (params.debug?.userPrompt) {
    lines.push(`• <b>Запит:</b> <i>«${escapeHtml(params.debug.userPrompt.slice(0, 300))}»</i>`);
  }
  if (params.provider || params.model) {
    lines.push(`• <b>Рушій:</b> ${escapeHtml([params.provider, params.model].filter(Boolean).join(' · '))}`);
  }
  if (params.details) {
    lines.push(`• <b>Деталі:</b> <code>${escapeHtml(params.details.slice(0, 700))}</code>`);
  }

  const dedupeKey = `${params.context || 'chat'}:${params.status || 0}:${kind}`;
  await notifyDeveloperOnly(lines.join('\n'), dedupeKey).catch(() => {});
}

function throwReportedUpstreamError(params: {
  status: number;
  rawMessage?: string;
  context: 'chat' | 'voice';
  provider: AiProviderKind;
  model: string;
  debug?: AiDebugContext;
}): never {
  console.error(`Eleven AI upstream (${params.context}) HTTP ${params.status}:`, params.rawMessage || '');
  void notifyDevAiError({
    reason: 'Помилка зовнішнього API',
    details: params.rawMessage || `HTTP ${params.status}`,
    status: params.status,
    provider: params.provider,
    model: params.model,
    context: params.context,
    debug: params.debug,
  });
  throw new AiReportedError(AI_GENERIC_ERROR);
}

async function readAiSettings(): Promise<Record<string, string>> {
  try {
    const { rows } = await pool.query(
      `SELECT key, value FROM site_settings WHERE key IN ('ai_provider', 'ai_model', 'ai_base_url')`
    );
    return Object.fromEntries(rows.map((r) => [r.key, String(r.value || '').trim()]));
  } catch {
    return {};
  }
}

class UpstreamAiError extends Error {
  readonly status: number;
  readonly provider: AiProviderKind;
  readonly model: string;
  readonly rawMessage: string;

  constructor(params: { status: number; provider: AiProviderKind; model: string; rawMessage?: string }) {
    super(params.rawMessage || `HTTP ${params.status}`);
    this.name = 'UpstreamAiError';
    this.status = params.status;
    this.provider = params.provider;
    this.model = params.model;
    this.rawMessage = params.rawMessage || `HTTP ${params.status}`;
  }
}

const keyCooldownUntil = new Map<string, number>();

function keyFingerprint(apiKey: string): string {
  return crypto.createHash('sha256').update(apiKey).digest('hex').slice(0, 12);
}

function parseKeyList(...raws: Array<string | null | undefined>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of raws) {
    if (!raw) continue;
    for (const part of String(raw).split(/[\r\n,;]+/)) {
      const clean = part.trim();
      if (clean && !seen.has(clean)) {
        seen.add(clean);
        out.push(clean);
      }
    }
  }
  return out;
}

async function resolveOpenAiKeyPool(): Promise<string[]> {
  const [k1, kBackup, k2] = await Promise.all([
    getServerSecret('openai_api_key', 'OPENAI_API_KEY'),
    getServerSecret('openai_api_key_backup', 'OPENAI_API_KEY_BACKUP'),
    getServerSecret('openai_api_key_2', 'OPENAI_API_KEY_2'),
  ]);
  return parseKeyList(process.env.OPENAI_API_KEYS, k1, kBackup, k2);
}

function orderAvailableKeys(keys: string[]): Array<{ key: string; index: number; fp: string }> {
  const now = Date.now();
  const active: Array<{ key: string; index: number; fp: string }> = [];
  const cooled: Array<{ key: string; index: number; fp: string; until: number }> = [];

  keys.forEach((key, index) => {
    const fp = keyFingerprint(key);
    const until = keyCooldownUntil.get(fp) || 0;
    if (until <= now) {
      active.push({ key, index, fp });
    } else {
      cooled.push({ key, index, fp, until });
    }
  });

  cooled.sort((a, b) => a.until - b.until);
  return [...active, ...cooled.map(({ key, index, fp }) => ({ key, index, fp }))];
}

function isFailoverStatusOrMessage(status: number, rawMessage?: string): boolean {
  if ([0, 401, 402, 403, 408, 429, 500, 502, 503, 504].includes(status)) return true;
  return /quota|limit|credit|exhausted|insufficient|balance|rate|budget|exceeded|overloaded|unavailable|token/i.test(
    rawMessage || ''
  );
}

function cooldownDurationMs(status: number, rawMessage?: string, resetsAt?: string): number {
  if (resetsAt) {
    const resetMs = Date.parse(resetsAt);
    if (Number.isFinite(resetMs) && resetMs > Date.now()) {
      return Math.min(Math.max(resetMs - Date.now(), 60_000), 6 * 3_600_000);
    }
  }
  if (
    status === 401 ||
    status === 402 ||
    status === 403 ||
    /quota|credit|exhausted|insufficient|balance|budget/i.test(rawMessage || '')
  ) {
    return 30 * 60_000;
  }
  if (status === 429 || /rate|limit/i.test(rawMessage || '')) {
    return 15 * 60_000;
  }
  return 2 * 60_000;
}

function stripThinkingTags(raw: string): string {
  return String(raw || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .trim();
}

/** Повертає статус налаштування ШІ без розкриття ключів. */
export async function getAiConfigSummary() {
  const [cfg, geminiStatus, openaiPrimaryStatus, openaiBackupStatus] = await Promise.all([
    readAiSettings(),
    getServerSecretStatus('gemini_api_key', 'GEMINI_API_KEY'),
    getServerSecretStatus('openai_api_key', 'OPENAI_API_KEY'),
    getServerSecretStatus('openai_api_key_backup', 'OPENAI_API_KEY_BACKUP'),
  ]);

  const openaiStatus = openaiPrimaryStatus.configured
    ? openaiPrimaryStatus
    : openaiBackupStatus;

  const preferred = (cfg.ai_provider || 'auto').toLowerCase();
  let activeProvider: AiProviderKind | null = null;
  if (preferred === 'gemini' && geminiStatus.configured) activeProvider = 'gemini';
  else if (preferred === 'openai' && openaiStatus.configured) activeProvider = 'openai';
  else if (geminiStatus.configured) activeProvider = 'gemini';
  else if (openaiStatus.configured) activeProvider = 'openai';

  const activeModel =
    activeProvider === 'openai'
      ? cfg.ai_model || process.env.OPENAI_MODEL || DEFAULT_OPENAI_MODEL
      : normalizeGeminiModel(cfg.ai_model || process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL);

  return {
    configured: !!activeProvider,
    preferredProvider: preferred === 'gemini' || preferred === 'openai' ? preferred : 'auto',
    activeProvider,
    model: activeModel,
    customModel: cfg.ai_model || '',
    baseUrl: cfg.ai_base_url || process.env.OPENAI_BASE_URL || '',
    gemini: geminiStatus,
    openai: openaiStatus,
  };
}

/** Вибирає активний провайдер і ключ (env має пріоритет, інакше server_secrets). */
export async function resolveAiConfig(): Promise<AiRuntimeConfig | null> {
  const [cfg, geminiKey, openaiKeys] = await Promise.all([
    readAiSettings(),
    getServerSecret('gemini_api_key', 'GEMINI_API_KEY'),
    resolveOpenAiKeyPool(),
  ]);

  const preferred = (cfg.ai_provider || 'auto').toLowerCase();

  if (preferred === 'openai' && openaiKeys.length > 0) {
    return {
      provider: 'openai',
      apiKey: openaiKeys[0],
      apiKeys: openaiKeys,
      model: cfg.ai_model || process.env.OPENAI_MODEL || DEFAULT_OPENAI_MODEL,
      baseUrl: (cfg.ai_base_url || process.env.OPENAI_BASE_URL || DEFAULT_OPENAI_BASE_URL).replace(/\/+$/, ''),
    };
  }

  if ((preferred === 'gemini' || preferred === 'auto') && geminiKey) {
    return {
      provider: 'gemini',
      apiKey: geminiKey,
      model: normalizeGeminiModel(cfg.ai_model || process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL),
    };
  }

  if (openaiKeys.length > 0) {
    return {
      provider: 'openai',
      apiKey: openaiKeys[0],
      apiKeys: openaiKeys,
      model: cfg.ai_model || process.env.OPENAI_MODEL || DEFAULT_OPENAI_MODEL,
      baseUrl: (cfg.ai_base_url || process.env.OPENAI_BASE_URL || DEFAULT_OPENAI_BASE_URL).replace(/\/+$/, ''),
    };
  }

  if (geminiKey) {
    return {
      provider: 'gemini',
      apiKey: geminiKey,
      model: normalizeGeminiModel(cfg.ai_model || process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL),
    };
  }

  return null;
}

/** Очищує JSON-схему під формат Gemini functionDeclarations. */
function toGeminiSchema(schema: AiJsonSchemaProperty | AiToolDeclaration['parameters']): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (schema.type) out.type = String(schema.type).toUpperCase();
  if ('description' in schema && schema.description) out.description = schema.description;
  if ('enum' in schema && Array.isArray(schema.enum)) out.enum = schema.enum;
  if ('nullable' in schema && schema.nullable !== undefined) out.nullable = schema.nullable;
  if ('items' in schema && schema.items) out.items = toGeminiSchema(schema.items);
  if (schema.properties && typeof schema.properties === 'object') {
    const props: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(schema.properties)) {
      props[k] = toGeminiSchema(v);
    }
    out.properties = props;
  }
  if (Array.isArray(schema.required) && schema.required.length > 0) {
    out.required = schema.required;
  }
  return out;
}

/** Мінімізує thinking-токени для економії бюджету з урахуванням покоління моделі Gemini. */
function geminiThinkingConfig(model: string): Record<string, unknown> {
  if (/^gemini-2\.5-/i.test(model)) {
    return { thinkingConfig: { thinkingBudget: 0 } };
  }
  if (/^gemini-3/i.test(model)) {
    return { thinkingConfig: { thinkingLevel: 'MINIMAL' } };
  }
  if (/^gemini-(?:4|helium)/i.test(model)) {
    return { thinkingConfig: { thinkingLevel: 'LOW' } };
  }
  return {};
}

function recordGeminiUsage(
  model: string,
  usage: GeminiUsageMetadata | undefined,
  meta: { debug?: AiDebugContext; kind: 'chat' | 'voice'; isUserTurn: boolean }
): void {
  if (!usage) return;
  const audioTokens = Array.isArray(usage.promptTokensDetails)
    ? usage.promptTokensDetails
        .filter((d) => String(d?.modality || '').toUpperCase() === 'AUDIO')
        .reduce((acc, d) => acc + (Number(d?.tokenCount) || 0), 0)
    : 0;
  void recordAiUsage({
    model,
    inputTokens: Number(usage.promptTokenCount) || 0,
    cachedTokens: Number(usage.cachedContentTokenCount) || 0,
    outputTokens: (Number(usage.candidatesTokenCount) || 0) + (Number(usage.thoughtsTokenCount) || 0),
    audioTokens,
    actorKey: meta.debug?.actorKey,
    actorName: meta.debug?.actorName,
    actorRole: meta.debug?.actorRole,
    channel: meta.debug?.channel,
    kind: meta.kind,
    isUserTurn: meta.isUserTurn,
    isDev: Boolean(meta.debug?.isDev),
  });
}

/** Цикл діалогу з інструментами для Google Gemini API (збереження thoughtSignature для Gemini 2.5+). */
async function runGeminiLoop(
  config: AiRuntimeConfig,
  systemPrompt: string,
  history: AiChatMessage[],
  tools: AiToolDeclaration[],
  callbacks: AiLoopCallbacks,
  debug?: AiDebugContext
): Promise<{ text: string; model: string }> {
  const contents: GeminiContent[] = history.map((m) => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: m.content }],
  }));

  const geminiTools =
    tools.length > 0
      ? [
          {
            functionDeclarations: tools.map((t) => ({
              name: t.name,
              description: t.description,
              parameters: toGeminiSchema(t.parameters),
            })),
          },
        ]
      : undefined;

  let activeModel = config.model;

  const callGeminiOnce = async (modelName: string) => {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      modelName
    )}:generateContent`;
    const body: Record<string, unknown> = {
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents,
      generationConfig: {
        temperature: 0.25,
        maxOutputTokens: 1000,
        ...geminiThinkingConfig(modelName),
      },
    };
    if (geminiTools) {
      body.tools = geminiTools;
      body.toolConfig = { functionCallingConfig: { mode: 'AUTO' } };
    }

    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': config.apiKey,
      },
      body: JSON.stringify(body),
    });

    const data = (await res.json().catch(() => ({}))) as {
      error?: { message?: string };
      candidates?: Array<{ content?: { parts?: GeminiFunctionCallPart[] } }>;
      usageMetadata?: GeminiUsageMetadata;
    };
    return { res, data };
  };

  const isTransientStatus = (status: number) =>
    status === 429 || status === 500 || status === 502 || status === 503 || status === 504;

  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  for (let step = 0; step < 8; step++) {
    let { res, data } = await callGeminiOnce(activeModel);

    // Авто-фолбек і повтор при тимчасовому перевантаженні (500/502/503/504), ліміті (429) або недоступній моделі
    if (!res.ok) {
      const siblingModel = activeModel === DEFAULT_GEMINI_MODEL ? ECONOMY_GEMINI_MODEL : DEFAULT_GEMINI_MODEL;
      const shouldTrySibling =
        isTransientStatus(res.status) ||
        (activeModel !== DEFAULT_GEMINI_MODEL && (res.status === 400 || res.status === 403 || res.status === 404));

      if (shouldTrySibling) {
        const fallback = await callGeminiOnce(siblingModel);
        if (fallback.res.ok) {
          activeModel = siblingModel;
          res = fallback.res;
          data = fallback.data;
        } else if (isTransientStatus(fallback.res.status)) {
          // Обидві моделі зловили короткий пік — робимо паузу 900мс і ще одну спробу
          await sleep(900);
          const retry = await callGeminiOnce(DEFAULT_GEMINI_MODEL);
          if (retry.res.ok) {
            activeModel = DEFAULT_GEMINI_MODEL;
            res = retry.res;
            data = retry.data;
          } else {
            res = retry.res;
            data = retry.data;
          }
        }
      }
    }

    if (!res.ok) {
      throwReportedUpstreamError({
        status: res.status,
        rawMessage: data?.error?.message,
        context: 'chat',
        provider: 'gemini',
        model: activeModel,
        debug,
      });
    }

    recordGeminiUsage(activeModel, data.usageMetadata, {
      debug,
      kind: 'chat',
      isUserTurn: step === 0,
    });

    const candidate = data?.candidates?.[0];
    const modelContent = candidate?.content;
    const parts: GeminiFunctionCallPart[] = Array.isArray(modelContent?.parts) ? modelContent.parts : [];

    const functionCalls = parts.filter((p) => p && p.functionCall);
    if (functionCalls.length === 0) {
      const text = parts
        .filter((p): p is GeminiFunctionCallPart & { text: string } => typeof p?.text === 'string')
        .map((p) => p.text)
        .join('')
        .trim();
      return {
        text: text || 'Готово.',
        model: activeModel,
      };
    }

    // Зберігаємо оригінальні parts моделі (включно з thoughtSignature для Gemini 2.5+)
    contents.push({
      role: 'model',
      parts,
    });

    const responseParts: GeminiFunctionCallPart[] = [];
    for (const part of functionCalls) {
      const fc = part.functionCall;
      const fnName = String(fc?.name || '');
      const fnArgs = fc?.args && typeof fc.args === 'object' ? fc.args : {};
      let result: Record<string, unknown>;
      try {
        result = await callbacks.executeTool(fnName, fnArgs);
      } catch (err: unknown) {
        result = { ok: false, error: err instanceof Error ? err.message : 'Tool execution error' };
      }
      responseParts.push({
        functionResponse: {
          ...(fc?.id ? { id: fc.id } : {}),
          name: fnName,
          response: { result },
        },
      });
    }

    contents.push({
      role: 'user',
      parts: responseParts,
    });
  }

  return {
    text: 'Виконав дії, але досяг ліміту кроків. Перевірте результат у календарі або уточніть запит.',
    model: activeModel,
  };
}

/** Цикл діалогу з інструментами для OpenAI-сумісних шлюзів з миттєвою автозаміною ключів при вичерпанні ліміту. */
async function runOpenAiLoop(
  config: AiRuntimeConfig,
  systemPrompt: string,
  history: AiChatMessage[],
  tools: AiToolDeclaration[],
  callbacks: AiLoopCallbacks,
  debug?: AiDebugContext,
  options?: { suppressReport?: boolean }
): Promise<{ text: string; model: string }> {
  const messages: OpenAiMessage[] = [
    { role: 'system', content: systemPrompt },
    ...history.map((m) => ({ role: m.role, content: m.content })),
  ];

  const openaiTools =
    tools.length > 0
      ? tools.map((t) => ({
          type: 'function',
          function: {
            name: t.name,
            description: t.description,
            parameters: t.parameters,
          },
        }))
      : undefined;

  const baseUrl = (config.baseUrl || DEFAULT_OPENAI_BASE_URL).replace(/\/+$/, '');
  const url = `${baseUrl}/chat/completions`;
  const keyPool = config.apiKeys && config.apiKeys.length > 0 ? config.apiKeys : [config.apiKey];

  type OpenAiResp = {
    error?: { message?: string; code?: string; type?: string };
    choices?: Array<{ message?: OpenAiMessage; finish_reason?: string }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number; prompt_tokens_details?: { cached_tokens?: number } };
    free_quota?: { remaining?: number; resets_at?: string };
  };

  for (let step = 0; step < 8; step++) {
    const body: Record<string, unknown> = {
      model: config.model,
      messages,
      temperature: 0.25,
      max_tokens: 2048,
      stream: false,
    };
    if (openaiTools) {
      body.tools = openaiTools;
      body.tool_choice = 'auto';
    }

    const candidates = orderAvailableKeys(keyPool);
    let data: OpenAiResp | null = null;
    let lastStatus = 500;
    let lastError = 'Upstream request failed';

    for (let ci = 0; ci < candidates.length; ci++) {
      const candidate = candidates[ci];
      let res: Response;
      let parsed: OpenAiResp = {};

      try {
        res = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${candidate.key}`,
          },
          body: JSON.stringify(body),
        });
        parsed = (await res.json().catch(() => ({}))) as OpenAiResp;
      } catch (netErr: unknown) {
        lastStatus = 503;
        lastError = netErr instanceof Error ? netErr.message : 'Network error';
        keyCooldownUntil.set(candidate.fp, Date.now() + 2 * 60_000);
        if (ci + 1 < candidates.length) continue;
        break;
      }

      if (res.ok) {
        data = parsed;
        // Якщо квота ключа майже вичерпана — завчасно переводимо наступні запити на резервний ключ
        if (typeof parsed.free_quota?.remaining === 'number' && parsed.free_quota.remaining <= 2000) {
          keyCooldownUntil.set(
            candidate.fp,
            Date.now() + cooldownDurationMs(429, 'quota', parsed.free_quota.resets_at)
          );
          if (candidates.length > 1) {
            void notifyDeveloperOnly(
              `🔄 <b>Eleven AI · Автоперемикання ключа</b>\n\nКлюч #${candidate.index + 1} майже вичерпав денний ліміт — наступні запити автоматично перейдуть на резервний ключ.`,
              `ai-key-proactive:${candidate.index + 1}:${new Date().toISOString().slice(0, 13)}`
            ).catch(() => {});
          }
        }
        break;
      }

      lastStatus = res.status;
      lastError = parsed?.error?.message || `HTTP ${res.status}`;
      const shouldFailover = isFailoverStatusOrMessage(res.status, lastError);
      if (shouldFailover) {
        keyCooldownUntil.set(
          candidate.fp,
          Date.now() + cooldownDurationMs(res.status, lastError, parsed?.free_quota?.resets_at)
        );
      }

      if (shouldFailover && ci + 1 < candidates.length) {
        const nextCand = candidates[ci + 1];
        void notifyDeveloperOnly(
          `🔄 <b>Eleven AI · Автозаміна ключа спрацювала</b>\n\n` +
            `• Ключ #${candidate.index + 1} повернув HTTP ${res.status}\n` +
            `• Автоматично перемкнуто на ключ #${nextCand.index + 1}\n` +
            `• Для користувачів усе пройшло непомітно.`,
          `ai-key-failover:${candidate.index + 1}->${nextCand.index + 1}:${new Date().toISOString().slice(0, 13)}`
        ).catch(() => {});
        continue;
      }
      break;
    }

    if (!data) {
      if (options?.suppressReport) {
        throw new UpstreamAiError({
          status: lastStatus,
          provider: 'openai',
          model: config.model,
          rawMessage: lastError,
        });
      }
      throwReportedUpstreamError({
        status: lastStatus,
        rawMessage: lastError,
        context: 'chat',
        provider: 'openai',
        model: config.model,
        debug,
      });
    }

    if (data.usage) {
      void recordAiUsage({
        model: config.model,
        inputTokens: Number(data.usage.prompt_tokens) || 0,
        cachedTokens: Number(data.usage.prompt_tokens_details?.cached_tokens) || 0,
        outputTokens: Number(data.usage.completion_tokens) || 0,
        actorKey: debug?.actorKey,
        actorName: debug?.actorName,
        actorRole: debug?.actorRole,
        channel: debug?.channel,
        kind: 'chat',
        isUserTurn: step === 0,
        isDev: Boolean(debug?.isDev),
      });
    }

    const msg = data?.choices?.[0]?.message;
    if (!msg) {
      if (options?.suppressReport) {
        throw new UpstreamAiError({
          status: 502,
          provider: 'openai',
          model: config.model,
          rawMessage: 'Порожня відповідь від API',
        });
      }
      void notifyDevAiError({
        reason: 'Порожня відповідь від API',
        provider: 'openai',
        model: config.model,
        context: 'chat',
        debug,
      });
      throw new AiReportedError(AI_GENERIC_ERROR);
    }

    const toolCalls: OpenAiToolCall[] = Array.isArray(msg.tool_calls) ? msg.tool_calls : [];
    if (toolCalls.length === 0) {
      const cleanText = stripThinkingTags(String(msg.content || ''));
      return {
        text: cleanText || 'Готово.',
        model: config.model,
      };
    }

    // Передаємо лише стандартні поля assistant-повідомлення (без reasoning/reasoning_content)
    messages.push({
      role: 'assistant',
      content: msg.content ?? null,
      tool_calls: toolCalls,
    });

    for (const tc of toolCalls) {
      const fnName = String(tc?.function?.name || '');
      let fnArgs: Record<string, unknown> = {};
      try {
        fnArgs = tc?.function?.arguments ? (JSON.parse(tc.function.arguments) as Record<string, unknown>) : {};
      } catch {
        fnArgs = {};
      }
      let result: Record<string, unknown>;
      try {
        result = await callbacks.executeTool(fnName, fnArgs);
      } catch (err: unknown) {
        result = { ok: false, error: err instanceof Error ? err.message : 'Tool execution error' };
      }
      messages.push({
        role: 'tool',
        tool_call_id: tc.id,
        content: JSON.stringify(result),
      });
    }
  }

  return {
    text: 'Виконав дії, але досяг ліміту кроків. Перевірте результат у панелі або уточніть запит.',
    model: config.model,
  };
}

export async function runAiConversation(
  systemPrompt: string,
  history: AiChatMessage[],
  tools: AiToolDeclaration[],
  callbacks: AiLoopCallbacks,
  debug?: AiDebugContext
): Promise<{ text: string; model: string; provider: AiProviderKind }> {
  await assertAiSubscriptionActive();

  const config = await resolveAiConfig();
  if (!config) {
    void notifyDevAiError({
      reason: 'Не налаштовано API-ключ',
      details: 'Відсутній GEMINI_API_KEY / OPENAI_API_KEY у env та server_secrets',
      context: 'chat',
      debug,
    });
    throw new AiReportedError(AI_GENERIC_ERROR);
  }

  const paidPrimary = !isZeroCostModel(config.model);
  if (paidPrimary) {
    const budget = await checkAiBudgetExceeded();
    if (budget.exceeded) {
      throw new AiReportedError(AI_GENERIC_ERROR);
    }
  }

  if (config.provider === 'gemini') {
    const out = await runGeminiLoop(config, systemPrompt, history, tools, callbacks, debug);
    return { ...out, provider: 'gemini' };
  }

  // Основний шлях — OpenAI-сумісний шлюз із пулом ключів; якщо всі ключі вичерпались, тихо страхує Gemini (якщо є)
  const fallbackGeminiKey = await getServerSecret('gemini_api_key', 'GEMINI_API_KEY');
  try {
    const out = await runOpenAiLoop(config, systemPrompt, history, tools, callbacks, debug, {
      suppressReport: Boolean(fallbackGeminiKey),
    });
    return { ...out, provider: 'openai' };
  } catch (err: unknown) {
    if (fallbackGeminiKey && err instanceof UpstreamAiError) {
      const budget = await checkAiBudgetExceeded();
      if (!budget.exceeded) {
        try {
          const fallbackOut = await runGeminiLoop(
            {
              provider: 'gemini',
              apiKey: fallbackGeminiKey,
              model: normalizeGeminiModel(process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL),
            },
            systemPrompt,
            history,
            tools,
            callbacks,
            debug
          );
          return { ...fallbackOut, provider: 'gemini' };
        } catch {
          // runGeminiLoop вже надіслав приватний звіт розробнику та кинув AiReportedError
          throw new AiReportedError(AI_GENERIC_ERROR);
        }
      }
      throwReportedUpstreamError({
        status: err.status,
        rawMessage: err.rawMessage,
        context: 'chat',
        provider: 'openai',
        model: config.model,
        debug,
      });
    }
    throw err;
  }
}

/** Жива перевірка підключеного ключа ШІ (викликається кнопкою «Перевірити» в налаштуваннях). */
export async function testAiConnection(): Promise<{
  ok: boolean;
  provider?: AiProviderKind;
  model?: string;
  reply?: string;
  error?: string;
}> {
  try {
    await assertAiSubscriptionActive();
    const config = await resolveAiConfig();
    if (!config) {
      void notifyDevAiError({
        reason: 'Перевірка підключення: ключ не задано',
        context: 'config',
      });
      return { ok: false, error: AI_GENERIC_ERROR };
    }
    const out = await runAiConversation(
      'You are a connection health check. Reply with exactly: OK',
      [{ role: 'user', content: 'Ping' }],
      [],
      { executeTool: async () => ({ ok: true }) },
      { channel: 'Налаштування (тест)', isDev: true }
    );
    return { ok: true, provider: out.provider, model: out.model, reply: out.text };
  } catch (err: unknown) {
    if (err instanceof AiSubscriptionExpiredError) {
      return { ok: false, error: err.message };
    }
    if (!(err instanceof AiReportedError)) {
      void notifyDevAiError({
        reason: 'Помилка перевірки підключення',
        details: err instanceof Error ? err.message : String(err),
        context: 'config',
      });
    }
    return { ok: false, error: AI_GENERIC_ERROR };
  }
}

const ALLOWED_AUDIO_MIMES = new Set([
  'audio/webm',
  'audio/ogg',
  'audio/mp4',
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/x-wav',
  'audio/aac',
  'audio/x-m4a',
  'audio/m4a',
]);

function normalizeAudioMime(raw: string): string {
  const clean = String(raw || '').split(';')[0].trim().toLowerCase();
  if (clean === 'audio/m4a' || clean === 'audio/x-m4a') return 'audio/mp4';
  if (clean === 'audio/mp3') return 'audio/mpeg';
  if (clean === 'audio/x-wav') return 'audio/wav';
  if (ALLOWED_AUDIO_MIMES.has(clean)) return clean;
  return 'audio/webm';
}

function extForAudioMime(mime: string): string {
  if (mime.includes('ogg')) return 'ogg';
  if (mime.includes('mp4')) return 'm4a';
  if (mime.includes('mpeg')) return 'mp3';
  if (mime.includes('wav')) return 'wav';
  return 'webm';
}

/** Розпізнавання голосу через Gemini Flash-Lite (використовується напряму або коли чат-шлюз не підтримує аудіо). */
async function transcribeWithGemini(params: {
  apiKey: string;
  audioBuffer: Buffer;
  mimeType: string;
  namesHint: string;
  debug?: AiDebugContext;
}): Promise<string> {
  const prompt =
    `Дослівно розпізнай це голосове повідомлення тією мовою, якою говорить користувач (українською або російською). ` +
    `Коректно оформлюй час (наприклад 11:45, 15:00), числа та дати.${params.namesHint} ` +
    `Поверни ЛИШЕ чистий розпізнаний текст без лапок, префіксів чи пояснень. Якщо в записі лише тиша або шум без слів — поверни порожній рядок.`;

  const primaryVoiceModel = DEFAULT_GEMINI_MODEL;

  const callVoice = async (modelName: string) => {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      modelName
    )}:generateContent`;
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': params.apiKey,
      },
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [
              { text: prompt },
              {
                inlineData: {
                  mimeType: params.mimeType,
                  data: params.audioBuffer.toString('base64'),
                },
              },
            ],
          },
        ],
        generationConfig: {
          temperature: 0,
          maxOutputTokens: 400,
          ...geminiThinkingConfig(modelName),
        },
      }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      error?: { message?: string };
      candidates?: Array<{ content?: { parts?: GeminiFunctionCallPart[] } }>;
      usageMetadata?: GeminiUsageMetadata;
    };
    return { res, data };
  };

  let usedVoiceModel = primaryVoiceModel;
  let { res, data } = await callVoice(usedVoiceModel);
  const isTransientVoice = (st: number) => st === 429 || st === 500 || st === 502 || st === 503 || st === 504;
  if (!res.ok && (isTransientVoice(res.status) || res.status === 400 || res.status === 403 || res.status === 404)) {
    const fallbackVoice = usedVoiceModel === DEFAULT_GEMINI_MODEL ? ECONOMY_GEMINI_MODEL : DEFAULT_GEMINI_MODEL;
    const retry = await callVoice(fallbackVoice);
    if (retry.res.ok) {
      usedVoiceModel = fallbackVoice;
      res = retry.res;
      data = retry.data;
    } else if (isTransientVoice(retry.res.status)) {
      await new Promise((r) => setTimeout(r, 900));
      const second = await callVoice(DEFAULT_GEMINI_MODEL);
      if (second.res.ok) {
        usedVoiceModel = DEFAULT_GEMINI_MODEL;
        res = second.res;
        data = second.data;
      } else {
        res = second.res;
        data = second.data;
      }
    }
  }

  if (!res.ok) {
    throwReportedUpstreamError({
      status: res.status,
      rawMessage: data?.error?.message,
      context: 'voice',
      provider: 'gemini',
      model: usedVoiceModel,
      debug: params.debug,
    });
  }

  recordGeminiUsage(usedVoiceModel, data.usageMetadata, {
    debug: params.debug,
    kind: 'voice',
    isUserTurn: false,
  });

  const parts = Array.isArray(data?.candidates?.[0]?.content?.parts) ? data.candidates[0].content.parts : [];
  return parts
    .filter((p): p is GeminiFunctionCallPart & { text: string } => typeof p?.text === 'string')
    .map((p) => p.text)
    .join(' ')
    .trim();
}

/**
 * Розпізнає голосове повідомлення (веб-мікрофон або Telegram voice) українською та російською мовами.
 */
export async function transcribeAudio(params: {
  audioBuffer: Buffer;
  mimeType: string;
  barberNames?: string[];
  debug?: AiDebugContext;
}): Promise<string> {
  await assertAiSubscriptionActive();
  const budget = await checkAiBudgetExceeded();
  if (budget.exceeded) {
    throw new AiReportedError(AI_GENERIC_ERROR);
  }

  const [config, geminiKey] = await Promise.all([
    resolveAiConfig(),
    getServerSecret('gemini_api_key', 'GEMINI_API_KEY'),
  ]);

  if (!config) {
    void notifyDevAiError({
      reason: 'Не налаштовано API-ключ (голос)',
      details: 'Відсутній GEMINI_API_KEY / OPENAI_API_KEY у env та server_secrets',
      context: 'voice',
      debug: params.debug,
    });
    throw new AiReportedError(AI_GENERIC_ERROR);
  }

  const mimeType = normalizeAudioMime(params.mimeType);
  const namesHint =
    params.barberNames && params.barberNames.length > 0
      ? ` Імена майстрів салону: ${params.barberNames.join(', ')}.`
      : '';

  if (config.provider === 'gemini') {
    return transcribeWithGemini({
      apiKey: config.apiKey,
      audioBuffer: params.audioBuffer,
      mimeType,
      namesHint,
      debug: params.debug,
    });
  }

  const baseUrl = (config.baseUrl || DEFAULT_OPENAI_BASE_URL).replace(/\/+$/, '');
  const isOfficialOpenAi = /^https:\/\/api\.openai\.com(\/|$)/i.test(baseUrl);

  // Якщо підключено chat-only шлюз (як-от Inferway), одразу розпізнаємо голос через резервне аудіо-ядро
  if (!isOfficialOpenAi && geminiKey) {
    return transcribeWithGemini({
      apiKey: geminiKey,
      audioBuffer: params.audioBuffer,
      mimeType,
      namesHint,
      debug: params.debug,
    });
  }

  // Альтернативне ядро (сумісний /audio/transcriptions API) з автозаміною ключів та страховкою
  const keyPool = config.apiKeys && config.apiKeys.length > 0 ? config.apiKeys : [config.apiKey];
  const candidates = orderAvailableKeys(keyPool);
  let lastStatus = 500;
  let lastError = 'Audio transcription failed';

  for (let ci = 0; ci < candidates.length; ci++) {
    const candidate = candidates[ci];
    const form = new FormData();
    const bytes = new Uint8Array(params.audioBuffer);
    const blob = new Blob([bytes], { type: mimeType });
    form.append('file', blob, `voice.${extForAudioMime(mimeType)}`);
    form.append('model', 'whisper-1');
    if (namesHint) form.append('prompt', `Eleven Barbershop.${namesHint}`);

    const res = await fetch(`${baseUrl}/audio/transcriptions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${candidate.key}` },
      body: form,
    });
    const data = (await res.json().catch(() => ({}))) as { text?: string; error?: { message?: string } };
    if (res.ok) {
      return String(data?.text || '').trim();
    }

    lastStatus = res.status;
    lastError = data?.error?.message || `HTTP ${res.status}`;
    if ((res.status === 404 || res.status === 405 || res.status === 501) && geminiKey) {
      return transcribeWithGemini({
        apiKey: geminiKey,
        audioBuffer: params.audioBuffer,
        mimeType,
        namesHint,
        debug: params.debug,
      });
    }
    if (isFailoverStatusOrMessage(res.status, lastError) && ci + 1 < candidates.length) {
      continue;
    }
    break;
  }

  if (geminiKey) {
    return transcribeWithGemini({
      apiKey: geminiKey,
      audioBuffer: params.audioBuffer,
      mimeType,
      namesHint,
      debug: params.debug,
    });
  }

  throwReportedUpstreamError({
    status: lastStatus,
    rawMessage: lastError,
    context: 'voice',
    provider: 'openai',
    model: config.model,
    debug: params.debug,
  });
}

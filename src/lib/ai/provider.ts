import pool from '@/lib/db';
import { getServerSecret, getServerSecretStatus } from '@/lib/secrets';

export type AiProviderKind = 'gemini' | 'openai';

export interface AiRuntimeConfig {
  provider: AiProviderKind;
  apiKey: string;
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

export const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';
export const DEFAULT_OPENAI_MODEL = 'gpt-4o-mini';
export const DEFAULT_OPENAI_BASE_URL = 'https://api.openai.com/v1';
export const AI_SUPPORT_HANDLE = '@MitsuSane';

/** Гарантує, що будь-яке повідомлення про помилку чи ліміт ШІ містить контакт розробника для попередження. */
export function withAiSupportNotice(message: string): string {
  const clean = String(message || 'Виникла тимчасова помилка Eleven AI.').trim();
  if (clean.includes(AI_SUPPORT_HANDLE)) return clean;
  const punctuated = /[.!?]$/.test(clean) ? clean : `${clean}.`;
  return `${punctuated} Будь ласка, попередьте ${AI_SUPPORT_HANDLE}.`;
}

function formatUpstreamAiError(status: number, rawMessage?: string, context: 'chat' | 'voice' = 'chat'): string {
  const low = String(rawMessage || '').toLowerCase();
  const isLimit =
    status === 429 ||
    low.includes('quota') ||
    low.includes('rate limit') ||
    low.includes('resource_exhausted') ||
    low.includes('limit');

  if (isLimit) {
    return withAiSupportNotice('Досягнуто ліміт запитів Eleven AI');
  }
  if (status === 401 || status === 403) {
    return withAiSupportNotice('Помилка доступу Eleven AI (ключ відхилено)');
  }
  if (context === 'voice') {
    return withAiSupportNotice(`Не вдалося розпізнати голос (помилка Eleven AI, HTTP ${status})`);
  }
  return withAiSupportNotice(`Помилка сервісу Eleven AI (HTTP ${status})`);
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

/** Повертає статус налаштування ШІ без розкриття ключів. */
export async function getAiConfigSummary() {
  const [cfg, geminiStatus, openaiStatus] = await Promise.all([
    readAiSettings(),
    getServerSecretStatus('gemini_api_key', 'GEMINI_API_KEY'),
    getServerSecretStatus('openai_api_key', 'OPENAI_API_KEY'),
  ]);

  const preferred = (cfg.ai_provider || 'auto').toLowerCase();
  let activeProvider: AiProviderKind | null = null;
  if (preferred === 'gemini' && geminiStatus.configured) activeProvider = 'gemini';
  else if (preferred === 'openai' && openaiStatus.configured) activeProvider = 'openai';
  else if (geminiStatus.configured) activeProvider = 'gemini';
  else if (openaiStatus.configured) activeProvider = 'openai';

  const activeModel =
    cfg.ai_model ||
    (activeProvider === 'openai'
      ? process.env.OPENAI_MODEL || DEFAULT_OPENAI_MODEL
      : process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL);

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
  const [cfg, geminiKey, openaiKey] = await Promise.all([
    readAiSettings(),
    getServerSecret('gemini_api_key', 'GEMINI_API_KEY'),
    getServerSecret('openai_api_key', 'OPENAI_API_KEY'),
  ]);

  const preferred = (cfg.ai_provider || 'auto').toLowerCase();

  if ((preferred === 'gemini' || preferred === 'auto') && geminiKey) {
    return {
      provider: 'gemini',
      apiKey: geminiKey,
      model: cfg.ai_model || process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL,
    };
  }

  if ((preferred === 'openai' || preferred === 'auto') && openaiKey) {
    return {
      provider: 'openai',
      apiKey: openaiKey,
      model: cfg.ai_model || process.env.OPENAI_MODEL || DEFAULT_OPENAI_MODEL,
      baseUrl: (cfg.ai_base_url || process.env.OPENAI_BASE_URL || DEFAULT_OPENAI_BASE_URL).replace(/\/+$/, ''),
    };
  }

  if (geminiKey) {
    return {
      provider: 'gemini',
      apiKey: geminiKey,
      model: cfg.ai_model || process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL,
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

/** Цикл діалогу з інструментами для Google Gemini API (збереження thoughtSignature для Gemini 2.5+). */
async function runGeminiLoop(
  config: AiRuntimeConfig,
  systemPrompt: string,
  history: AiChatMessage[],
  tools: AiToolDeclaration[],
  callbacks: AiLoopCallbacks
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

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    config.model
  )}:generateContent`;

  for (let step = 0; step < 8; step++) {
    const body: Record<string, unknown> = {
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents,
      generationConfig: {
        temperature: 0.25,
        maxOutputTokens: 1600,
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
    };
    if (!res.ok) {
      console.error('AI core error:', res.status, data?.error?.message || '');
      throw new Error(formatUpstreamAiError(res.status, data?.error?.message, 'chat'));
    }

    const candidate = data?.candidates?.[0];
    const modelContent = candidate?.content;
    const parts: GeminiFunctionCallPart[] = Array.isArray(modelContent?.parts) ? modelContent.parts : [];

    const functionCalls = parts.filter((p) => p && p.functionCall);
    if (functionCalls.length === 0) {
      const text = parts
        .filter((p): p is GeminiFunctionCallPart & { text: string } => typeof p?.text === 'string')
        .map((p) => p.text)
        .join('\n')
        .trim();
      return {
        text: text || 'Готово.',
        model: config.model,
      };
    }

    // Зберігаємо оригінальні parts моделі (включно з thoughtSignature для Gemini 2.5!)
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
    model: config.model,
  };
}

/** Цикл діалогу з інструментами для OpenAI / OpenRouter / Groq (OpenAI-compatible API). */
async function runOpenAiLoop(
  config: AiRuntimeConfig,
  systemPrompt: string,
  history: AiChatMessage[],
  tools: AiToolDeclaration[],
  callbacks: AiLoopCallbacks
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

  for (let step = 0; step < 8; step++) {
    const body: Record<string, unknown> = {
      model: config.model,
      messages,
      temperature: 0.25,
      max_tokens: 1600,
    };
    if (openaiTools) {
      body.tools = openaiTools;
      body.tool_choice = 'auto';
    }

    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify(body),
    });

    const data = (await res.json().catch(() => ({}))) as {
      error?: { message?: string };
      choices?: Array<{ message?: OpenAiMessage }>;
    };
    if (!res.ok) {
      console.error('AI alt core error:', res.status, data?.error?.message || '');
      throw new Error(formatUpstreamAiError(res.status, data?.error?.message, 'chat'));
    }

    const msg = data?.choices?.[0]?.message;
    if (!msg) throw new Error(withAiSupportNotice('Порожня відповідь від Eleven AI'));

    const toolCalls: OpenAiToolCall[] = Array.isArray(msg.tool_calls) ? msg.tool_calls : [];
    if (toolCalls.length === 0) {
      return {
        text: String(msg.content || '').trim() || 'Готово.',
        model: config.model,
      };
    }

    messages.push(msg);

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
  callbacks: AiLoopCallbacks
): Promise<{ text: string; model: string; provider: AiProviderKind }> {
  const config = await resolveAiConfig();
  if (!config) {
    throw new Error(withAiSupportNotice('Eleven AI тимчасово не підключений'));
  }

  if (config.provider === 'gemini') {
    const out = await runGeminiLoop(config, systemPrompt, history, tools, callbacks);
    return { ...out, provider: 'gemini' };
  }
  const out = await runOpenAiLoop(config, systemPrompt, history, tools, callbacks);
  return { ...out, provider: 'openai' };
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
    const config = await resolveAiConfig();
    if (!config) {
      return { ok: false, error: withAiSupportNotice('Ключ доступу Eleven AI не налаштовано') };
    }
    const out = await runAiConversation(
      'You are a connection health check. Reply with exactly: OK',
      [{ role: 'user', content: 'Ping' }],
      [],
      { executeTool: async () => ({ ok: true }) }
    );
    return { ok: true, provider: out.provider, model: out.model, reply: out.text };
  } catch (err: unknown) {
    return {
      ok: false,
      error: withAiSupportNotice(err instanceof Error ? err.message : 'Помилка підключення до Eleven AI'),
    };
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

/**
 * Розпізнає голосове повідомлення (веб-мікрофон або Telegram voice) українською та російською мовами.
 */
export async function transcribeAudio(params: {
  audioBuffer: Buffer;
  mimeType: string;
  barberNames?: string[];
}): Promise<string> {
  const config = await resolveAiConfig();
  if (!config) {
    throw new Error(withAiSupportNotice('Eleven AI тимчасово не підключений'));
  }

  const mimeType = normalizeAudioMime(params.mimeType);
  const namesHint =
    params.barberNames && params.barberNames.length > 0
      ? ` Імена майстрів салону: ${params.barberNames.join(', ')}.`
      : '';

  if (config.provider === 'gemini') {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      config.model
    )}:generateContent`;

    const prompt =
      `Дослівно розпізнай це голосове повідомлення тією мовою, якою говорить користувач (українською або російською). ` +
      `Коректно оформлюй час (наприклад 11:45, 15:00), числа та дати.${namesHint} ` +
      `Поверни ЛИШЕ чистий розпізнаний текст без лапок, префіксів чи пояснень. Якщо в записі лише тиша або шум без слів — поверни порожній рядок.`;

    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': config.apiKey,
      },
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [
              { text: prompt },
              {
                inlineData: {
                  mimeType,
                  data: params.audioBuffer.toString('base64'),
                },
              },
            ],
          },
        ],
        generationConfig: {
          temperature: 0,
          maxOutputTokens: 600,
        },
      }),
    });

    const data = (await res.json().catch(() => ({}))) as {
      error?: { message?: string };
      candidates?: Array<{ content?: { parts?: GeminiFunctionCallPart[] } }>;
    };

    if (!res.ok) {
      console.error('AI audio transcribe error:', res.status, data?.error?.message || '');
      throw new Error(formatUpstreamAiError(res.status, data?.error?.message, 'voice'));
    }

    const parts = Array.isArray(data?.candidates?.[0]?.content?.parts) ? data.candidates[0].content.parts : [];
    return parts
      .filter((p): p is GeminiFunctionCallPart & { text: string } => typeof p?.text === 'string')
      .map((p) => p.text)
      .join(' ')
      .trim();
  }

  // Альтернативне ядро (сумісний /audio/transcriptions API)
  const baseUrl = (config.baseUrl || DEFAULT_OPENAI_BASE_URL).replace(/\/+$/, '');
  const form = new FormData();
  const bytes = new Uint8Array(params.audioBuffer);
  const blob = new Blob([bytes], { type: mimeType });
  form.append('file', blob, `voice.${extForAudioMime(mimeType)}`);
  form.append('model', 'whisper-1');
  if (namesHint) form.append('prompt', `Eleven Barbershop.${namesHint}`);

  const res = await fetch(`${baseUrl}/audio/transcriptions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${config.apiKey}` },
    body: form,
  });

  const data = (await res.json().catch(() => ({}))) as { text?: string; error?: { message?: string } };
  if (!res.ok) {
    console.error('AI alt audio transcribe error:', res.status, data?.error?.message || '');
    throw new Error(formatUpstreamAiError(res.status, data?.error?.message, 'voice'));
  }
  return String(data?.text || '').trim();
}

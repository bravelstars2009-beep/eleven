import pool from '@/lib/db';
import { ensureSchema } from '@/lib/schema';
import { salonNow } from '@/lib/clock';
import { escapeHtml, notifyDeveloperOnly, type InlineButton } from '@/lib/telegram';

/** Орієнтовний курс UAH/USD для локального лічильника витрат (із невеликим запасом). */
export const AI_UAH_PER_USD = 43;
export const DEFAULT_AI_BUDGET_CAP_UAH = 50;

export type AiStatsPeriod = 'today' | 'month' | 'all';

export interface AiMonthlyUsage {
  month: string;
  requests: number;
  messages: number;
  inputTokens: number;
  cachedTokens: number;
  outputTokens: number;
  audioTokens: number;
  costUsd: number;
}

export interface AiBudgetStatus extends AiMonthlyUsage {
  costUah: number;
  capUah: number | null; // null = вимкнено
  exceeded: boolean;
}

export interface AiActorStatsRow {
  actorKey: string;
  actorName: string;
  actorRole: string;
  messages: number;
  voiceCount: number;
  apiCalls: number;
  tgMessages: number;
  webMessages: number;
  inputTokens: number;
  cachedTokens: number;
  outputTokens: number;
  audioTokens: number;
  totalTokens: number;
  costUsd: number;
  costUah: number;
  peakSmsPerMin: number;
  peakApiPerMin: number;
}

export interface AiAnalyticsReport {
  period: AiStatsPeriod;
  periodLabel: string;
  capUah: number | null;
  totalMessages: number;
  totalVoice: number;
  totalApiCalls: number;
  totalInputTokens: number;
  totalCachedTokens: number;
  totalOutputTokens: number;
  totalTokens: number;
  totalCostUsd: number;
  totalCostUah: number;
  salonPeakSmsPerMin: number;
  salonPeakApiPerMin: number;
  salonPeakMinute: string | null;
  salonPeakUsers: number;
  actors: AiActorStatsRow[];
}

interface ModelRatesPer1M {
  input: number;
  cached: number;
  audio: number;
  output: number;
}

function ratesForModel(model: string): ModelRatesPer1M {
  const m = String(model || '').toLowerCase();
  if (m.includes('qwen') || m.includes('inferway')) {
    return { input: 0, cached: 0, audio: 0, output: 0 };
  }
  if (m.includes('3.1-flash-lite')) {
    return { input: 0.25, cached: 0.025, audio: 0.50, output: 1.50 };
  }
  if (m.includes('3.5-flash-lite')) {
    return { input: 0.30, cached: 0.03, audio: 0.30, output: 2.50 };
  }
  if (m.includes('2.5-flash-lite')) {
    return { input: 0.10, cached: 0.01, audio: 0.30, output: 0.40 };
  }
  if (m.includes('3.6-flash') || m.includes('3.8-flash')) {
    return { input: 0.75, cached: 0.075, audio: 1.00, output: 3.75 };
  }
  if (m.includes('gpt-4o-mini')) {
    return { input: 0.15, cached: 0.075, audio: 0.60, output: 0.60 };
  }
  return { input: 0.30, cached: 0.03, audio: 0.30, output: 2.50 };
}

export function isZeroCostModel(model: string): boolean {
  const r = ratesForModel(model);
  return r.input === 0 && r.output === 0 && r.audio === 0;
}

export function estimateCallCostUsd(params: {
  model: string;
  inputTokens?: number;
  cachedTokens?: number;
  outputTokens?: number;
  audioTokens?: number;
}): number {
  const r = ratesForModel(params.model);
  const cached = Math.max(0, Number(params.cachedTokens) || 0);
  const audio = Math.max(0, Number(params.audioTokens) || 0);
  const totalIn = Math.max(0, Number(params.inputTokens) || 0);
  const textIn = Math.max(0, totalIn - cached - audio);
  const out = Math.max(0, Number(params.outputTokens) || 0);

  return (
    (textIn * r.input + cached * r.cached + audio * r.audio + out * r.output) /
    1_000_000
  );
}

export async function getAiBudgetCapUah(): Promise<number | null> {
  const { rows } = await pool
    .query<{ value: string }>(`SELECT value FROM site_settings WHERE key = 'ai_budget_cap_uah' LIMIT 1`)
    .catch(() => ({ rows: [] as { value: string }[] }));

  if (!rows.length) return DEFAULT_AI_BUDGET_CAP_UAH;
  const raw = String(rows[0].value || '').trim().toLowerCase();
  if (raw === 'off' || raw === '0' || raw === 'none') return null;
  const num = Number(raw);
  return Number.isFinite(num) && num > 0 ? num : DEFAULT_AI_BUDGET_CAP_UAH;
}

export async function setAiBudgetCapUah(capUah: number | null): Promise<number | null> {
  const val = capUah === null || capUah <= 0 ? 'off' : String(Math.round(capUah));
  await pool.query(
    `INSERT INTO site_settings (key, value) VALUES ('ai_budget_cap_uah', $1)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [val]
  );
  return val === 'off' ? null : Number(val);
}

/** Повертає реальну витрату по ключу за місяць (для жорсткого ліміту 50 грн рахуються ВСІ виклики API). */
export async function getAiMonthlyBudgetStatus(): Promise<AiBudgetStatus> {
  await ensureSchema();
  const month = salonNow().date.slice(0, 7);

  const [aggRes, capUah] = await Promise.all([
    pool
      .query<{
        requests: string;
        messages: string;
        input_tokens: string;
        cached_tokens: string;
        output_tokens: string;
        audio_tokens: string;
        cost_usd: string;
      }>(
        `SELECT
           COUNT(*)::text AS requests,
           COUNT(*) FILTER (WHERE is_user_turn AND is_dev = false)::text AS messages,
           COALESCE(SUM(input_tokens), 0)::text AS input_tokens,
           COALESCE(SUM(cached_tokens), 0)::text AS cached_tokens,
           COALESCE(SUM(output_tokens), 0)::text AS output_tokens,
           COALESCE(SUM(audio_tokens), 0)::text AS audio_tokens,
           COALESCE(SUM(cost_usd), 0)::text AS cost_usd
         FROM ai_usage_events
         WHERE month = $1`,
        [month]
      )
      .catch(() => ({ rows: [] as Array<Record<string, string>> })),
    getAiBudgetCapUah(),
  ]);

  const r = aggRes.rows[0] || {};
  const costUsd = Math.max(0, Number(r.cost_usd) || 0);
  const costUah = Math.round(costUsd * AI_UAH_PER_USD * 100) / 100;
  const exceeded = capUah !== null && costUah >= capUah;

  return {
    month,
    requests: Math.max(0, Number(r.requests) || 0),
    messages: Math.max(0, Number(r.messages) || 0),
    inputTokens: Math.max(0, Number(r.input_tokens) || 0),
    cachedTokens: Math.max(0, Number(r.cached_tokens) || 0),
    outputTokens: Math.max(0, Number(r.output_tokens) || 0),
    audioTokens: Math.max(0, Number(r.audio_tokens) || 0),
    costUsd,
    costUah,
    capUah,
    exceeded,
  };
}

function budgetAlertKeyboard(currentCap: number): InlineButton[][] {
  const nextCap = Math.min(10000, currentCap + 25);
  return [
    [{ text: '📊 Хто витратив? (/stats)', callback_data: 'devsub:stats:month' }],
    [
      { text: `➕ Підняти до ${nextCap} грн`, callback_data: `devsub:budget:${nextCap}` },
      { text: '🔓 Зняти ліміт (Free)', callback_data: 'devsub:budget:off' },
    ],
  ];
}

/**
 * Записує кожен виклик API з привʼязкою до співробітника, хвилини та каналу.
 * Події від @MitsuSane позначаються is_dev=true (не потрапляють у звіт по майстрах /stats),
 * але загальний 50-гривневий ліміт рахує ВСІ реальні виклики API, щоб не вийти за бюджет.
 */
export async function recordAiUsage(params: {
  model: string;
  inputTokens?: number;
  cachedTokens?: number;
  outputTokens?: number;
  audioTokens?: number;
  actorKey?: string;
  actorName?: string;
  actorRole?: string;
  channel?: string;
  kind?: 'chat' | 'voice';
  isUserTurn?: boolean;
  isDev?: boolean;
}): Promise<void> {
  try {
    await ensureSchema();
    const now = salonNow();
    const day = now.date;
    const month = day.slice(0, 7);
    const minuteBucket = `${day} ${now.time}`;
    const deltaUsd = Math.round(estimateCallCostUsd(params) * 1_000_000) / 1_000_000;
    const isDev = Boolean(params.isDev);

    const rawChan = String(params.channel || '').toLowerCase();
    const normalizedChannel = rawChan.includes('telegram') || rawChan === 'tg' ? 'telegram' : 'web';
    const actorName = String(params.actorName || 'Співробітник').trim().slice(0, 80) || 'Співробітник';
    const actorKey =
      String(params.actorKey || '').trim().slice(0, 100) ||
      `name:${actorName.toLowerCase()}`;

    await pool.query(
      `INSERT INTO ai_usage_events
         (day, month, minute_bucket, actor_key, actor_name, actor_role, channel, kind, model,
          input_tokens, cached_tokens, output_tokens, audio_tokens, cost_usd, is_user_turn, is_dev)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
      [
        day,
        month,
        minuteBucket,
        actorKey,
        actorName,
        params.actorRole ? String(params.actorRole).slice(0, 40) : null,
        normalizedChannel,
        params.kind === 'voice' ? 'voice' : 'chat',
        String(params.model || 'unknown').slice(0, 80),
        Math.max(0, Math.round(Number(params.inputTokens) || 0)),
        Math.max(0, Math.round(Number(params.cachedTokens) || 0)),
        Math.max(0, Math.round(Number(params.outputTokens) || 0)),
        Math.max(0, Math.round(Number(params.audioTokens) || 0)),
        deltaUsd,
        Boolean(params.isUserTurn),
        isDev,
      ]
    );

    const status = await getAiMonthlyBudgetStatus();
    if (status.capUah === null) return;

    const pct = Math.round((status.costUah / status.capUah) * 100);
    if (pct >= 80 && pct < 100) {
      const warnKey = `ai_budget_warn80_${month}_${status.capUah}`;
      const { rowCount } = await pool.query(
        `INSERT INTO site_settings (key, value) VALUES ($1, 'sent') ON CONFLICT (key) DO NOTHING`,
        [warnKey]
      );
      if (rowCount) {
        void notifyDeveloperOnly(
          `💸 <b>Eleven AI · Бюджет API (${escapeHtml(month)})</b>\n\n` +
            `Використано <b>${pct}%</b> ліміту: <b>~${status.costUah.toFixed(1)} грн</b> із ${status.capUah} грн (${status.messages} смс салону).`,
          warnKey,
          budgetAlertKeyboard(status.capUah)
        );
      }
    } else if (pct >= 100) {
      const stopKey = `ai_budget_stop100_${month}_${status.capUah}`;
      const { rowCount } = await pool.query(
        `INSERT INTO site_settings (key, value) VALUES ($1, 'sent') ON CONFLICT (key) DO NOTHING`,
        [stopKey]
      );
      if (rowCount) {
        void notifyDeveloperOnly(
          `🛑 <b>Eleven AI · Досягнуто ліміт бюджету (${status.capUah} грн/міс)</b>\n\n` +
            `Витрата за ${escapeHtml(month)}: <b>~${status.costUah.toFixed(1)} грн</b> (~$${status.costUsd.toFixed(2)}).\n` +
            `Усі запити до API автоматично зупинено (у т.ч. твої), щоб не списати зайвого.\n\n` +
            `1-го числа лічильник обнулиться сам, або керуй кнопками нижче:`,
          stopKey,
          budgetAlertKeyboard(status.capUah)
        );
      }
    }
  } catch (err) {
    console.error('recordAiUsage error:', err);
  }
}

/** Перевіряє жорсткий місячний ліміт у грн для ВСІХ (включно з @MitsuSane, щоб не витратити зайвого). */
export async function checkAiBudgetExceeded(): Promise<{ exceeded: boolean; status: AiBudgetStatus }> {
  const status = await getAiMonthlyBudgetStatus();
  if (status.exceeded && status.capUah !== null) {
    const today = salonNow().date;
    void notifyDeveloperOnly(
      `🛑 <b>Eleven AI зупинено лімітом бюджету (${status.capUah} грн/міс)</b>\n\n` +
        `За ${escapeHtml(status.month)} витрачено ~<b>${status.costUah.toFixed(1)} грн</b>.\n` +
        `Подивитися, хто витратив, або змінити ліміт:`,
      `ai-budget-blocked:${today}:${status.capUah}`,
      budgetAlertKeyboard(status.capUah)
    );
  }
  return { exceeded: status.exceeded, status };
}

/** Збирає повну аналітику витрат по кожному співробітнику та пікове навантаження за 1 хвилину. */
export async function getAiAnalyticsReport(period: AiStatsPeriod = 'month'): Promise<AiAnalyticsReport> {
  await ensureSchema();
  const now = salonNow();
  const today = now.date;
  const month = today.slice(0, 7);

  let whereSql = `is_dev = false`;
  const params: string[] = [];
  let periodLabel = 'за весь час';

  if (period === 'today') {
    whereSql += ` AND day = $1`;
    params.push(today);
    const [y, m, d] = today.split('-');
    periodLabel = `сьогодні (${d}.${m}.${y})`;
  } else if (period === 'month') {
    whereSql += ` AND month = $1`;
    params.push(month);
    periodLabel = `за ${month}`;
  }

  const [actorsRes, actorPeaksRes, salonPeakRes, capUah] = await Promise.all([
    pool.query<{
      actor_key: string;
      actor_name: string;
      actor_role: string | null;
      messages: string;
      voice_count: string;
      api_calls: string;
      tg_messages: string;
      web_messages: string;
      input_tokens: string;
      cached_tokens: string;
      output_tokens: string;
      audio_tokens: string;
      cost_usd: string;
    }>(
      `SELECT
         actor_key,
         (ARRAY_AGG(actor_name ORDER BY id DESC))[1] AS actor_name,
         (ARRAY_AGG(actor_role ORDER BY id DESC) FILTER (WHERE actor_role IS NOT NULL))[1] AS actor_role,
         COUNT(*) FILTER (WHERE is_user_turn)::text AS messages,
         COUNT(*) FILTER (WHERE kind = 'voice')::text AS voice_count,
         COUNT(*)::text AS api_calls,
         COUNT(*) FILTER (WHERE is_user_turn AND channel = 'telegram')::text AS tg_messages,
         COUNT(*) FILTER (WHERE is_user_turn AND channel = 'web')::text AS web_messages,
         COALESCE(SUM(input_tokens), 0)::text AS input_tokens,
         COALESCE(SUM(cached_tokens), 0)::text AS cached_tokens,
         COALESCE(SUM(output_tokens), 0)::text AS output_tokens,
         COALESCE(SUM(audio_tokens), 0)::text AS audio_tokens,
         COALESCE(SUM(cost_usd), 0)::text AS cost_usd
       FROM ai_usage_events
       WHERE ${whereSql}
       GROUP BY actor_key
       ORDER BY SUM(cost_usd) DESC, COUNT(*) DESC`,
      params
    ),
    pool.query<{
      actor_key: string;
      peak_sms: string;
      peak_api: string;
    }>(
      `SELECT
         actor_key,
         COALESCE(MAX(sms_in_min), 0)::text AS peak_sms,
         COALESCE(MAX(api_in_min), 0)::text AS peak_api
       FROM (
         SELECT
           actor_key,
           minute_bucket,
           COUNT(*) FILTER (WHERE is_user_turn)::int AS sms_in_min,
           COUNT(*)::int AS api_in_min
         FROM ai_usage_events
         WHERE ${whereSql}
         GROUP BY actor_key, minute_bucket
       ) sub
       GROUP BY actor_key`,
      params
    ),
    pool.query<{
      minute_bucket: string;
      sms_in_min: string;
      api_in_min: string;
      active_users: string;
    }>(
      `SELECT
         minute_bucket,
         COUNT(*) FILTER (WHERE is_user_turn)::text AS sms_in_min,
         COUNT(*)::text AS api_in_min,
         COUNT(DISTINCT actor_key)::text AS active_users
       FROM ai_usage_events
       WHERE ${whereSql}
       GROUP BY minute_bucket
       ORDER BY COUNT(*) DESC, COUNT(*) FILTER (WHERE is_user_turn) DESC
       LIMIT 1`,
      params
    ),
    getAiBudgetCapUah(),
  ]);

  const peakMap = new Map(
    actorPeaksRes.rows.map((r) => [
      r.actor_key,
      { peakSms: Number(r.peak_sms) || 0, peakApi: Number(r.peak_api) || 0 },
    ])
  );

  const actors: AiActorStatsRow[] = actorsRes.rows.map((r) => {
    const inputTokens = Number(r.input_tokens) || 0;
    const cachedTokens = Number(r.cached_tokens) || 0;
    const outputTokens = Number(r.output_tokens) || 0;
    const audioTokens = Number(r.audio_tokens) || 0;
    const costUsd = Number(r.cost_usd) || 0;
    const peaks = peakMap.get(r.actor_key) || { peakSms: 0, peakApi: 0 };
    return {
      actorKey: r.actor_key,
      actorName: r.actor_name || 'Співробітник',
      actorRole: r.actor_role || '',
      messages: Number(r.messages) || 0,
      voiceCount: Number(r.voice_count) || 0,
      apiCalls: Number(r.api_calls) || 0,
      tgMessages: Number(r.tg_messages) || 0,
      webMessages: Number(r.web_messages) || 0,
      inputTokens,
      cachedTokens,
      outputTokens,
      audioTokens,
      totalTokens: inputTokens + outputTokens,
      costUsd,
      costUah: Math.round(costUsd * AI_UAH_PER_USD * 100) / 100,
      peakSmsPerMin: peaks.peakSms,
      peakApiPerMin: peaks.peakApi,
    };
  });

  const totalMessages = actors.reduce((s, a) => s + a.messages, 0);
  const totalVoice = actors.reduce((s, a) => s + a.voiceCount, 0);
  const totalApiCalls = actors.reduce((s, a) => s + a.apiCalls, 0);
  const totalInputTokens = actors.reduce((s, a) => s + a.inputTokens, 0);
  const totalCachedTokens = actors.reduce((s, a) => s + a.cachedTokens, 0);
  const totalOutputTokens = actors.reduce((s, a) => s + a.outputTokens, 0);
  const totalCostUsd = actors.reduce((s, a) => s + a.costUsd, 0);
  const totalCostUah = Math.round(totalCostUsd * AI_UAH_PER_USD * 100) / 100;

  const peakRow = salonPeakRes.rows[0];
  return {
    period,
    periodLabel,
    capUah,
    totalMessages,
    totalVoice,
    totalApiCalls,
    totalInputTokens,
    totalCachedTokens,
    totalOutputTokens,
    totalTokens: totalInputTokens + totalOutputTokens,
    totalCostUsd,
    totalCostUah,
    salonPeakSmsPerMin: Number(peakRow?.sms_in_min) || 0,
    salonPeakApiPerMin: Number(peakRow?.api_in_min) || 0,
    salonPeakMinute: peakRow?.minute_bucket || null,
    salonPeakUsers: Number(peakRow?.active_users) || 0,
    actors,
  };
}

function fmtTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

function fmtMinuteShort(minuteBucket: string | null): string {
  if (!minuteBucket) return '—';
  const [datePart, timePart] = minuteBucket.split(' ');
  const parts = (datePart || '').split('-');
  if (parts.length === 3) {
    return `${parts[2]}.${parts[1]} о ${timePart || ''}`;
  }
  return minuteBucket;
}

/** Будує звіт по кожному співробітнику і піках за хвилину ВИКЛЮЧНО для @MitsuSane. */
export function buildDevStatsView(report: AiAnalyticsReport): {
  text: string;
  keyboard: InlineButton[][];
} {
  const lines: string[] = [
    `📊 <b>Eleven AI · Аналітика (${escapeHtml(report.periodLabel)})</b>`,
    `<i>@MitsuSane не входить у список майстрів (ліміт бюджету захищає всі виклики API).</i>`,
    ``,
  ];

  if (report.totalApiCalls === 0) {
    lines.push(`Поки немає жодного запиту від співробітників салону за цей період.`);
  } else {
    const capPart =
      report.period === 'month' && report.capUah !== null ? ` / ліміт ${report.capUah} грн` : '';
    lines.push(
      `<b>Загалом по салону:</b>`,
      `• <b>Повідомлень:</b> ${report.totalMessages}${report.totalVoice > 0 ? ` (🎙 голос: ${report.totalVoice})` : ''} · API-запитів: ${report.totalApiCalls}`,
      `• <b>Токени:</b> ${fmtTokens(report.totalTokens)} (вх ${fmtTokens(report.totalInputTokens)} · кеш ${fmtTokens(report.totalCachedTokens)} · вих ${fmtTokens(report.totalOutputTokens)})`,
      `• <b>Витрата:</b> ~<b>${report.totalCostUah.toFixed(2)} грн</b> (~$${report.totalCostUsd.toFixed(3)})${capPart}`,
      `• ⚡ <b>Пік салону за 1 хв:</b> <b>${report.salonPeakSmsPerMin} смс/хв</b> (${report.salonPeakApiPerMin} API/хв) · ${escapeHtml(fmtMinuteShort(report.salonPeakMinute))}${report.salonPeakUsers > 1 ? ` · одночасно ${report.salonPeakUsers} чол.` : ''}`,
      ``,
      `<b>По кожному співробітнику:</b>`
    );

    report.actors.slice(0, 15).forEach((a, idx) => {
      const roleTag = a.actorRole ? ` (${escapeHtml(a.actorRole)})` : '';
      const voicePart = a.voiceCount > 0 ? ` · 🎙 ${a.voiceCount}` : '';
      const chanParts: string[] = [];
      if (a.tgMessages > 0) chanParts.push(`TG: ${a.tgMessages}`);
      if (a.webMessages > 0) chanParts.push(`Веб: ${a.webMessages}`);
      const chanStr = chanParts.length ? ` · ${chanParts.join(', ')}` : '';

      lines.push(
        `${idx + 1}. <b>${escapeHtml(a.actorName)}</b>${roleTag}`,
        `   • ${a.messages} смс${voicePart} · пік <b>${a.peakSmsPerMin} смс/хв</b> (${a.peakApiPerMin} API/хв)`,
        `   • ${fmtTokens(a.totalTokens)} ток · ~<b>${a.costUah.toFixed(2)} грн</b>${chanStr}`
      );
    });
  }

  const mark = (p: AiStatsPeriod, label: string) => (report.period === p ? `• ${label} •` : label);
  const keyboard: InlineButton[][] = [
    [
      { text: mark('today', '📅 Сьогодні'), callback_data: 'devsub:stats:today' },
      { text: mark('month', '📆 Місяць'), callback_data: 'devsub:stats:month' },
      { text: mark('all', '🗂 Увесь час'), callback_data: 'devsub:stats:all' },
    ],
    [
      { text: '🔄 Оновити', callback_data: `devsub:stats:${report.period}` },
      { text: '📜 Останні запити', callback_data: 'devsub:last:10' },
    ],
    [{ text: '◀ Підписка і бюджет', callback_data: 'devsub:back' }],
  ];

  return { text: lines.join('\n'), keyboard };
}

export interface RecentAiRequestItem {
  id: number;
  createdAt: string;
  actorName: string;
  actorRole: string;
  channel: 'telegram' | 'web';
  userText: string;
  assistantReply: string | null;
  mutatedActions: string[];
}

const kyivTimeFormatter = new Intl.DateTimeFormat('uk-UA', {
  timeZone: process.env.SALON_TIMEZONE || 'Europe/Kyiv',
  day: '2-digit',
  month: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

function formatKyivShort(isoOrDate: string | Date): string {
  try {
    const dt = isoOrDate instanceof Date ? isoOrDate : new Date(isoOrDate);
    if (Number.isNaN(dt.getTime())) return '';
    return kyivTimeFormatter.format(dt);
  } catch {
    return '';
  }
}

/** Повертає останні N запитів співробітників до Eleven AI (для приватного перегляду @MitsuSane через /last). */
export async function getRecentAiRequests(limit = 10): Promise<RecentAiRequestItem[]> {
  await ensureSchema();
  const safeLimit = Math.max(1, Math.min(20, Math.round(limit)));

  const { rows } = await pool.query<{
    id: number;
    user_text: string;
    created_at: Date | string;
    channel: string;
    actor_email: string | null;
    actor_role: string | null;
    barber_name: string | null;
    staff_name: string | null;
    assistant_reply: string | null;
    actions_json: string | null;
  }>(
    `SELECT
       m.id,
       m.content AS user_text,
       m.created_at,
       c.channel,
       c.actor_email,
       c.actor_role,
       b.name AS barber_name,
       st.name AS staff_name,
       a.content AS assistant_reply,
       a.actions_json
     FROM ai_messages m
     JOIN ai_conversations c ON c.id = m.conversation_id
     LEFT JOIN barbers b ON b.id::text = c.barber_id
     LEFT JOIN staff st ON lower(st.email) = lower(c.actor_email)
     LEFT JOIN LATERAL (
       SELECT am.content, am.actions_json
       FROM ai_messages am
       WHERE am.conversation_id = m.conversation_id
         AND am.id > m.id
         AND am.role = 'assistant'
         AND NOT EXISTS (
           SELECT 1 FROM ai_messages u2
           WHERE u2.conversation_id = m.conversation_id
             AND u2.role = 'user'
             AND u2.id > m.id
             AND u2.id < am.id
         )
       ORDER BY am.id ASC
       LIMIT 1
     ) a ON true
     WHERE m.role = 'user'
     ORDER BY m.id DESC
     LIMIT $1`,
    [safeLimit]
  );

  return rows.map((r) => {
    let mutatedActions: string[] = [];
    if (r.actions_json) {
      try {
        const parsed = JSON.parse(r.actions_json) as Array<{ label?: string; mutated?: boolean }>;
        if (Array.isArray(parsed)) {
          mutatedActions = parsed
            .filter((x) => x && x.mutated && x.label)
            .map((x) => String(x.label));
        }
      } catch {
        /* ignore */
      }
    }

    return {
      id: Number(r.id),
      createdAt: formatKyivShort(r.created_at),
      actorName: String(r.barber_name || r.staff_name || r.actor_email || 'Співробітник'),
      actorRole: String(r.actor_role || ''),
      channel: r.channel === 'telegram' ? 'telegram' : 'web',
      userText: String(r.user_text || '').trim(),
      assistantReply: r.assistant_reply ? String(r.assistant_reply).trim() : null,
      mutatedActions,
    };
  });
}

/** Будує звіт останніх запитів до Eleven AI ВИКЛЮЧНО для @MitsuSane. */
export function buildDevLastView(items: RecentAiRequestItem[], limit = 10): {
  text: string;
  keyboard: InlineButton[][];
} {
  const lines: string[] = [`📜 <b>Eleven AI · Останні ${limit} запитів</b>`, ``];

  if (!items.length) {
    lines.push(`Поки немає збережених запитів.`);
  } else {
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      const chan = it.channel === 'telegram' ? 'TG' : 'Веб';
      const promptShort = it.userText.replace(/\s+/g, ' ').slice(0, 220);
      const statusLine = it.assistantReply
        ? it.mutatedActions.length > 0
          ? `✅ <i>${escapeHtml(it.mutatedActions.join(' · ').slice(0, 140))}</i>`
          : `✅ <i>${escapeHtml(it.assistantReply.replace(/\s+/g, ' ').slice(0, 120))}</i>`
        : `⚠️ <b>Без відповіді (збій на етапі відповіді)</b>`;

      const block =
        `${i + 1}. <b>${escapeHtml(it.actorName)}</b> · ${escapeHtml(it.createdAt)} · ${chan}\n` +
        `   💬 «${escapeHtml(promptShort)}»\n` +
        `   ${statusLine}`;

      if (lines.join('\n').length + block.length > 3750) break;
      lines.push(block);
    }
  }

  const keyboard: InlineButton[][] = [
    [
      { text: '🔄 Оновити', callback_data: `devsub:last:${limit}` },
      { text: '📊 Статистика', callback_data: 'devsub:stats:month' },
    ],
    [{ text: '◀ Підписка і бюджет', callback_data: 'devsub:back' }],
  ];

  return { text: lines.join('\n'), keyboard };
}

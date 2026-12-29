import pool from '@/lib/db';
import { salonNow } from '@/lib/clock';
import { escapeHtml, notifyDeveloperOnly } from '@/lib/telegram';

/** Орієнтовний курс UAH/USD для локального лічильника витрат (із невеликим запасом). */
export const AI_UAH_PER_USD = 43;
export const DEFAULT_AI_BUDGET_CAP_UAH = 50;

export interface AiMonthlyUsage {
  month: string;
  requests: number;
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

interface ModelRatesPer1M {
  input: number;
  cached: number;
  audio: number;
  output: number;
}

function ratesForModel(model: string): ModelRatesPer1M {
  const m = String(model || '').toLowerCase();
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

function currentMonthKey(): { month: string; key: string } {
  const month = salonNow().date.slice(0, 7); // YYYY-MM
  return { month, key: `ai_usage_${month}` };
}

function parseUsageRow(month: string, raw?: string | null): AiMonthlyUsage {
  const empty: AiMonthlyUsage = {
    month,
    requests: 0,
    inputTokens: 0,
    cachedTokens: 0,
    outputTokens: 0,
    audioTokens: 0,
    costUsd: 0,
  };
  if (!raw) return empty;
  try {
    const parsed = JSON.parse(raw) as Partial<AiMonthlyUsage>;
    return {
      month,
      requests: Math.max(0, Number(parsed.requests) || 0),
      inputTokens: Math.max(0, Number(parsed.inputTokens) || 0),
      cachedTokens: Math.max(0, Number(parsed.cachedTokens) || 0),
      outputTokens: Math.max(0, Number(parsed.outputTokens) || 0),
      audioTokens: Math.max(0, Number(parsed.audioTokens) || 0),
      costUsd: Math.max(0, Number(parsed.costUsd) || 0),
    };
  } catch {
    return empty;
  }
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

export async function getAiMonthlyBudgetStatus(): Promise<AiBudgetStatus> {
  const { month, key } = currentMonthKey();
  const [{ rows }, capUah] = await Promise.all([
    pool
      .query<{ value: string }>(`SELECT value FROM site_settings WHERE key = $1 LIMIT 1`, [key])
      .catch(() => ({ rows: [] as { value: string }[] })),
    getAiBudgetCapUah(),
  ]);

  const usage = parseUsageRow(month, rows[0]?.value);
  const costUah = Math.round(usage.costUsd * AI_UAH_PER_USD * 100) / 100;
  const exceeded = capUah !== null && costUah >= capUah;

  return {
    ...usage,
    costUah,
    capUah,
    exceeded,
  };
}

/** Записує фактичні токени відповіді API у місячний лічильник та попереджає @MitsuSane на 80% / 100% бюджету. */
export async function recordAiUsage(params: {
  model: string;
  inputTokens?: number;
  cachedTokens?: number;
  outputTokens?: number;
  audioTokens?: number;
}): Promise<void> {
  try {
    const { month, key } = currentMonthKey();
    const deltaUsd = estimateCallCostUsd(params);
    const { rows } = await pool.query<{ value: string }>(
      `SELECT value FROM site_settings WHERE key = $1 LIMIT 1`,
      [key]
    );
    const cur = parseUsageRow(month, rows[0]?.value);
    const next: AiMonthlyUsage = {
      month,
      requests: cur.requests + 1,
      inputTokens: cur.inputTokens + Math.max(0, Number(params.inputTokens) || 0),
      cachedTokens: cur.cachedTokens + Math.max(0, Number(params.cachedTokens) || 0),
      outputTokens: cur.outputTokens + Math.max(0, Number(params.outputTokens) || 0),
      audioTokens: cur.audioTokens + Math.max(0, Number(params.audioTokens) || 0),
      costUsd: Math.round((cur.costUsd + deltaUsd) * 1_000_000) / 1_000_000,
    };

    await pool.query(
      `INSERT INTO site_settings (key, value) VALUES ($1, $2)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      [key, JSON.stringify(next)]
    );

    const capUah = await getAiBudgetCapUah();
    if (capUah === null) return;

    const costUah = Math.round(next.costUsd * AI_UAH_PER_USD * 10) / 10;
    const pct = Math.round((costUah / capUah) * 100);

    if (pct >= 80 && pct < 100) {
      const warnKey = `ai_budget_warn80_${month}`;
      const { rowCount } = await pool.query(
        `INSERT INTO site_settings (key, value) VALUES ($1, 'sent') ON CONFLICT (key) DO NOTHING`,
        [warnKey]
      );
      if (rowCount) {
        void notifyDeveloperOnly(
          `💸 <b>Eleven AI · Бюджет API (${escapeHtml(month)})</b>\n\n` +
            `Використано <b>${pct}%</b> ліміту: <b>~${costUah} грн</b> із ${capUah} грн (${next.requests} запитів).\n` +
            `<i>Якщо ключ на безкоштовному тарифі Google AI Studio — списання $0; змінити ліміт: <code>/budget 100</code> або <code>/budget off</code>.</i>`,
          warnKey
        );
      }
    } else if (pct >= 100) {
      const stopKey = `ai_budget_stop100_${month}`;
      const { rowCount } = await pool.query(
        `INSERT INTO site_settings (key, value) VALUES ($1, 'sent') ON CONFLICT (key) DO NOTHING`,
        [stopKey]
      );
      if (rowCount) {
        void notifyDeveloperOnly(
          `🛑 <b>Eleven AI · Досягнуто ліміт бюджету (${capUah} грн/міс)</b>\n\n` +
            `Орієнтовна витрата за ${escapeHtml(month)}: <b>~${costUah} грн</b> (~$${next.costUsd.toFixed(2)}, ${next.requests} запитів).\n` +
            `Запити до API автоматично зупинено, щоб не вийти за бюджет.\n\n` +
            `Змінити ліміт: <code>/budget 80</code> або <code>/budget off</code> (якщо на Free Tier).`,
          stopKey
        );
      }
    }
  } catch {
    /* non-critical */
  }
}

/** Видаляє будь-які зайві витрати: якщо місячний ліміт у грн вичерпано — повертає статус перевищення. */
export async function checkAiBudgetExceeded(): Promise<{ exceeded: boolean; status: AiBudgetStatus }> {
  const status = await getAiMonthlyBudgetStatus();
  if (status.exceeded) {
    const today = salonNow().date;
    void notifyDeveloperOnly(
      `🛑 <b>Eleven AI заблоковано лімітом бюджету</b>\n\n` +
        `За ${escapeHtml(status.month)} нараховано ~<b>${status.costUah.toFixed(1)} грн</b> (ліміт: ${status.capUah} грн).\n` +
        `Щоб підняти або зняти ліміт: <code>/budget 80</code> або <code>/budget off</code>.`,
      `ai-budget-blocked:${today}`
    );
  }
  return { exceeded: status.exceeded, status };
}

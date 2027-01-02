import pool from '@/lib/db';
import { salonNow } from '@/lib/clock';
import { escapeHtml, notifyDeveloperOnly, type InlineButton } from '@/lib/telegram';
import type { AiBudgetStatus } from './budget';

export const AI_SUBSCRIPTION_EXPIRED_MESSAGE =
  'Підписка на Eleven AI завершилась. Для продовження доступу оплатіть наступний місяць та зверніться до @MitsuSane.';

export const AI_SUBSCRIPTION_PAUSED_MESSAGE =
  'Доступ до Eleven AI тимчасово призупинено. Для продовження оплатіть підписку та зверніться до @MitsuSane.';

export interface AiSubscriptionStatus {
  active: boolean;
  expired: boolean;
  paused: boolean;
  unlimited: boolean;
  until: string | null;
  untilFormatted: string | null;
  daysLeft: number | null;
  userMessage: string | null;
}

export class AiSubscriptionExpiredError extends Error {
  readonly status: AiSubscriptionStatus;
  constructor(status: AiSubscriptionStatus) {
    super(status.userMessage || AI_SUBSCRIPTION_EXPIRED_MESSAGE);
    this.name = 'AiSubscriptionExpiredError';
    this.status = status;
  }
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Перевіряє, чи є рядок коректною календарною датою YYYY-MM-DD. */
export function isValidISODate(raw: string): boolean {
  if (!ISO_DATE_RE.test(raw)) return false;
  const [y, m, d] = raw.split('-').map(Number);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/** Приймає YYYY-MM-DD або DD.MM.YYYY та повертає YYYY-MM-DD (або null). */
export function parseFlexibleDateISO(raw: string): string | null {
  const s = String(raw || '').trim();
  if (isValidISODate(s)) return s;
  const dmy = s.match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
  if (dmy) {
    const iso = `${dmy[3]}-${dmy[2]}-${dmy[1]}`;
    return isValidISODate(iso) ? iso : null;
  }
  return null;
}

/** Форматує YYYY-MM-DD у вигляді DD.MM.YYYY. */
export function formatDateDDMMYYYY(iso: string | null): string | null {
  if (!iso || !ISO_DATE_RE.test(iso)) return null;
  const [y, m, d] = iso.split('-');
  return `${d}.${m}.${y}`;
}

/** Додає календарні місяці до дати YYYY-MM-DD без переповнення кінця місяця. */
export function addCalendarMonthsISO(isoDate: string, months: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const totalMonths = y * 12 + (m - 1) + months;
  const ny = Math.floor(totalMonths / 12);
  const nm = ((totalMonths % 12) + 12) % 12;
  const lastDay = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
  const nd = Math.min(d || 1, lastDay);
  return `${ny}-${String(nm + 1).padStart(2, '0')}-${String(nd).padStart(2, '0')}`;
}

/** Різниця в календарних днях (toISO - fromISO). */
function diffDaysISO(fromISO: string, toISO: string): number {
  const [fy, fm, fd] = fromISO.split('-').map(Number);
  const [ty, tm, td] = toISO.split('-').map(Number);
  const fromMs = Date.UTC(fy, fm - 1, fd);
  const toMs = Date.UTC(ty, tm - 1, td);
  return Math.round((toMs - fromMs) / 86_400_000);
}

async function upsertSetting(key: string, value: string): Promise<void> {
  await pool.query(
    `INSERT INTO site_settings (key, value) VALUES ($1, $2)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [key, value]
  );
}

/** Будує текст та інлайн-кнопки керування підпискою і бюджетом виключно для @MitsuSane. */
export function buildDevSubscriptionView(
  status: AiSubscriptionStatus,
  extra?: {
    budget?: AiBudgetStatus;
    currentModel?: string;
    activeProvider?: 'gemini' | 'openai' | null;
    hasOpenAiBackup?: boolean;
  }
): {
  text: string;
  keyboard: InlineButton[][];
} {
  let stateLine = '';
  if (status.paused) {
    stateLine = `⏸ <b>Призупинено вручну</b>${status.untilFormatted ? ` (була до ${escapeHtml(status.untilFormatted)})` : ''}`;
  } else if (status.unlimited) {
    stateLine = `♾ <b>Активна · Безліміт</b>`;
  } else if (status.active && status.untilFormatted) {
    const leftText =
      status.daysLeft === 0
        ? 'останній день'
        : `залишилось ${status.daysLeft} дн.`;
    stateLine = `🟢 <b>Активна</b> до <b>${escapeHtml(status.untilFormatted)}</b> (${leftText})`;
  } else {
    stateLine = `🔴 <b>Вичерпана</b>${status.untilFormatted ? ` (завершилась ${escapeHtml(status.untilFormatted)})` : ''}`;
  }

  const lines = [
    `💳 <b>Eleven AI · Підписка і бюджет</b>`,
    ``,
    `• <b>Підписка:</b> ${stateLine}`,
    `• <b>Доступ персоналу:</b> ${status.active ? 'відкрито (веб + Telegram)' : 'заблоковано (виводить запит на оплату)'}`,
  ];

  const isInferwayOrOpenAi = extra?.activeProvider === 'openai';
  const lowModel = String(extra?.currentModel || '').toLowerCase();
  const isEco = !isInferwayOrOpenAi && (lowModel.includes('3.1-flash-lite') || lowModel.includes('2.5-flash-lite'));
  if (extra?.currentModel) {
    lines.push(
      `• <b>Режим API:</b> ${
        isInferwayOrOpenAi
          ? `🚀 Шлюз (<code>${escapeHtml(extra.currentModel)}</code> · автозаміна ключів)`
          : isEco
            ? `⚡ Економ (<code>${escapeHtml(extra.currentModel)}</code>)`
            : `⚖️ Стандарт (<code>${escapeHtml(extra.currentModel)}</code>)`
      }`
    );
  }
  if (extra?.budget) {
    const b = extra.budget;
    const capLabel = b.capUah !== null ? `<b>${b.capUah} грн/міс</b> 🛡${b.exceeded ? ' (СТОП)' : ''}` : 'вимкнено (Free Tier)';
    lines.push(
      `• <b>Витрата салону (${escapeHtml(b.month)}):</b> ~<b>${b.costUah.toFixed(2)} грн</b> (~$${b.costUsd.toFixed(3)} · ${b.messages} смс)`
    );
    lines.push(`• <b>Ліміт бюджету:</b> ${capLabel}`);
  }

  lines.push(
    ``,
    `<i>Команди (тільки для @MitsuSane):</i>`,
    `<code>/sub +1</code> · <code>/sub +3</code> · <code>/sub off</code> · <code>/sub 2027-03-01</code>`,
    `<code>/budget 50</code> · <code>/stats</code> · <code>/last</code> — останні запити`
  );

  const keyboard: InlineButton[][] = [
    [
      { text: '➕ +1 місяць', callback_data: 'devsub:add:1' },
      { text: '➕ +3 місяці', callback_data: 'devsub:add:3' },
    ],
    [
      status.paused
        ? { text: '▶ Увімкнути зараз', callback_data: 'devsub:resume' }
        : { text: '⏸ Вимкнути зараз', callback_data: 'devsub:pause' },
      { text: '♾ Безліміт', callback_data: 'devsub:unlimited' },
    ],
  ];

  if (extra?.budget || extra?.currentModel) {
    const modeBtn: InlineButton = isInferwayOrOpenAi
      ? { text: '🔁 На резерв (Gemini)', callback_data: 'devsub:mode:std' }
      : extra?.hasOpenAiBackup
        ? { text: '🚀 На Inferway (Qwen)', callback_data: 'devsub:mode:inferway' }
        : isEco
          ? { text: '⚖️ Стандарт (3.5 Lite)', callback_data: 'devsub:mode:std' }
          : { text: '⚡ Економ (3.1 Lite)', callback_data: 'devsub:mode:eco' };

    keyboard.push([
      modeBtn,
      extra?.budget?.capUah !== null
        ? { text: '🔓 Зняти ліміт грн', callback_data: 'devsub:budget:off' }
        : { text: '🛡 Ліміт 50 грн', callback_data: 'devsub:budget:50' },
    ]);
    keyboard.push([
      { text: '📊 Статистика', callback_data: 'devsub:stats:month' },
      { text: '📜 Останні запити', callback_data: 'devsub:last:10' },
    ]);
  }

  return { text: lines.join('\n'), keyboard };
}

/** Надсилає @MitsuSane приватне нагадування не частіше 1 разу на день, якщо до кінця ≤ 3 днів або підписка вичерпалась. */
async function maybeNotifyDeveloperAboutExpiry(status: AiSubscriptionStatus, today: string): Promise<void> {
  if (status.unlimited || status.paused || status.daysLeft === null || status.daysLeft > 3) return;

  try {
    const { rowCount } = await pool.query(
      `INSERT INTO site_settings (key, value) VALUES ('ai_subscription_notified_day', $1)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
       WHERE site_settings.value <> EXCLUDED.value`,
      [today]
    );
    if (!rowCount) return;

    const headline = status.expired
      ? `🔴 <b>Підписка Eleven AI завершилась!</b>\nДоступ автоматично заблоковано (була до ${escapeHtml(status.untilFormatted || '—')}).`
      : status.daysLeft === 0
        ? `⏳ <b>Останній день підписки Eleven AI!</b>\nЗавтра доступ автоматично відключиться (діє до ${escapeHtml(status.untilFormatted || '—')}).`
        : `⏳ <b>Підписка Eleven AI спливає через ${status.daysLeft} дн.</b>\nОплачено до <b>${escapeHtml(status.untilFormatted || '—')}</b>.`;

    const { keyboard } = buildDevSubscriptionView(status);
    await notifyDeveloperOnly(
      `💳 <b>Eleven AI · Нагадування про оплату</b>\n\n${headline}\n\nКерування: /sub або кнопки нижче:`,
      `ai-sub-reminder:${today}`,
      keyboard
    );
  } catch {
    /* non-critical */
  }
}

/** Повертає актуальний стан місячної підписки Eleven AI (з авто-ініціалізацією на 1 місяць при першому запуску). */
export async function getAiSubscriptionStatus(options?: { notifyDev?: boolean }): Promise<AiSubscriptionStatus> {
  const today = salonNow().date;

  const { rows } = await pool
    .query<{ key: string; value: string }>(
      `SELECT key, value FROM site_settings
       WHERE key IN ('ai_subscription_until', 'ai_subscription_paused')`
    )
    .catch(() => ({ rows: [] as { key: string; value: string }[] }));

  const map = Object.fromEntries(rows.map((r) => [r.key, String(r.value || '').trim()]));
  let untilRaw = map.ai_subscription_until || '';
  const paused = map.ai_subscription_paused === 'true';

  if (!untilRaw) {
    const defaultUntil = addCalendarMonthsISO(today, 1);
    await pool
      .query(
        `INSERT INTO site_settings (key, value) VALUES ('ai_subscription_until', $1)
         ON CONFLICT (key) DO NOTHING`,
        [defaultUntil]
      )
      .catch(() => {});
    untilRaw = defaultUntil;
  }

  if (paused) {
    const validUntil = isValidISODate(untilRaw) ? untilRaw : null;
    const daysLeft = validUntil ? diffDaysISO(today, validUntil) : null;
    return {
      active: false,
      expired: daysLeft !== null ? daysLeft < 0 : false,
      paused: true,
      unlimited: untilRaw === 'unlimited',
      until: validUntil,
      untilFormatted: formatDateDDMMYYYY(validUntil),
      daysLeft,
      userMessage: AI_SUBSCRIPTION_PAUSED_MESSAGE,
    };
  }

  if (untilRaw === 'unlimited') {
    return {
      active: true,
      expired: false,
      paused: false,
      unlimited: true,
      until: null,
      untilFormatted: null,
      daysLeft: null,
      userMessage: null,
    };
  }

  const validUntil = isValidISODate(untilRaw) ? untilRaw : addCalendarMonthsISO(today, 1);
  const daysLeft = diffDaysISO(today, validUntil);
  const expired = daysLeft < 0;

  const status: AiSubscriptionStatus = {
    active: !expired,
    expired,
    paused: false,
    unlimited: false,
    until: validUntil,
    untilFormatted: formatDateDDMMYYYY(validUntil),
    daysLeft,
    userMessage: expired ? AI_SUBSCRIPTION_EXPIRED_MESSAGE : null,
  };

  if (options?.notifyDev !== false) {
    void maybeNotifyDeveloperAboutExpiry(status, today);
  }

  return status;
}

/** Кидає AiSubscriptionExpiredError, якщо підписка вичерпалась або призупинена. */
export async function assertAiSubscriptionActive(): Promise<AiSubscriptionStatus> {
  const status = await getAiSubscriptionStatus({ notifyDev: true });
  if (!status.active) {
    throw new AiSubscriptionExpiredError(status);
  }
  return status;
}

/** Продовжує підписку на N календарних місяців від max(сьогодні, поточна дата) та знімає паузу. */
export async function extendAiSubscriptionMonths(months: number): Promise<AiSubscriptionStatus> {
  const clamped = Math.max(1, Math.min(36, Math.round(months)));
  const today = salonNow().date;
  const current = await getAiSubscriptionStatus({ notifyDev: false });

  const baseDate = current.until && current.until >= today ? current.until : today;
  const nextUntil = addCalendarMonthsISO(baseDate, clamped);

  await upsertSetting('ai_subscription_until', nextUntil);
  await upsertSetting('ai_subscription_paused', 'false');
  await upsertSetting('ai_subscription_notified_day', '');

  return getAiSubscriptionStatus({ notifyDev: false });
}

/** Встановлює конкретну дату закінчення (YYYY-MM-DD) або 'unlimited' та знімає паузу. */
export async function setAiSubscriptionUntil(dateOrUnlimited: string): Promise<AiSubscriptionStatus> {
  const clean = String(dateOrUnlimited || '').trim().toLowerCase();
  if (clean === 'unlimited') {
    await upsertSetting('ai_subscription_until', 'unlimited');
    await upsertSetting('ai_subscription_paused', 'false');
    await upsertSetting('ai_subscription_notified_day', '');
    return getAiSubscriptionStatus({ notifyDev: false });
  }

  const parsed = parseFlexibleDateISO(clean);
  if (!parsed) {
    throw new Error('Невірний формат дати. Використовуйте YYYY-MM-DD або DD.MM.YYYY');
  }

  await upsertSetting('ai_subscription_until', parsed);
  await upsertSetting('ai_subscription_paused', 'false');
  await upsertSetting('ai_subscription_notified_day', '');
  return getAiSubscriptionStatus({ notifyDev: false });
}

/** Миттєво призупиняє доступ до Eleven AI (до ручного відновлення або продовження). */
export async function pauseAiSubscription(): Promise<AiSubscriptionStatus> {
  await upsertSetting('ai_subscription_paused', 'true');
  return getAiSubscriptionStatus({ notifyDev: false });
}

/** Знімає ручну паузу (якщо дата вже минула, підписка лишиться вичерпаною до продовження). */
export async function resumeAiSubscription(): Promise<AiSubscriptionStatus> {
  await upsertSetting('ai_subscription_paused', 'false');
  return getAiSubscriptionStatus({ notifyDev: false });
}

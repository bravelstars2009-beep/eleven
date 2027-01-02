import { NextResponse } from 'next/server';
import db from '@/lib/db';
import { ensureSchema } from '@/lib/schema';
import {
  sendMessage,
  sendReplyKeyboard,
  sendContactKeyboard,
  sendMessageRemovingKeyboard,
  sendChatAction,
  downloadTelegramFile,
  answerCallback,
  editMessageText,
  escapeHtml,
  isDeveloperTelegram,
  notifyClient,
  type InlineButton,
  type ReplyKeyboardButton,
} from '@/lib/telegram';
import { saveRating, saveReviewComment, notifyNewBooking, notifyBookingCancelled } from '@/lib/notifications';
import { upsertClient } from '@/lib/crm';
import { branchOfBarber } from '@/lib/branches';
import { salonNow } from '@/lib/clock';
import { getServerSecret, safeTokenEqual } from '@/lib/secrets';
import { calcPayout, formatUAH, parsePrice, round2, toNumber } from '@/lib/money';
import { isRole, roleLabel, type Role } from '@/lib/roles';
import { writeOffBooking, alertLowStock } from '@/lib/inventory';
import { recordTransaction, defaultAccountId } from '@/lib/finance';
import { clearTelegramHistory, resolvePendingConfirmation, runAiTurn } from '@/lib/ai/agent';
import {
  AI_GENERIC_ERROR,
  AiReportedError,
  DEFAULT_GEMINI_MODEL,
  ECONOMY_GEMINI_MODEL,
  getAiConfigSummary,
  normalizeGeminiModel,
  notifyDevAiError,
  transcribeAudio,
} from '@/lib/ai/provider';
import {
  AiSubscriptionExpiredError,
  assertAiSubscriptionActive,
  buildDevSubscriptionView,
  extendAiSubscriptionMonths,
  getAiSubscriptionStatus,
  parseFlexibleDateISO,
  pauseAiSubscription,
  resumeAiSubscription,
  setAiSubscriptionUntil,
  type AiSubscriptionStatus,
} from '@/lib/ai/subscription';
import {
  buildDevLastView,
  buildDevStatsView,
  getAiAnalyticsReport,
  getAiMonthlyBudgetStatus,
  getRecentAiRequests,
  setAiBudgetCapUah,
  type AiStatsPeriod,
} from '@/lib/ai/budget';
import type { AiActorContext } from '@/lib/ai/tools';
import {
  MONTHS_UK,
  formatHumanDateUK,
  getBarberDayState,
  getBarberMonthSummary,
  minsToTime,
  normalizePhoneDigits,
  normalizeUsername,
  shiftDateISO,
  timeToMins,
  toggleDateDayOff,
  toggleDateSlot,
} from '@/lib/slots';

export const dynamic = 'force-dynamic';

const SITE_URL = process.env.NEXTAUTH_URL || 'https://barbershop11eleven.com';

const ADMIN_EMAILS = (process.env.ADMIN_EMAILS || 'vp4886408@gmail.com,eleven.barberwork@gmail.com')
  .split(',')
  .map((e) => e.trim().toLowerCase())
  .filter(Boolean);

/** Безпечно перетворює **жирний** та `код` у відповіді ШІ на Telegram HTML-теги. */
function formatAiReplyHtml(text: string): string {
  return escapeHtml(text)
    .replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>')
    .replace(/`([^`\n]+)`/g, '<code>$1</code>');
}

/** Збирає повну картку підписки, витрат API та економ-режиму виключно для @MitsuSane. */
async function renderDevSubView(status?: AiSubscriptionStatus) {
  const [subStatus, budget, summary] = await Promise.all([
    status ? Promise.resolve(status) : getAiSubscriptionStatus({ notifyDev: false }),
    getAiMonthlyBudgetStatus(),
    getAiConfigSummary(),
  ]);
  const currentModel =
    summary.activeProvider === 'openai'
      ? summary.model
      : normalizeGeminiModel(summary.model || process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL);
  return buildDevSubscriptionView(subStatus, {
    budget,
    currentModel,
    activeProvider: summary.activeProvider,
    hasOpenAiBackup: summary.openai.configured,
  });
}

interface BotActor {
  isAdmin: boolean;
  role: Role;
  email: string;
  name: string;
  branchId: number | null;
  ownBarberId: string | null;
  defaultBarberId: string | null;
  barbers: { id: string; name: string; title: string }[];
}

function staffReplyKeyboard(actor: BotActor): ReplyKeyboardButton[][] {
  const rows: ReplyKeyboardButton[][] = [
    [{ text: '📅 Сьогодні' }, { text: '📆 Завтра' }],
    [{ text: '🗓 Календар' }, { text: '📞 Запис по телефону' }],
  ];
  if (actor.isAdmin && actor.barbers.length > 1) {
    rows.push([{ text: '👥 Майстри' }, { text: '🤖 ШІ-Асистент' }]);
  } else {
    rows.push([{ text: '🤖 ШІ-Асистент' }]);
  }
  return rows;
}

function toAiActor(chatId: string, actor: BotActor, isDev = false): AiActorContext {
  return {
    ownerKey: `tg:${chatId}`,
    email: actor.email || `tg-${chatId}@telegram.local`,
    name: actor.name || 'Співробітник',
    role: actor.role,
    barberId: actor.ownBarberId,
    branchId: actor.branchId,
    channel: 'telegram',
    telegramChatId: chatId,
    isDev,
  };
}

/** Визначає, чи є Telegram-користувач майстром або адміністратором салону, та підхоплює прив'язку за @username або телефоном. */
async function resolveBotActor(chatId: string, from?: { username?: string; first_name?: string; last_name?: string }): Promise<BotActor | null> {
  const uname = normalizeUsername(from?.username);

  // Зберігаємо актуальний username у telegram_links, якщо запис існує
  if (uname) {
    if (uname === 'mitsusane') {
      await db
        .query(
          `INSERT INTO site_settings (key, value) VALUES ('dev_telegram_id', $1)
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
          [chatId]
        )
        .catch(() => {});
    }

    await db
      .query(`UPDATE telegram_links SET username = $1 WHERE telegramId = $2 AND COALESCE(username, '') <> $1`, [
        uname,
        chatId,
      ])
      .catch(() => {});

    // Якщо в адмінці вказали @username майстра, але chat_id ще порожній — прив'язуємо автоматично
    await db
      .query(
        `UPDATE barbers SET telegram_id = $1
         WHERE lower(COALESCE(telegram_username, '')) = $2
           AND (telegram_id IS NULL OR telegram_id = '')`,
        [chatId, uname]
      )
      .catch(() => {});
  }

  const [{ rows: allBarbers }, { rows: linkedLinks }, { rows: staffRows }] = await Promise.all([
    db.query(`SELECT id, name, title, telegram_id, telegram_phone, branch_id FROM barbers ORDER BY id ASC`),
    db.query(`SELECT email, phone FROM telegram_links WHERE telegramId = $1`, [chatId]),
    db.query(
      `SELECT st.email, st.name, st.role, st.barber_id, st.branch_id
       FROM staff st
       JOIN telegram_links tl ON lower(tl.email) = lower(st.email)
       WHERE tl.telegramId = $1 AND st.active = true`,
      [chatId]
    ),
  ]);

  const emails = linkedLinks.map((r) => String(r.email || '').toLowerCase()).filter(Boolean);
  const linkedPhoneTails = linkedLinks
    .map((r) => normalizePhoneDigits(r.phone))
    .filter((d) => d.length >= 9)
    .map((d) => d.slice(-9));

  const isOwnerEmail = emails.some((e) => ADMIN_EMAILS.includes(e));
  const topStaff = staffRows[0] || null;
  const isStaffAdmin = staffRows.some((r) => ['owner', 'admin', 'manager'].includes(String(r.role)));
  const isAdmin = isOwnerEmail || isStaffAdmin;

  let directBarber = allBarbers.find((b) => String(b.telegram_id || '').trim() === chatId);

  // Автопривʼязка за номером телефону (напр., якщо майстер уже був у telegram_links до додавання номера в «Майстри»)
  if (!directBarber && linkedPhoneTails.length > 0) {
    directBarber = allBarbers.find((b) => {
      const bDigits = normalizePhoneDigits(b.telegram_phone);
      return bDigits.length >= 9 && linkedPhoneTails.includes(bDigits.slice(-9));
    });
    if (directBarber) {
      await db
        .query(
          `UPDATE barbers SET telegram_id = $1, telegram_username = COALESCE(NULLIF(telegram_username, ''), $2)
           WHERE id = $3`,
          [chatId, uname || null, directBarber.id]
        )
        .catch(() => {});
    }
  }

  const staffBarberId = staffRows.find((r) => r.barber_id)?.barber_id;
  const ownBarberId = directBarber
    ? String(directBarber.id)
    : staffBarberId
    ? String(staffBarberId)
    : null;

  // Якщо майстер знайшовся через staff, синхронізуємо barbers.telegram_id
  if (ownBarberId && !directBarber) {
    await db
      .query(
        `UPDATE barbers SET telegram_id = $1 WHERE id::text = $2 AND (telegram_id IS NULL OR telegram_id = '')`,
        [chatId, ownBarberId]
      )
      .catch(() => {});
  }

  if (!isAdmin && !ownBarberId) return null;

  let role: Role = 'master';
  if (isOwnerEmail) role = 'owner';
  else if (topStaff && isRole(topStaff.role)) role = topStaff.role;

  const visibleBarbers = isAdmin
    ? allBarbers.map((b) => ({ id: String(b.id), name: b.name, title: b.title || '' }))
    : allBarbers
        .filter((b) => String(b.id) === ownBarberId)
        .map((b) => ({ id: String(b.id), name: b.name, title: b.title || '' }));

  const defaultBarberId =
    ownBarberId && visibleBarbers.some((b) => b.id === ownBarberId)
      ? ownBarberId
      : visibleBarbers[0]?.id || null;

  const tgFullName = `${from?.first_name || ''} ${from?.last_name || ''}`.trim();
  const displayName = directBarber?.name || topStaff?.name || tgFullName || 'Співробітник';
  const email = topStaff?.email || emails[0] || `tg-${chatId}@telegram.local`;
  const branchId = topStaff?.branch_id
    ? Number(topStaff.branch_id)
    : directBarber?.branch_id
    ? Number(directBarber.branch_id)
    : null;

  return {
    isAdmin,
    role,
    email,
    name: displayName,
    branchId,
    ownBarberId,
    defaultBarberId,
    barbers: visibleBarbers,
  };
}

function canAccessBarber(actor: BotActor, barberId: string): boolean {
  if (actor.isAdmin) return actor.barbers.some((b) => b.id === String(barberId));
  return actor.ownBarberId === String(barberId);
}

function shiftMonthISO(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + delta, 1, 12, 0, 0));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** Формує текст і кнопки для перегляду одного дня в Telegram. */
async function buildDayView(actor: BotActor, barberId: string, date: string) {
  const day = await getBarberDayState(barberId, date, 30);
  const activeBookings = day.bookings.filter((b) => b.status === 'active');
  const blockedOnly = day.blockedSlots.filter((b) => b.kind === 'block');
  const freeCount = day.slots.filter((s) => s.status === 'free').length;

  const lines: string[] = [
    `📅 <b>${escapeHtml(formatHumanDateUK(date))}</b>`,
    `✂️ Майстер: <b>${escapeHtml(day.barberName)}</b>`,
    day.working
      ? `🟢 <b>Робочий день</b> · Вільно: ${freeCount} · Записів: ${activeBookings.length}`
      : `🔴 <b>Вихідний день</b> (${escapeHtml(day.dayOffReason || 'за графіком')})`,
    '',
  ];

  if (activeBookings.length > 0) {
    lines.push(`<b>📋 Записи на день:</b>`);
    for (const b of activeBookings) {
      const icon = b.source === 'phone' ? '📞' : b.source === 'widget' ? '🌐' : '💈';
      const phonePart = b.customerPhone ? ` · ${escapeHtml(b.customerPhone)}` : '';
      lines.push(
        `${icon} <b>${escapeHtml(b.timeSlot)}–${escapeHtml(b.endTime)}</b> — ${escapeHtml(b.customerName)}${phonePart}\n` +
          `   <i>${escapeHtml(b.serviceName)}${b.servicePrice ? ` (${escapeHtml(b.servicePrice)})` : ''}</i>`
      );
    }
    lines.push('');
  } else if (day.working) {
    lines.push(`<i>Записів на цей день поки немає.</i>\n`);
  }

  if (blockedOnly.length > 0) {
    lines.push(`🔒 <b>Закриті вручну години:</b> ${blockedOnly.map((b) => b.timeSlot).join(', ')}`);
  }

  const keyboard: InlineButton[][] = [];
  if (day.working) {
    keyboard.push([{ text: '🔒 Закрити / 🔓 Відкрити години', callback_data: `cal:slots:${barberId}:${date}` }]);
    keyboard.push([{ text: '📞 Додати запис по телефону', callback_data: `cal:phone:${barberId}:${date}` }]);
  }
  if (activeBookings.length > 0) {
    keyboard.push([
      { text: `📋 Керувати записами (${activeBookings.length})`, callback_data: `cal:bks:${barberId}:${date}` },
    ]);
  }
  keyboard.push([
    {
      text: day.working ? '🚫 Зробити вихідним (1 день)' : '🟢 Відкрити цей день для роботи',
      callback_data: `cal:dayoff:${barberId}:${date}`,
    },
  ]);

  const prevDate = shiftDateISO(date, -1);
  const nextDate = shiftDateISO(date, 1);
  keyboard.push([
    { text: '◀ Попередній', callback_data: `cal:day:${barberId}:${prevDate}` },
    { text: '🗓 Календар', callback_data: `cal:pick:${barberId}:${date.slice(0, 7)}` },
    { text: 'Наступний ▶', callback_data: `cal:day:${barberId}:${nextDate}` },
  ]);

  if (actor.isAdmin && actor.barbers.length > 1) {
    keyboard.push([{ text: '👥 Змінити майстра', callback_data: `cal:barbers:${date}` }]);
  }

  return { text: lines.join('\n'), keyboard };
}

/** Формує інтерактивну сітку місяця прямо в Telegram. */
async function buildMonthCalendarView(actor: BotActor, barberId: string, month: string) {
  const [monthDays, barberRes] = await Promise.all([
    getBarberMonthSummary(barberId, month),
    db.query(`SELECT name FROM barbers WHERE id::text = $1`, [barberId]),
  ]);
  const barberName = barberRes.rows[0]?.name || `#${barberId}`;
  const today = salonNow().date;
  const [y, m] = month.split('-').map(Number);
  const title = `${MONTHS_UK[(m || 1) - 1]} ${y}`;

  const keyboard: InlineButton[][] = [];

  const prevM = shiftMonthISO(month, -1);
  const nextM = shiftMonthISO(month, 1);
  keyboard.push([
    { text: '◀', callback_data: `cal:pick:${barberId}:${prevM}` },
    { text: `${title}`, callback_data: `cal:day:${barberId}:${today}` },
    { text: '▶', callback_data: `cal:pick:${barberId}:${nextM}` },
  ]);

  keyboard.push(
    ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Нд'].map((d) => ({ text: d, callback_data: 'cal:noop' }))
  );

  const firstMonIdx = monthDays.length ? (monthDays[0].weekdayIndex + 6) % 7 : 0;
  const cells: (typeof monthDays[number] | null)[] = [
    ...Array.from({ length: firstMonIdx }, () => null),
    ...monthDays,
  ];
  while (cells.length % 7 !== 0) cells.push(null);

  for (let i = 0; i < cells.length; i += 7) {
    const row: InlineButton[] = [];
    for (let j = 0; j < 7; j++) {
      const c = cells[i + j];
      if (!c) {
        row.push({ text: ' ', callback_data: 'cal:noop' });
      } else {
        let label = String(c.day);
        if (!c.working) label = `✖${c.day}`;
        else if (c.date === today) label = `[${c.day}]`;
        else if (c.bookingsCount > 0) label = `${c.day}•`;
        else if (c.blockedCount > 0) label = `🔒${c.day}`;
        row.push({ text: label, callback_data: `cal:day:${barberId}:${c.date}` });
      }
    }
    keyboard.push(row);
  }

  keyboard.push([
    { text: '📅 Сьогодні', callback_data: `cal:day:${barberId}:${today}` },
    { text: '📆 Завтра', callback_data: `cal:day:${barberId}:${shiftDateISO(today, 1)}` },
  ]);
  if (actor.isAdmin && actor.barbers.length > 1) {
    keyboard.push([{ text: '👥 Змінити майстра', callback_data: `cal:barbers:${today}` }]);
  }

  const text =
    `🗓 <b>Календар — ${escapeHtml(barberName)}</b>\n` +
    `<b>${escapeHtml(title)}</b>\n\n` +
    `Оберіть дату, щоб переглянути записи, закрити окрему годину або додати запис по телефону.\n` +
    `<i>Позначення: [число] — сьогодні · • — є записи · 🔒 — закриті години · ✖ — вихідний</i>`;

  return { text, keyboard };
}

/** Сітка 1-клік блокування / відкриття годин для однієї дати. */
async function buildSlotsToggleView(barberId: string, date: string) {
  const day = await getBarberDayState(barberId, date, 30);
  const blockedCount = day.blockedSlots.filter((b) => b.kind === 'block').length;

  const keyboard: InlineButton[][] = [];
  const rowSize = 4;
  for (let i = 0; i < day.slots.length; i += rowSize) {
    const chunk = day.slots.slice(i, i + rowSize);
    keyboard.push(
      chunk.map((cell) => {
        const hhmm = cell.time.replace(':', '');
        if (cell.status === 'booked') {
          return { text: `👤 ${cell.time}`, callback_data: `cal:bkinfo:${cell.booking?.id || 0}:${barberId}:${date}` };
        }
        if (cell.status === 'blocked') {
          return { text: `🔒 ${cell.time}`, callback_data: `cal:tog:${barberId}:${date}:${hhmm}` };
        }
        if (cell.status === 'outside') {
          return { text: `➕ ${cell.time}`, callback_data: `cal:tog:${barberId}:${date}:${hhmm}` };
        }
        return { text: `🟢 ${cell.time}`, callback_data: `cal:tog:${barberId}:${date}:${hhmm}` };
      })
    );
  }

  const footer: InlineButton[] = [{ text: '◀ Назад до дня', callback_data: `cal:day:${barberId}:${date}` }];
  if (blockedCount > 0) {
    footer.unshift({ text: `🔓 Зняти всі блоки (${blockedCount})`, callback_data: `cal:clear:${barberId}:${date}` });
  }
  keyboard.push(footer);

  const text =
    `🕒 <b>Керування годинами — ${escapeHtml(day.barberName)}</b>\n` +
    `📅 ${escapeHtml(formatHumanDateUK(date))}\n\n` +
    `Натисніть на будь-яку годину, щоб закрити або відкрити її <b>тільки на цю дату</b>:\n` +
    `🟢 — вільно (натисніть, щоб закрити)\n` +
    `🔒 — закрито (натисніть, щоб відкрити)\n` +
    `👤 — є запис клієнта\n` +
    `➕ — поза графіком (натисніть, щоб відкрити додатково)`;

  return { text, keyboard };
}

/** Вибір вільної години для запису по телефону. */
async function buildPhoneTimeView(barberId: string, date: string) {
  const day = await getBarberDayState(barberId, date, 30);
  const freeSlots = day.slots.filter((s) => s.status === 'free');

  const keyboard: InlineButton[][] = [];
  for (let i = 0; i < freeSlots.length; i += 4) {
    keyboard.push(
      freeSlots.slice(i, i + 4).map((s) => ({
        text: s.time,
        callback_data: `cal:pht:${barberId}:${date}:${s.time.replace(':', '')}`,
      }))
    );
  }
  keyboard.push([{ text: '◀ Назад до дня', callback_data: `cal:day:${barberId}:${date}` }]);

  const text =
    `📞 <b>Запис по телефону — ${escapeHtml(day.barberName)}</b>\n` +
    `📅 ${escapeHtml(formatHumanDateUK(date))}\n\n` +
    (freeSlots.length
      ? `Оберіть вільний час початку візиту:`
      : `На цю дату немає вільних годин.`);

  return { text, keyboard };
}

/** Формує імʼя клієнта з даних Telegram. */
function resolveTelegramClientName(from: any, contact?: any, fallback?: string | null): string {
  const first = String(contact?.first_name || from?.first_name || '').trim();
  const last = String(contact?.last_name || from?.last_name || '').trim();
  const combined = `${first} ${last}`.trim();
  return (combined || String(fallback || '').trim() || 'Клієнт').slice(0, 100);
}

/** Привʼязує Telegram-користувача за реальним номером телефону та повертає єдиний ідентифікатор клієнта. */
async function upsertTelegramClientIdentity(params: {
  chatId: string;
  phone: string;
  name: string;
  username?: string | null;
  preferredEmail?: string | null;
}): Promise<{ email: string; name: string; phone: string }> {
  const digits = normalizePhoneDigits(params.phone);
  const formattedPhone = digits ? `+${digits}` : params.phone.trim();
  const cleanUsername = normalizeUsername(params.username) || null;

  // 1. Якщо цей telegramId уже прив'язаний — зберігаємо існуючий email (і всю історію візитів)
  const existingTg = await db.query(
    `SELECT email, phone FROM telegram_links WHERE telegramId = $1 LIMIT 1`,
    [params.chatId]
  );

  let email: string;
  if (existingTg.rows.length > 0) {
    email = String(existingTg.rows[0].email);
    await db.query(
      `UPDATE telegram_links
       SET phone = COALESCE(NULLIF($2, ''), phone),
           username = COALESCE(NULLIF($3, ''), username)
       WHERE telegramId = $1`,
      [params.chatId, formattedPhone, cleanUsername]
    );
  } else {
    // 2. Якщо клієнт був у Google-сесії без Telegram — прив'язуємо до його Google email (якщо не зайнятий)
    let chosenEmail = digits.length >= 9 ? `${digits}@phone.local` : `tg-${params.chatId}@phone.local`;
    if (params.preferredEmail && !params.preferredEmail.endsWith('@phone.local')) {
      const taken = await db.query(`SELECT 1 FROM telegram_links WHERE lower(email) = lower($1) LIMIT 1`, [
        params.preferredEmail,
      ]);
      if (!taken.rows.length) {
        chosenEmail = params.preferredEmail;
      }
    }
    email = chosenEmail;
    await db.query(
      `INSERT INTO telegram_links (email, telegramId, phone, username)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (email) DO UPDATE
         SET telegramId = EXCLUDED.telegramId,
             phone = COALESCE(NULLIF(EXCLUDED.phone, ''), telegram_links.phone),
             username = COALESCE(NULLIF(EXCLUDED.username, ''), telegram_links.username)`,
      [email, params.chatId, formattedPhone, cleanUsername]
    );
  }

  await upsertClient(email, params.name, formattedPhone).catch(() => {});

  // Якщо цей номер належить майстру — привʼязуємо і його картку
  if (digits.length >= 9) {
    await db
      .query(
        `UPDATE barbers SET telegram_id = $1,
           telegram_username = COALESCE(NULLIF(telegram_username, ''), $2)
         WHERE regexp_replace(COALESCE(telegram_phone, ''), '\\D', '', 'g') LIKE $3
           AND (telegram_id IS NULL OR telegram_id = '')`,
        [params.chatId, cleanUsername, `%${digits.slice(-9)}`]
      )
      .catch(() => {});
  }

  return { email, name: params.name, phone: formattedPhone };
}

/** Фіналізує тимчасову чернетку з сайту в реальний запис після підтвердження в Telegram. */
async function finalizePendingBooking(
  pending: any,
  chatId: string,
  from: any,
  identity: { email: string; name: string; phone: string | null }
) {
  const actor = await resolveBotActor(chatId, from).catch(() => null);
  const sendClientReply = async (text: string) => {
    if (actor) {
      await sendReplyKeyboard(chatId, text, staffReplyKeyboard(actor));
    } else {
      await sendMessageRemovingKeyboard(chatId, text);
    }
  };

  // 1. Чорний список
  const bl = await db.query(`SELECT blacklisted FROM clients WHERE lower(email) = lower($1)`, [identity.email]);
  if (bl.rows[0]?.blacklisted) {
    const errMsg = 'Онлайн-запис для вашого акаунта закрито. Зателефонуйте, будь ласка, адміністратору.';
    await db.query(`UPDATE pending_bookings SET status = 'failed', error_message = $1 WHERE token = $2`, [
      errMsg,
      pending.token,
    ]);
    await sendClientReply(`⚠️ ${escapeHtml(errMsg)}`);
    return;
  }

  // 2. Захист від спаму: максимум 1 активний запис на клієнта
  const todayISO = salonNow().date;
  const activeRes = await db.query(
    `SELECT id, date, timeSlot, serviceName
     FROM bookings
     WHERE lower(customerEmail) = lower($1) AND status = 'active' AND date >= $2
     ORDER BY date ASC, timeSlot ASC LIMIT 1`,
    [identity.email, todayISO]
  );
  if (activeRes.rows.length > 0) {
    const cur = activeRes.rows[0];
    const errMsg = `У вас уже є активний запис (${cur.date} о ${cur.timeslot}). Спочатку скасуйте його нижче.`;
    await db.query(
      `UPDATE pending_bookings
       SET status = 'failed',
           error_message = $1,
           telegram_id = $2,
           customer_email = $3,
           customer_name = $4,
           customer_phone = $5
       WHERE token = $6`,
      [errMsg, chatId, identity.email, identity.name, identity.phone, pending.token]
    );
    await sendClientReply(
      `⚠️ <b>У вас уже є активний запис #${cur.id}</b>\n\n` +
        `📅 ${escapeHtml(formatHumanDateUK(cur.date))} о ${escapeHtml(cur.timeslot)}\n` +
        `🪒 ${escapeHtml(cur.servicename || 'Візит')}\n\n` +
        `Щоб обрати інший час, спочатку скасуйте поточний запис на сайті: ${SITE_URL}`
    );
    return;
  }

  // 3. Повторна перевірка слота на момент підтвердження
  const duration = Math.max(15, Math.min(240, Number(pending.duration) || 60));
  const dayState = await getBarberDayState(String(pending.barber_id), String(pending.date), duration, {
    hidePastToday: true,
  });
  const slotCell = dayState.availableSlots.find((s) => s.time === pending.time_slot);
  if (!dayState.working || !slotCell || !slotCell.available) {
    const errMsg = 'Поки ви переходили в Telegram, цей час уже зайняли. Оберіть інший слот на сайті.';
    await db.query(`UPDATE pending_bookings SET status = 'failed', error_message = $1 WHERE token = $2`, [
      errMsg,
      pending.token,
    ]);
    await sendClientReply(`⚠️ ${escapeHtml(errMsg)}\n\n${SITE_URL}`);
    return;
  }

  // 4. Створюємо реальний запис
  const endTimeStr = minsToTime(timeToMins(pending.time_slot) + duration);
  const insertRes = await db.query(
    `INSERT INTO bookings
       (barberId, date, timeSlot, customerName, customerEmail, ipAddress, status,
        serviceId, serviceName, servicePrice, duration, endTime, source, guest_phone, branch_id)
     VALUES ($1, $2, $3, $4, $5, $6, 'active', $7, $8, $9, $10, $11, 'site', $12, $13)
     RETURNING id`,
    [
      String(pending.barber_id),
      String(pending.date),
      String(pending.time_slot),
      identity.name,
      identity.email,
      pending.ip_address || 'telegram',
      pending.service_id || null,
      pending.service_name || 'Стрижка',
      pending.service_price || '',
      duration,
      endTimeStr,
      identity.phone,
      await branchOfBarber(String(pending.barber_id)),
    ]
  );

  const bookingId = Number(insertRes.rows[0].id);

  // Позначаємо чернетку підтвердженою — сайт підхопить це за ~1–2 с і видасть клієнту куку на 90 днів
  await db.query(
    `UPDATE pending_bookings
     SET status = 'confirmed',
         telegram_id = $1,
         customer_email = $2,
         customer_name = $3,
         customer_phone = $4,
         booking_id = $5
     WHERE token = $6`,
    [chatId, identity.email, identity.name, identity.phone, bookingId, pending.token]
  );

  await upsertClient(identity.email, identity.name, identity.phone || undefined).catch(() => {});

  // Фіксуємо в notification_log, щоб підтвердження не дублювалося
  await db
    .query(`INSERT INTO notification_log (booking_id, kind) VALUES ($1, 'confirmation') ON CONFLICT DO NOTHING`, [
      bookingId,
    ])
    .catch(() => {});

  const { rows: addrRows } = await db.query(`SELECT value FROM site_settings WHERE key = 'address'`).catch(() => ({ rows: [] }));
  const address = addrRows[0]?.value || '';
  const priceNum = parsePrice(pending.service_price);
  const priceLine = priceNum
    ? `\n💰 Вартість: ${escapeHtml(formatUAH(priceNum))}`
    : pending.service_price
    ? `\n💰 Вартість: ${escapeHtml(pending.service_price)}`
    : '';

  await sendClientReply(
    `✅ <b>Запис підтверджено! Талон #${bookingId}</b>\n\n` +
      `✂️ Майстер: <b>${escapeHtml(dayState.barberName)}</b>\n` +
      `🪒 Послуга: <b>${escapeHtml(pending.service_name || 'Стрижка')}</b>\n` +
      `📅 Дата: <b>${escapeHtml(formatHumanDateUK(pending.date))}</b>\n` +
      `🕒 Час: <b>${escapeHtml(pending.time_slot)} – ${escapeHtml(endTimeStr)}</b>` +
      priceLine +
      (address ? `\n📍 Адреса: ${escapeHtml(address)}` : '') +
      `\n\nЗа дві години до візиту надішлемо нагадування. Поверніться на сайт — пристрій запамʼятано, наступний запис буде в 1 клік!`
  );

  // Миттєве сповіщення майстру та адмінам
  notifyNewBooking(bookingId).catch((e) => console.error('TG staff notification failed:', e));

  import('@/lib/push')
    .then(({ sendPushToAdmins }) => {
      sendPushToAdmins(
        {
          title: 'Новий запис',
          body: `${identity.name} — ${pending.date} о ${pending.time_slot}. Послуга: ${pending.service_name || 'Стрижка'}`,
          url: '/admin',
        },
        String(pending.barber_id)
      );
    })
    .catch(() => {});
}

/** Зберігає запис по телефону, створений через Telegram-бота. */
async function finalizePhoneBookingFromBot(
  chatId: string,
  actor: BotActor,
  payload: { barberId: string; date: string; timeSlot: string; duration: number },
  rawInput?: string
) {
  const { barberId, date, timeSlot, duration } = payload;
  if (!canAccessBarber(actor, barberId)) {
    await sendMessage(chatId, 'Немає доступу до цього майстра.');
    return;
  }

  let customerName = 'Запис по телефону';
  let customerPhone: string | null = null;
  let note: string | null = null;

  if (rawInput && rawInput.trim()) {
    const clean = rawInput.trim();
    // Витягуємо номер телефону, якщо його вписали у рядок
    const phoneMatch = clean.match(/(\+?\d[\d\s\-()]{8,}\d)/);
    if (phoneMatch) {
      const digits = normalizePhoneDigits(phoneMatch[1]);
      if (digits.length >= 9) customerPhone = `+${digits}`;
      const rest = clean.replace(phoneMatch[0], '').trim().replace(/^[,;\-–—]+|[,;\-–—]+$/g, '').trim();
      if (rest) customerName = rest;
    } else {
      customerName = clean;
    }
  }

  const startMins = timeToMins(timeSlot);
  const endMins = startMins + duration;
  const endTime = minsToTime(endMins);

  // Перевірка конфлікту
  const { rows: existing } = await db.query(
    `SELECT timeSlot, duration FROM bookings WHERE barberId = $1 AND date = $2 AND status = 'active'`,
    [barberId, date]
  );
  const conflict = existing.find((b) => {
    const bS = timeToMins(b.timeslot);
    const bE = bS + (Number(b.duration) || 60);
    return startMins < bE && endMins > bS;
  });

  if (conflict) {
    await sendMessage(chatId, `⚠️ Час ${escapeHtml(timeSlot)} перетинається з існуючим записом о ${escapeHtml(conflict.timeslot)}.`);
    return;
  }

  const digits = normalizePhoneDigits(customerPhone);
  const customerEmail = digits.length >= 9 ? `${digits}@phone.local` : `phone-${Date.now()}@phone.local`;

  await db.query(`DELETE FROM blocked_slots WHERE barber_id = $1 AND date = $2 AND time_slot = $3`, [
    barberId,
    date,
    timeSlot,
  ]);

  const { rows: inserted } = await db.query(
    `INSERT INTO bookings
       (barberId, date, timeSlot, customerName, customerEmail, ipAddress, status,
        serviceName, servicePrice, duration, endTime, source, guest_phone, admin_note, branch_id)
     VALUES ($1, $2, $3, $4, $5, 'telegram_bot', 'active', 'Запис по телефону', '', $6, $7, 'phone', $8, $9, $10)
     RETURNING id`,
    [barberId, date, timeSlot, customerName, customerEmail, duration, endTime, customerPhone, note, await branchOfBarber(barberId)]
  );

  if (digits.length >= 9) {
    await upsertClient(customerEmail, customerName, `+${digits}`).catch(() => {});
  }

  // Повідомляємо інших (якщо запис створив адмін для іншого майстра)
  notifyNewBooking(Number(inserted[0].id), { excludeChatId: chatId }).catch(() => {});

  const view = await buildDayView(actor, barberId, date);
  await sendMessage(
    chatId,
    `✅ <b>Запис по телефону #${inserted[0].id} додано</b>\n` +
      `${escapeHtml(date)} о ${escapeHtml(timeSlot)}–${escapeHtml(endTime)} · ${escapeHtml(customerName)}` +
      (customerPhone ? ` (${escapeHtml(customerPhone)})` : '')
  );
  await sendMessage(chatId, view.text, view.keyboard);
}

async function handleCallback(query: any) {
  const chatId = String(query.message?.chat?.id || '');
  const messageId = Number(query.message?.message_id || 0);
  const data = String(query.data || '');

  // ─── Оцінка візиту клієнтом ───
  if (data.startsWith('rate:')) {
    const [, bookingId, rating] = data.split(':');
    const saved = await saveRating(Number(bookingId), Number(rating), chatId);

    if (!saved) {
      await answerCallback(query.id, 'Запис не знайдено');
      return;
    }

    await answerCallback(query.id, `Дякуємо за оцінку ${rating} з 5`);
    await sendMessage(
      chatId,
      Number(rating) >= 4
        ? `<b>Дякуємо за оцінку ${escapeHtml(rating)} з 5</b>\n\nЯкщо хочете — напишіть кілька слів у відповідь на це повідомлення. Ваш відгук побачить майстер.`
        : `<b>Дякуємо за чесність</b>\n\nШкода, що візит не виправдав очікувань. Напишіть у відповідь, що саме пішло не так — ми розберемось і виправимо.`
    );
    return;
  }

  if (data === 'cal:noop') {
    await answerCallback(query.id);
    return;
  }

  // ─── Інтерактивний календар та керування для майстрів і адмінів ───
  if (data.startsWith('cal:')) {
    const actor = await resolveBotActor(chatId, query.from);
    if (!actor) {
      await answerCallback(query.id, 'Доступ лише для майстрів та адміністраторів', true);
      return;
    }

    const parts = data.split(':');
    const cmd = parts[1];

    if (cmd === 'home') {
      const targetId = parts[2] && canAccessBarber(actor, parts[2]) ? parts[2] : actor.defaultBarberId;
      if (!targetId) {
        await answerCallback(query.id, 'Майстрів не знайдено');
        return;
      }
      const view = await buildDayView(actor, targetId, salonNow().date);
      await answerCallback(query.id);
      if (messageId) await editMessageText(chatId, messageId, view.text, view.keyboard);
      else await sendMessage(chatId, view.text, view.keyboard);
      return;
    }

    if (cmd === 'barbers') {
      const date = parts[2] || salonNow().date;
      const keyboard: InlineButton[][] = actor.barbers.map((b) => [
        { text: `✂️ ${b.name} (${b.title})`, callback_data: `cal:day:${b.id}:${date}` },
      ]);
      await answerCallback(query.id);
      const text = `👥 <b>Оберіть майстра</b>\n\nДата: ${escapeHtml(formatHumanDateUK(date))}`;
      if (messageId) await editMessageText(chatId, messageId, text, keyboard);
      else await sendMessage(chatId, text, keyboard);
      return;
    }

    if (cmd === 'pick') {
      const barberId = parts[2];
      const month = parts[3] || salonNow().date.slice(0, 7);
      if (!canAccessBarber(actor, barberId)) {
        await answerCallback(query.id, 'Немає доступу до цього майстра', true);
        return;
      }
      const view = await buildMonthCalendarView(actor, barberId, month);
      await answerCallback(query.id);
      if (messageId) await editMessageText(chatId, messageId, view.text, view.keyboard);
      else await sendMessage(chatId, view.text, view.keyboard);
      return;
    }

    if (cmd === 'day') {
      const barberId = parts[2];
      const date = parts[3] || salonNow().date;
      if (!canAccessBarber(actor, barberId)) {
        await answerCallback(query.id, 'Немає доступу до цього майстра', true);
        return;
      }
      const view = await buildDayView(actor, barberId, date);
      await answerCallback(query.id);
      if (messageId) await editMessageText(chatId, messageId, view.text, view.keyboard);
      else await sendMessage(chatId, view.text, view.keyboard);
      return;
    }

    if (cmd === 'slots') {
      const barberId = parts[2];
      const date = parts[3];
      if (!canAccessBarber(actor, barberId)) {
        await answerCallback(query.id, 'Немає доступу', true);
        return;
      }
      const view = await buildSlotsToggleView(barberId, date);
      await answerCallback(query.id);
      if (messageId) await editMessageText(chatId, messageId, view.text, view.keyboard);
      return;
    }

    if (cmd === 'tog') {
      const barberId = parts[2];
      const date = parts[3];
      const hhmm = parts[4] || '';
      const timeSlot = `${hhmm.slice(0, 2)}:${hhmm.slice(2, 4)}`;
      if (!canAccessBarber(actor, barberId)) {
        await answerCallback(query.id, 'Немає доступу', true);
        return;
      }
      const res = await toggleDateSlot({
        barberId,
        date,
        timeSlot,
        reason: 'Закрито через Telegram',
        author: `tg:${chatId}`,
      });
      const toast =
        res.action === 'blocked'
          ? `🔒 ${timeSlot} закрито на ${date}`
          : res.action === 'unblocked'
          ? `🟢 ${timeSlot} відкрито на ${date}`
          : res.action === 'opened'
          ? `🟢 ${timeSlot} додатково відкрито на ${date}`
          : `Годину ${timeSlot} прибрано`;
      await answerCallback(query.id, toast);
      const view = await buildSlotsToggleView(barberId, date);
      if (messageId) await editMessageText(chatId, messageId, view.text, view.keyboard);
      return;
    }

    if (cmd === 'clear') {
      const barberId = parts[2];
      const date = parts[3];
      if (!canAccessBarber(actor, barberId)) {
        await answerCallback(query.id, 'Немає доступу', true);
        return;
      }
      await db.query(`DELETE FROM blocked_slots WHERE barber_id = $1 AND date = $2`, [barberId, date]);
      await answerCallback(query.id, '🔓 Усі ручні блокування дня знято');
      const view = await buildSlotsToggleView(barberId, date);
      if (messageId) await editMessageText(chatId, messageId, view.text, view.keyboard);
      return;
    }

    if (cmd === 'dayoff') {
      const barberId = parts[2];
      const date = parts[3];
      if (!canAccessBarber(actor, barberId)) {
        await answerCallback(query.id, 'Немає доступу', true);
        return;
      }
      const res = await toggleDateDayOff({ barberId, date, author: `tg:${chatId}` });
      await answerCallback(query.id, res.working ? `🟢 ${date} відкрито для запису` : `🔴 ${date} — вихідний`);
      const view = await buildDayView(actor, barberId, date);
      if (messageId) await editMessageText(chatId, messageId, view.text, view.keyboard);
      return;
    }

    if (cmd === 'phone') {
      const barberId = parts[2];
      const date = parts[3];
      if (!canAccessBarber(actor, barberId)) {
        await answerCallback(query.id, 'Немає доступу', true);
        return;
      }
      const view = await buildPhoneTimeView(barberId, date);
      await answerCallback(query.id);
      if (messageId) await editMessageText(chatId, messageId, view.text, view.keyboard);
      return;
    }

    if (cmd === 'pht') {
      const barberId = parts[2];
      const date = parts[3];
      const hhmm = parts[4];
      const timeSlot = `${hhmm.slice(0, 2)}:${hhmm.slice(2, 4)}`;
      if (!canAccessBarber(actor, barberId)) {
        await answerCallback(query.id, 'Немає доступу', true);
        return;
      }
      const keyboard: InlineButton[][] = [
        [
          { text: '30 хв', callback_data: `cal:phd:${barberId}:${date}:${hhmm}:30` },
          { text: '45 хв', callback_data: `cal:phd:${barberId}:${date}:${hhmm}:45` },
          { text: '60 хв', callback_data: `cal:phd:${barberId}:${date}:${hhmm}:60` },
          { text: '90 хв', callback_data: `cal:phd:${barberId}:${date}:${hhmm}:90` },
        ],
        [{ text: '◀ Обрати інший час', callback_data: `cal:phone:${barberId}:${date}` }],
      ];
      await answerCallback(query.id);
      if (messageId) {
        await editMessageText(
          chatId,
          messageId,
          `📞 <b>Запис по телефону</b>\n📅 ${escapeHtml(formatHumanDateUK(date))} о <b>${escapeHtml(timeSlot)}</b>\n\nОберіть тривалість візиту:`,
          keyboard
        );
      }
      return;
    }

    if (cmd === 'phd') {
      const barberId = parts[2];
      const date = parts[3];
      const hhmm = parts[4];
      const duration = Number(parts[5]) || 60;
      const timeSlot = `${hhmm.slice(0, 2)}:${hhmm.slice(2, 4)}`;
      if (!canAccessBarber(actor, barberId)) {
        await answerCallback(query.id, 'Немає доступу', true);
        return;
      }

      await db.query(
        `INSERT INTO bot_state (telegram_id, state, payload, updated_at)
         VALUES ($1, 'awaiting_phone_booking', $2, CURRENT_TIMESTAMP)
         ON CONFLICT (telegram_id) DO UPDATE SET state = EXCLUDED.state, payload = EXCLUDED.payload, updated_at = CURRENT_TIMESTAMP`,
        [chatId, JSON.stringify({ barberId, date, timeSlot, duration })]
      );

      await answerCallback(query.id);
      const keyboard: InlineButton[][] = [
        [{ text: '⚡ Записати одразу (без імені)', callback_data: 'cal:phgo' }],
        [{ text: '❌ Скасувати', callback_data: `cal:phcancel:${barberId}:${date}` }],
      ];
      if (messageId) {
        await editMessageText(
          chatId,
          messageId,
          `📞 <b>Запис по телефону</b>\n📅 ${escapeHtml(formatHumanDateUK(date))} о <b>${escapeHtml(timeSlot)}</b> (${duration} хв)\n\n` +
            `Надішліть повідомленням <b>імʼя та/або телефон клієнта</b> (напр. <code>Олександр +380501234567</code>), або натисніть кнопку нижче:`,
          keyboard
        );
      }
      return;
    }

    if (cmd === 'phgo') {
      const { rows } = await db.query(
        `SELECT payload FROM bot_state WHERE telegram_id = $1 AND state = 'awaiting_phone_booking'`,
        [chatId]
      );
      if (!rows.length) {
        await answerCallback(query.id, 'Час очікування минув, почніть заново');
        return;
      }
      const payload = JSON.parse(rows[0].payload);
      await db.query(`DELETE FROM bot_state WHERE telegram_id = $1`, [chatId]);
      await answerCallback(query.id, 'Запис створено!');
      await finalizePhoneBookingFromBot(chatId, actor, payload);
      return;
    }

    if (cmd === 'phcancel') {
      await db.query(`DELETE FROM bot_state WHERE telegram_id = $1`, [chatId]);
      const barberId = parts[2] || actor.defaultBarberId;
      const date = parts[3] || salonNow().date;
      await answerCallback(query.id, 'Скасовано');
      if (barberId && messageId) {
        const view = await buildDayView(actor, barberId, date);
        await editMessageText(chatId, messageId, view.text, view.keyboard);
      }
      return;
    }

    if (cmd === 'bks') {
      const barberId = parts[2];
      const date = parts[3];
      if (!canAccessBarber(actor, barberId)) {
        await answerCallback(query.id, 'Немає доступу', true);
        return;
      }
      const day = await getBarberDayState(barberId, date, 30);
      const active = day.bookings.filter((b) => b.status === 'active');
      const keyboard: InlineButton[][] = active.map((b) => [
        {
          text: `${b.timeSlot} — ${b.customerName} (${b.serviceName.slice(0, 22)})`,
          callback_data: `cal:bkinfo:${b.id}:${barberId}:${date}`,
        },
      ]);
      keyboard.push([{ text: '◀ Назад до дня', callback_data: `cal:day:${barberId}:${date}` }]);
      await answerCallback(query.id);
      if (messageId) {
        await editMessageText(
          chatId,
          messageId,
          `📋 <b>Оберіть запис — ${escapeHtml(day.barberName)} (${escapeHtml(date)})</b>`,
          keyboard
        );
      }
      return;
    }

    if (cmd === 'bkinfo') {
      const bookingId = Number(parts[2]);
      const { rows } = await db.query(
        `SELECT b.*, COALESCE(t.phone, b.guest_phone) AS customer_phone, br.name AS barber_name
         FROM bookings b
         LEFT JOIN telegram_links t ON t.email = b.customerEmail
         LEFT JOIN barbers br ON br.id::text = b.barberId
         WHERE b.id = $1`,
        [bookingId]
      );
      const bk = rows[0];
      if (!bk || !canAccessBarber(actor, String(bk.barberid))) {
        await answerCallback(query.id, 'Запис не знайдено', true);
        return;
      }
      const text =
        `💈 <b>Запис #${bk.id}</b> (${escapeHtml(bk.status)})\n\n` +
        `✂️ Майстер: ${escapeHtml(bk.barber_name || bk.barberid)}\n` +
        `📅 Дата: ${escapeHtml(formatHumanDateUK(bk.date))}\n` +
        `🕒 Час: ${escapeHtml(bk.timeslot)}${bk.endtime ? ` – ${escapeHtml(bk.endtime)}` : ''}\n` +
        `🪒 Послуга: ${escapeHtml(bk.servicename || 'Стрижка')}${bk.serviceprice ? ` (${escapeHtml(bk.serviceprice)})` : ''}\n` +
        `👤 Клієнт: ${escapeHtml(bk.customername)}` +
        (bk.customer_phone ? `\n📱 Телефон: ${escapeHtml(bk.customer_phone)}` : '') +
        (bk.admin_note ? `\n📝 Примітка: ${escapeHtml(bk.admin_note)}` : '');

      const keyboard: InlineButton[][] = [];
      if (bk.status === 'active') {
        keyboard.push([
          { text: '✅ Виконано', callback_data: `cal:bk:done:${bk.id}` },
          { text: '🚫 Не прийшов', callback_data: `cal:bk:noshow:${bk.id}` },
        ]);
        keyboard.push([{ text: '❌ Скасувати запис (звільнити час)', callback_data: `cal:bk:cancel:${bk.id}` }]);
      }
      keyboard.push([{ text: '◀ Назад до дня', callback_data: `cal:day:${bk.barberid}:${bk.date}` }]);

      await answerCallback(query.id);
      if (messageId) await editMessageText(chatId, messageId, text, keyboard);
      return;
    }

    if (cmd === 'bk') {
      const action = parts[2]; // done | noshow | cancel
      const bookingId = Number(parts[3]);
      const { rows } = await db.query(
        `SELECT b.*, br.name AS barber_name, br.commission_rate, br.deduct_materials FROM bookings b
         LEFT JOIN barbers br ON br.id::text = b.barberId WHERE b.id = $1`,
        [bookingId]
      );
      const bk = rows[0];
      if (!bk || !canAccessBarber(actor, String(bk.barberid))) {
        await answerCallback(query.id, 'Запис не знайдено або немає прав', true);
        return;
      }

      if (action === 'cancel') {
        await db.query(`UPDATE bookings SET status = 'cancelled' WHERE id = $1`, [bookingId]);
        if (bk.status === 'active') {
          await Promise.all([
            bk.customeremail
              ? notifyClient(
                  bk.customeremail,
                  `<b>Ваш візит скасовано</b>\n\n${escapeHtml(bk.date)} о ${escapeHtml(bk.timeslot)}\n` +
                    `${escapeHtml(bk.servicename || 'Послуга')}\n\nЯкщо це помилка — зателефонуйте нам або запишіться знову на сайті.`
                ).catch(() => {})
              : Promise.resolve(),
            notifyBookingCancelled(bookingId, {
              excludeChatId: chatId,
              cancelledBy: actor.isAdmin ? 'Адміністратор' : 'Майстер',
            }).catch(() => {}),
          ]);
        }
        await answerCallback(query.id, `❌ Запис #${bookingId} скасовано, час вільний`);
      } else if (action === 'noshow') {
        await db.query(`UPDATE bookings SET status = 'no_show' WHERE id = $1`, [bookingId]);
        await answerCallback(query.id, `🚫 Запис #${bookingId}: клієнт не прийшов`);
      } else if (action === 'done') {
        const revenue = parsePrice(bk.serviceprice);
        const writeOff = await writeOffBooking(bookingId, undefined, `tg:${chatId}`).catch(() => ({
          materialCost: 0,
          lines: [],
          skipped: true,
        }));
        const materialCost = writeOff.skipped ? toNumber(bk.material_cost) : writeOff.materialCost;
        const rate = toNumber(bk.commission_rate, 35);
        const payout = calcPayout({
          revenue,
          materialCost,
          rate,
          deductMaterials: bk.deduct_materials !== false,
        });
        const accountId = await defaultAccountId().catch(() => null);
        await db.query(
          `UPDATE bookings
           SET status = 'completed',
               final_price = COALESCE(final_price, $1),
               material_cost = $2,
               payout_amount = $3,
               payout_rate = $4,
               completed_at = COALESCE(completed_at, CURRENT_TIMESTAMP),
               payment_account_id = COALESCE(payment_account_id, $5),
               payment_method = COALESCE(payment_method, 'cash')
           WHERE id = $6`,
          [payout.revenue, materialCost, payout.payout, rate, accountId, bookingId]
        );
        if (accountId && revenue > 0) {
          await recordTransaction({
            accountId,
            direction: 'income',
            amount: revenue,
            categoryKey: 'service',
            bookingId,
            barberId: String(bk.barberid),
            note: `${bk.servicename || 'Послуга'} — ${bk.customername}`,
            author: `tg:${chatId}`,
          }).catch(() => {});
        }
        await alertLowStock().catch(() => {});
        await answerCallback(
          query.id,
          `✅ Запис #${bookingId} проведено (${round2(revenue)} грн, виплата ${round2(payout.payout)} грн)`
        );
      }

      const view = await buildDayView(actor, String(bk.barberid), bk.date);
      if (messageId) await editMessageText(chatId, messageId, view.text, view.keyboard);
      return;
    }
  }

  // ─── Керування підпискою, бюджетом і економ-режимом Eleven AI ВИКЛЮЧНО для @MitsuSane ───
  if (data.startsWith('devsub:')) {
    const allowed = await isDeveloperTelegram(chatId, query.from?.username);
    if (!allowed) {
      await answerCallback(query.id);
      return;
    }

    const [, action, arg] = data.split(':');

    if (action === 'stats') {
      const period: AiStatsPeriod = arg === 'today' ? 'today' : arg === 'all' ? 'all' : 'month';
      const report = await getAiAnalyticsReport(period);
      const view = buildDevStatsView(report);
      await answerCallback(query.id, 'Оновлено');
      if (messageId) {
        await editMessageText(chatId, messageId, view.text, view.keyboard).catch(() =>
          sendMessage(chatId, view.text, view.keyboard)
        );
      } else {
        await sendMessage(chatId, view.text, view.keyboard);
      }
      return;
    }

    if (action === 'last') {
      const lim = Math.max(1, Math.min(20, Number(arg) || 10));
      const items = await getRecentAiRequests(lim);
      const view = buildDevLastView(items, lim);
      await answerCallback(query.id, 'Оновлено');
      if (messageId) {
        await editMessageText(chatId, messageId, view.text, view.keyboard).catch(() =>
          sendMessage(chatId, view.text, view.keyboard)
        );
      } else {
        await sendMessage(chatId, view.text, view.keyboard);
      }
      return;
    }

    let nextStatus = await getAiSubscriptionStatus({ notifyDev: false });
    let toast = 'Оновлено';

    if (action === 'add') {
      const months = Number(arg) || 1;
      nextStatus = await extendAiSubscriptionMonths(months);
      toast = `✅ Продовжено на +${months} міс. (до ${nextStatus.untilFormatted || '—'})`;
    } else if (action === 'pause') {
      nextStatus = await pauseAiSubscription();
      toast = '⏸ Eleven AI призупинено';
    } else if (action === 'resume') {
      nextStatus = await resumeAiSubscription();
      toast = nextStatus.active ? '▶ Eleven AI активовано' : 'Паузу знято, але термін підписки минув';
    } else if (action === 'unlimited') {
      nextStatus = await setAiSubscriptionUntil('unlimited');
      toast = '♾ Увімкнено безлімітний доступ';
    } else if (action === 'mode') {
      if (arg === 'inferway') {
        const pairs: [string, string][] = [
          ['ai_provider', 'openai'],
          ['ai_base_url', 'https://api.inferway.ai/v1'],
          ['ai_model', 'qwen/qwen4-35b-a3b-uncensored'],
        ];
        for (const [k, v] of pairs) {
          await db.query(
            `INSERT INTO site_settings (key, value) VALUES ($1, $2)
             ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
            [k, v]
          );
        }
        toast = '🚀 Увімкнено Inferway (Qwen · автозаміна ключів)';
      } else {
        const targetModel = arg === 'eco' ? ECONOMY_GEMINI_MODEL : '';
        const pairs: [string, string][] = [
          ['ai_provider', 'gemini'],
          ['ai_model', targetModel],
        ];
        for (const [k, v] of pairs) {
          await db.query(
            `INSERT INTO site_settings (key, value) VALUES ($1, $2)
             ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
            [k, v]
          );
        }
        toast = arg === 'eco' ? '⚡ Увімкнено Gemini (3.1 Flash-Lite)' : '⚖️ Увімкнено Gemini (3.5 Flash-Lite)';
      }
    } else if (action === 'budget') {
      if (arg === 'off') {
        await setAiBudgetCapUah(null);
        toast = '🔓 Ліміт бюджету знято';
      } else {
        const cap = Number(arg) || 50;
        await setAiBudgetCapUah(cap);
        toast = `🛡 Встановлено ліміт ${cap} грн/міс`;
      }
    }

    const view = await renderDevSubView(nextStatus);
    await answerCallback(query.id, toast);
    if (messageId) {
      await editMessageText(chatId, messageId, view.text, view.keyboard).catch(() =>
        sendMessage(chatId, view.text, view.keyboard)
      );
    } else {
      await sendMessage(chatId, view.text, view.keyboard);
    }
    return;
  }

  // ─── Підтвердження / скасування дій ШІ-асистента та скидання історії ───
  if (data.startsWith('ai:')) {
    const actor = await resolveBotActor(chatId, query.from);
    if (!actor) {
      await answerCallback(query.id, 'Доступ лише для майстрів та адміністраторів', true);
      return;
    }

    const [, subCmd, token] = data.split(':');
    if (subCmd === 'reset') {
      await clearTelegramHistory(`tg:${chatId}`);
      await answerCallback(query.id, 'Історію ШІ-чату очищено');
      await sendMessage(chatId, '🧹 <b>Історію ШІ-асистента очищено.</b> Можете починати новий діалог.');
      return;
    }

    if ((subCmd === 'confirm' || subCmd === 'cancel') && token) {
      await answerCallback(query.id, subCmd === 'confirm' ? 'Виконую…' : 'Скасовую…');
      try {
        const res = await resolvePendingConfirmation(token, [`tg:${chatId}`], subCmd, toAiActor(chatId, actor));
        if (messageId) {
          await editMessageText(chatId, messageId, escapeHtml(res.reply)).catch(() =>
            sendMessage(chatId, escapeHtml(res.reply))
          );
        } else {
          await sendMessage(chatId, escapeHtml(res.reply));
        }
      } catch (err: unknown) {
        if (err instanceof AiSubscriptionExpiredError) {
          await sendMessage(chatId, `⏳ <b>Eleven AI:</b> ${escapeHtml(err.message)}`);
        } else {
          await sendMessage(chatId, `⚠️ <b>Eleven AI:</b> ${escapeHtml(AI_GENERIC_ERROR)}`);
        }
      }
      return;
    }
  }

  await answerCallback(query.id);
}

export async function POST(request: Request) {
  try {
    await ensureSchema();

    // Обовʼязкова перевірка підпису Telegram Webhook (захист від підробки запитів)
    const expectedSecret = await getServerSecret('telegram_webhook_secret', 'TELEGRAM_WEBHOOK_SECRET');
    const providedSecret = request.headers.get('x-telegram-bot-api-secret-token');
    if (!expectedSecret || !safeTokenEqual(providedSecret, expectedSecret)) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const body = await request.json();

    if (body.callback_query) {
      await handleCallback(body.callback_query);
      return NextResponse.json({ ok: true });
    }

    const message = body.message;
    if (!message || !message.chat) return NextResponse.json({ ok: true });

    const chatId = message.chat.id.toString();
    const from = message.from || {};
    const text = message.text ? message.text.trim() : '';

    // ─── Крок 2 верифікації клієнта, 1-клік бронювання/входу АБО автоприв'язка майстра за номером ───
    if (message.contact) {
      const phone = String(message.contact.phone_number || '');
      const digits = normalizePhoneDigits(phone);
      const pendingRes = await db.query(`SELECT email, code FROM verification_codes WHERE telegramId = $1`, [chatId]);

      if (pendingRes.rows.length > 0) {
        const { email, code } = pendingRes.rows[0];
        const emailLinkCheck = await db.query(`SELECT telegramId FROM telegram_links WHERE email = $1`, [email]);
        if (emailLinkCheck.rows.length > 0) {
          await sendMessage(chatId, `Ця пошта (${escapeHtml(email)}) вже привʼязана до іншого акаунта.`);
          return NextResponse.json({ ok: true });
        }

        await db.query(
          `INSERT INTO telegram_links (email, telegramId, phone, username) VALUES ($1, $2, $3, $4)`,
          [email, chatId, phone, normalizeUsername(from.username) || null]
        );
        await db.query(`DELETE FROM verification_codes WHERE code = $1`, [code]);
        await upsertClient(email, message.contact.first_name || null, phone);

        // Якщо цей номер збігається з номером майстра — прив'язуємо і картку майстра!
        if (digits.length >= 9) {
          await db.query(
            `UPDATE barbers SET telegram_id = $1
             WHERE regexp_replace(COALESCE(telegram_phone, ''), '\\D', '', 'g') LIKE $2`,
            [chatId, `%${digits.slice(-9)}`]
          );
        }

        await sendMessageRemovingKeyboard(
          chatId,
          `<b>Готово</b>\n\nПошта ${escapeHtml(email)} та номер ${escapeHtml(phone)} привʼязані. ` +
            `Форма запису на сайті відкрита.\n\nСюди надходитимуть підтвердження, нагадування за дві години до візиту та запити на оцінку.`
        );
        return NextResponse.json({ ok: true });
      }

      // ─── 1-клік підтвердження чернетки бронювання після передачі контакту ───
      const { rows: pendingBookingRows } = await db.query(
        `SELECT * FROM pending_bookings
         WHERE telegram_id = $1 AND status = 'awaiting_phone' AND expires_at > NOW()
         ORDER BY created_at DESC LIMIT 1`,
        [chatId]
      );
      if (pendingBookingRows.length > 0) {
        const pb = pendingBookingRows[0];
        const name = resolveTelegramClientName(from, message.contact, pb.customer_name);
        const identity = await upsertTelegramClientIdentity({
          chatId,
          phone,
          name,
          username: from.username,
          preferredEmail: pb.customer_email,
        });
        await finalizePendingBooking(pb, chatId, from, identity);
        return NextResponse.json({ ok: true });
      }

      // ─── 1-клік вхід у профіль на сайті після передачі контакту ───
      const { rows: pendingAuthRows } = await db.query(
        `SELECT * FROM telegram_auth_tokens
         WHERE telegram_id = $1 AND status = 'awaiting_phone' AND expires_at > NOW()
         ORDER BY created_at DESC LIMIT 1`,
        [chatId]
      );
      if (pendingAuthRows.length > 0) {
        const authRow = pendingAuthRows[0];
        const name = resolveTelegramClientName(from, message.contact, null);
        const identity = await upsertTelegramClientIdentity({
          chatId,
          phone,
          name,
          username: from.username,
        });
        await db.query(
          `UPDATE telegram_auth_tokens
           SET status = 'confirmed',
               customer_email = $1,
               customer_name = $2,
               customer_phone = $3
           WHERE token = $4`,
          [identity.email, identity.name, identity.phone, authRow.token]
        );
        const actor = await resolveBotActor(chatId, from).catch(() => null);
        if (actor) {
          await sendReplyKeyboard(
            chatId,
            `✅ <b>Вхід підтверджено!</b>\n\nПовертайтеся на сайт — ви вже увійшли в Eleven Barbershop.`,
            staffReplyKeyboard(actor)
          );
        } else {
          await sendMessageRemovingKeyboard(
            chatId,
            `✅ <b>Вхід підтверджено!</b>\n\nПовертайтеся на сайт — ваш акаунт запамʼятано на цьому пристрої на 90 днів.`
          );
        }
        return NextResponse.json({ ok: true });
      }

      // Не було клієнтської верифікації — перевіряємо, чи це майстер поділився контактом
      if (digits.length >= 9) {
        const { rows: matchedBarbers } = await db.query(
          `UPDATE barbers SET telegram_id = $1, telegram_username = COALESCE(NULLIF(telegram_username, ''), $2)
           WHERE regexp_replace(COALESCE(telegram_phone, ''), '\\D', '', 'g') LIKE $3
           RETURNING id, name`,
          [chatId, normalizeUsername(from.username) || null, `%${digits.slice(-9)}`]
        );
        if (matchedBarbers.length > 0) {
          const actor = await resolveBotActor(chatId, from);
          if (actor && actor.defaultBarberId) {
            await sendReplyKeyboard(
              chatId,
              `✅ <b>Telegram підключено для майстра ${escapeHtml(matchedBarbers[0].name)}!</b>\n\n` +
                `Тепер усі нові записи приходитимуть сюди миттєво, і ви можете закривати години прямо в боті.`,
              staffReplyKeyboard(actor)
            );
            const view = await buildDayView(actor, actor.defaultBarberId, salonNow().date);
            await sendMessage(chatId, view.text, view.keyboard);
            return NextResponse.json({ ok: true });
          }
        }
      }

      await sendMessageRemovingKeyboard(
        chatId,
        'Номер отримано, але активного запиту не знайдено. Оберіть послугу й час на сайті, щоб записатися: ' + SITE_URL
      );
      return NextResponse.json({ ok: true });
    }

    // ─── Персональне посилання прив'язки майстра: /start barber_<token> ───
    if (text.startsWith('/start barber_')) {
      const token = text.replace('/start barber_', '').trim();
      const { rows } = await db.query(`SELECT id, name, title FROM barbers WHERE telegram_token = $1`, [token]);
      if (!rows.length) {
        await sendMessage(chatId, 'Посилання для підключення майстра застаріле або невірне. Скопіюйте свіже в адмінці → «Майстри».');
        return NextResponse.json({ ok: true });
      }

      const barber = rows[0];
      await db.query(
        `UPDATE barbers SET telegram_id = $1, telegram_username = COALESCE(NULLIF($2, ''), telegram_username) WHERE id = $3`,
        [chatId, normalizeUsername(from.username), barber.id]
      );

      const actor = await resolveBotActor(chatId, from);
      await sendReplyKeyboard(
        chatId,
        `✅ <b>Вітаємо, ${escapeHtml(barber.name)}!</b>\n\n` +
          `Ваш Telegram успішно підключено до Eleven Barbershop.\n` +
          `• Нові записи та скасування надходитимуть сюди миттєво.\n` +
          `• Через меню внизу можна переглядати календар, закривати години на один день і додавати записи по телефону.`,
        actor ? staffReplyKeyboard(actor) : [[{ text: '📅 Сьогодні' }, { text: '🗓 Календар' }]]
      );

      if (actor) {
        const view = await buildDayView(actor, String(barber.id), salonNow().date);
        await sendMessage(chatId, view.text, view.keyboard);
      }
      return NextResponse.json({ ok: true });
    }

    // ─── Швидке підтвердження бронювання в 1 клік: /start book_<token> ───
    if (text.startsWith('/start book_')) {
      const token = text.replace('/start book_', '').trim();
      await db.query(`DELETE FROM pending_bookings WHERE expires_at < NOW()`).catch(() => {});

      const { rows: pbRows } = await db.query(
        `SELECT * FROM pending_bookings
         WHERE token = $1 AND status IN ('pending', 'awaiting_phone') AND expires_at > NOW()`,
        [token]
      );
      if (!pbRows.length) {
        await sendMessage(
          chatId,
          `⏳ Час підтвердження цього запису минув (15 хв).\n\nПоверніться на сайт і оберіть час ще раз: ${SITE_URL}`
        );
        return NextResponse.json({ ok: true });
      }
      const pb = pbRows[0];

      // Перевіряємо, чи ми вже знаємо цей Telegram + номер телефону
      const existingLink = await db.query(
        `SELECT tl.email, tl.phone, c.name AS client_name
         FROM telegram_links tl
         LEFT JOIN clients c ON lower(c.email) = lower(tl.email)
         WHERE tl.telegramId = $1
         LIMIT 1`,
        [chatId]
      );

      if (existingLink.rows.length > 0 && existingLink.rows[0].phone) {
        const link = existingLink.rows[0];
        const cleanUname = normalizeUsername(from.username);
        if (cleanUname) {
          await db
            .query(`UPDATE telegram_links SET username = $1 WHERE telegramId = $2`, [cleanUname, chatId])
            .catch(() => {});
        }
        const name = resolveTelegramClientName(from, null, link.client_name || pb.customer_name);
        await finalizePendingBooking(pb, chatId, from, {
          email: String(link.email),
          name,
          phone: String(link.phone),
        });
        return NextResponse.json({ ok: true });
      }

      // Новий клієнт (або ще без номера) — просимо 1 раз натиснути кнопку контакту
      await db.query(
        `UPDATE pending_bookings SET status = 'awaiting_phone', telegram_id = $1 WHERE token = $2`,
        [chatId, token]
      );
      const { rows: brRows } = await db.query(`SELECT name FROM barbers WHERE id::text = $1`, [String(pb.barber_id)]);
      const barberName = brRows[0]?.name || 'Майстер';

      await sendContactKeyboard(
        chatId,
        `💈 <b>Підтвердження візиту в Eleven Barbershop</b>\n\n` +
          `✂️ Майстер: <b>${escapeHtml(barberName)}</b>\n` +
          `🪒 Послуга: <b>${escapeHtml(pb.service_name || 'Стрижка')}</b>` +
          (pb.service_price ? ` (${escapeHtml(pb.service_price)})` : '') +
          `\n📅 Дата: <b>${escapeHtml(formatHumanDateUK(pb.date))}</b> о <b>${escapeHtml(pb.time_slot)}</b>\n\n` +
          `Натисніть кнопку <b>«📱 Надіслати номер телефону»</b> нижче — це потрібно лише 1 раз для захисту від спаму. Одразу після цього запис буде підтверджено!`
      );
      return NextResponse.json({ ok: true });
    }

    // ─── Швидкий вхід на сайт через Telegram: /start login_<token> ───
    if (text.startsWith('/start login_')) {
      const token = text.replace('/start login_', '').trim();
      await db.query(`DELETE FROM telegram_auth_tokens WHERE expires_at < NOW()`).catch(() => {});

      const { rows: authRows } = await db.query(
        `SELECT * FROM telegram_auth_tokens
         WHERE token = $1 AND status IN ('pending', 'awaiting_phone') AND expires_at > NOW()`,
        [token]
      );
      if (!authRows.length) {
        await sendMessage(
          chatId,
          `⏳ Посилання для входу застаріло. Натисніть «Увійти» на сайті ще раз: ${SITE_URL}`
        );
        return NextResponse.json({ ok: true });
      }

      const existingLink = await db.query(
        `SELECT tl.email, tl.phone, c.name AS client_name
         FROM telegram_links tl
         LEFT JOIN clients c ON lower(c.email) = lower(tl.email)
         WHERE tl.telegramId = $1
         LIMIT 1`,
        [chatId]
      );

      if (existingLink.rows.length > 0 && existingLink.rows[0].phone) {
        const link = existingLink.rows[0];
        const name = resolveTelegramClientName(from, null, link.client_name);
        await db.query(
          `UPDATE telegram_auth_tokens
           SET status = 'confirmed',
               telegram_id = $1,
               customer_email = $2,
               customer_name = $3,
               customer_phone = $4
           WHERE token = $5`,
          [chatId, String(link.email), name, String(link.phone), token]
        );
        const loginActor = await resolveBotActor(chatId, from).catch(() => null);
        if (loginActor) {
          await sendReplyKeyboard(
            chatId,
            `✅ <b>Вхід на сайт підтверджено!</b>\n\nПовертайтеся в браузер — ваш кабінет Eleven Barbershop уже відкрито. Панель керування та ШІ-асистент активні нижче.`,
            staffReplyKeyboard(loginActor)
          );
        } else {
          await sendMessage(
            chatId,
            `✅ <b>Вхід на сайт підтверджено!</b>\n\nПовертайтеся в браузер — ваш профіль Eleven Barbershop уже відкрито.`
          );
        }
        return NextResponse.json({ ok: true });
      }

      await db.query(
        `UPDATE telegram_auth_tokens SET status = 'awaiting_phone', telegram_id = $1 WHERE token = $2`,
        [chatId, token]
      );
      await sendContactKeyboard(
        chatId,
        `🔐 <b>Вхід в Eleven Barbershop</b>\n\nНатисніть кнопку <b>«📱 Надіслати номер телефону»</b> нижче, щоб увійти (потрібно лише 1 раз):`
      );
      return NextResponse.json({ ok: true });
    }

    // ─── Крок 1 верифікації клієнта: /start <код> ───
    if (text.startsWith('/start ')) {
      const code = text.split(' ')[1];

      const existingLink = await db.query(`SELECT email FROM telegram_links WHERE telegramId = $1`, [chatId]);
      if (existingLink.rows.length > 0) {
        await sendMessage(
          chatId,
          `Ваш Telegram уже привʼязаний до пошти: ${escapeHtml(existingLink.rows[0].email)}.`
        );
        return NextResponse.json({ ok: true });
      }

      const codeRes = await db.query(`SELECT email FROM verification_codes WHERE code = $1`, [code]);
      if (codeRes.rows.length === 0) {
        await sendMessage(chatId, 'Невірний або застарілий код підтвердження. Оновіть сторінку на сайті.');
        return NextResponse.json({ ok: true });
      }

      const email = codeRes.rows[0].email;

      const emailLinkCheck = await db.query(`SELECT telegramId FROM telegram_links WHERE email = $1`, [email]);
      if (emailLinkCheck.rows.length > 0) {
        await sendMessage(chatId, `Ця пошта (${escapeHtml(email)}) вже привʼязана до іншого Telegram.`);
        return NextResponse.json({ ok: true });
      }

      await db.query(`UPDATE verification_codes SET telegramId = $1 WHERE code = $2`, [chatId, code]);
      await sendContactKeyboard(
        chatId,
        `Пошту ${escapeHtml(email)} знайдено.\n\nЩоб завершити захист від спаму, поділіться номером телефону кнопкою нижче.`
      );
      return NextResponse.json({ ok: true });
    }

    // ─── Приватне керування підпискою Eleven AI ВИКЛЮЧНО для @MitsuSane (/sub) ───
    if (/^\/sub(?:@\w+)?(?:\s+.*)?$/i.test(text) && (await isDeveloperTelegram(chatId, from?.username))) {
      const arg = text.replace(/^\/sub(?:@\w+)?/i, '').trim();
      let subStatus = await getAiSubscriptionStatus({ notifyDev: false });

      if (arg) {
        const addMatch = arg.match(/^\+?(\d+)$/);
        const low = arg.toLowerCase();
        if (addMatch) {
          subStatus = await extendAiSubscriptionMonths(Number(addMatch[1]));
        } else if (low === 'off' || low === 'pause' || low === 'stop') {
          subStatus = await pauseAiSubscription();
        } else if (low === 'on' || low === 'resume') {
          subStatus = await resumeAiSubscription();
        } else if (low === 'unlimited' || low === 'inf' || low === 'безліміт') {
          subStatus = await setAiSubscriptionUntil('unlimited');
        } else {
          const parsed = parseFlexibleDateISO(arg);
          if (parsed) {
            subStatus = await setAiSubscriptionUntil(parsed);
          } else {
            await sendMessage(
              chatId,
              `⚠️ Невірний аргумент для /sub.\nПриклади: <code>/sub</code>, <code>/sub +1</code>, <code>/sub +3</code>, <code>/sub off</code>, <code>/sub on</code>, <code>/sub 2027-02-28</code>, <code>/sub unlimited</code>.`
            );
            return NextResponse.json({ ok: true });
          }
        }
      }

      const view = await renderDevSubView(subStatus);
      await sendMessage(chatId, view.text, view.keyboard);
      return NextResponse.json({ ok: true });
    }

    // ─── Приватне керування місячним лімітом бюджету API ВИКЛЮЧНО для @MitsuSane (/budget) ───
    if (/^\/budget(?:@\w+)?(?:\s+.*)?$/i.test(text) && (await isDeveloperTelegram(chatId, from?.username))) {
      const arg = text.replace(/^\/budget(?:@\w+)?/i, '').trim().toLowerCase();
      if (arg) {
        if (arg === 'off' || arg === '0' || arg === 'none') {
          await setAiBudgetCapUah(null);
        } else if (/^\d+$/.test(arg) && Number(arg) >= 5 && Number(arg) <= 10000) {
          await setAiBudgetCapUah(Number(arg));
        } else {
          await sendMessage(
            chatId,
            `⚠️ Невірний аргумент для /budget.\nПриклади: <code>/budget</code>, <code>/budget 50</code>, <code>/budget 100</code>, <code>/budget off</code>.`
          );
          return NextResponse.json({ ok: true });
        }
      }
      const view = await renderDevSubView();
      await sendMessage(chatId, view.text, view.keyboard);
      return NextResponse.json({ ok: true });
    }

    // ─── Приватна аналітика витрат по майстрах та піків за хвилину ВИКЛЮЧНО для @MitsuSane (/stats) ───
    if (/^\/(?:stats|analytics)(?:@\w+)?(?:\s+.*)?$/i.test(text) && (await isDeveloperTelegram(chatId, from?.username))) {
      const arg = text.replace(/^\/(?:stats|analytics)(?:@\w+)?/i, '').trim().toLowerCase();
      const period: AiStatsPeriod =
        arg === 'today' || arg === 'день' || arg === 'сьогодні'
          ? 'today'
          : arg === 'all' || arg === 'все' || arg === 'весь'
            ? 'all'
            : 'month';
      const report = await getAiAnalyticsReport(period);
      const view = buildDevStatsView(report);
      await sendMessage(chatId, view.text, view.keyboard);
      return NextResponse.json({ ok: true });
    }

    // ─── Приватний перегляд останніх запитів до Eleven AI ВИКЛЮЧНО для @MitsuSane (/last) ───
    if (/^\/(?:last|logs)(?:@\w+)?(?:\s+.*)?$/i.test(text) && (await isDeveloperTelegram(chatId, from?.username))) {
      const arg = text.replace(/^\/(?:last|logs)(?:@\w+)?/i, '').trim();
      const lim = /^\d+$/.test(arg) ? Math.max(1, Math.min(20, Number(arg))) : 10;
      const items = await getRecentAiRequests(lim);
      const view = buildDevLastView(items, lim);
      await sendMessage(chatId, view.text, view.keyboard);
      return NextResponse.json({ ok: true });
    }

    // ─── Перевіряємо, чи це майстер / адмін ───
    const [actor, isDev] = await Promise.all([
      resolveBotActor(chatId, from),
      isDeveloperTelegram(chatId, from?.username),
    ]);

    const STAFF_MENU_BUTTONS = [
      '📅 Сьогодні',
      '📆 Завтра',
      '🗓 Календар',
      '📞 Запис по телефону',
      '👥 Майстри',
      '🤖 ШІ-Асистент',
    ];

    // ─── Очікування введення імені/телефону для запису по телефону ───
    if (actor && text && !text.startsWith('/') && !STAFF_MENU_BUTTONS.includes(text)) {
      const { rows: stateRows } = await db.query(
        `SELECT payload FROM bot_state
         WHERE telegram_id = $1 AND state = 'awaiting_phone_booking'
           AND updated_at > CURRENT_TIMESTAMP - INTERVAL '30 minutes'`,
        [chatId]
      );
      if (stateRows.length > 0) {
        const payload = JSON.parse(stateRows[0].payload);
        await db.query(`DELETE FROM bot_state WHERE telegram_id = $1`, [chatId]);
        await finalizePhoneBookingFromBot(chatId, actor, payload, text);
        return NextResponse.json({ ok: true });
      }
    }

    // ─── Команди та кнопки панелі майстра / адміна ───
    if (actor) {
      const today = salonNow().date;

      if (text === '🤖 ШІ-Асистент' || text === '/ai') {
        const sub = await getAiSubscriptionStatus({ notifyDev: true });
        if (!sub.active) {
          await sendMessage(chatId, `⏳ <b>Eleven AI:</b> ${escapeHtml(sub.userMessage || '')}`);
          return NextResponse.json({ ok: true });
        }

        const examples = actor.isAdmin
          ? `• <i>«11:45 закрий будь ласка у вівторок для Лілії»</i>\n` +
            `• <i>«На 30 число закрий день для Катерини»</i>\n` +
            `• <i>«Відкрий усі дні»</i>\n` +
            `• <i>«Додай послугу Укладка 350 грн 30 хв»</i>\n` +
            `• <i>«Зміни ціну дитячої стрижки на 650 грн»</i>\n` +
            `• <i>«Яка виручка і скільки записів на сьогодні?»</i>`
          : `• <i>«11:45 закрий будь ласка у вівторок»</i>\n` +
            `• <i>«На 30 число закрий день»</i>\n` +
            `• <i>«Відкрий усі дні»</i>\n` +
            `• <i>«Хто записаний до мене на завтра?»</i>\n` +
            `• <i>«Запиши Олега +380991234567 на завтра о 15:00»</i>\n` +
            `• <i>«Скільки я заробив(ла) за цей місяць?»</i>`;

        await sendMessage(
          chatId,
          `🤖 <b>Eleven AI · Асистент салону</b>\n\n` +
            `Пишіть команди текстом або надсилайте <b>🎙 голосові повідомлення</b> прямо сюди — я сам розпізнаю запит, виконаю його в базі й відповім.\n\n` +
            `<b>Приклади:</b>\n${examples}\n\n` +
            `<i>Небезпечні дії (видалення послуг, скасування записів клієнтів) запитають підтвердження кнопкою.</i>`,
          [[{ text: '🧹 Очистити історію діалогу', callback_data: 'ai:reset' }]]
        );
        return NextResponse.json({ ok: true });
      }

      if (text === '/ai_clear' || text === '/reset_ai') {
        await clearTelegramHistory(`tg:${chatId}`);
        await sendMessage(chatId, '🧹 Історію діалогу з Eleven AI очищено.');
        return NextResponse.json({ ok: true });
      }

      if (actor.defaultBarberId) {
        if (text === '/menu' || text === '/panel' || text === '/start') {
          await sendReplyKeyboard(
            chatId,
            `💈 <b>Панель керування Eleven Barbershop</b>\n\n` +
              `Користуйтеся кнопками нижче або <b>напишіть чи надиктуйте 🎙 голосовим</b> команду для Eleven AI (наприклад: «11:45 закрий у вівторок» або «на 30 закрий день»).`,
            staffReplyKeyboard(actor)
          );
          const view = await buildDayView(actor, actor.defaultBarberId, today);
          await sendMessage(chatId, view.text, view.keyboard);
          return NextResponse.json({ ok: true });
        }

        if (text === '📅 Сьогодні' || text === '/today') {
          const view = await buildDayView(actor, actor.defaultBarberId, today);
          await sendMessage(chatId, view.text, view.keyboard);
          return NextResponse.json({ ok: true });
        }

        if (text === '📆 Завтра' || text === '/tomorrow') {
          const view = await buildDayView(actor, actor.defaultBarberId, shiftDateISO(today, 1));
          await sendMessage(chatId, view.text, view.keyboard);
          return NextResponse.json({ ok: true });
        }

        if (text === '🗓 Календар' || text === '/calendar') {
          const view = await buildMonthCalendarView(actor, actor.defaultBarberId, today.slice(0, 7));
          await sendMessage(chatId, view.text, view.keyboard);
          return NextResponse.json({ ok: true });
        }

        if (text === '📞 Запис по телефону') {
          const view = await buildPhoneTimeView(actor.defaultBarberId, today);
          await sendMessage(chatId, view.text, view.keyboard);
          return NextResponse.json({ ok: true });
        }

        if (text === '👥 Майстри' && actor.isAdmin) {
          const keyboard: InlineButton[][] = actor.barbers.map((b) => [
            { text: `✂️ ${b.name} (${b.title})`, callback_data: `cal:day:${b.id}:${today}` },
          ]);
          await sendMessage(chatId, `👥 <b>Оберіть майстра для перегляду календаря:</b>`, keyboard);
          return NextResponse.json({ ok: true });
        }
      }

      // ─── Голосове повідомлення (voice / audio) для Eleven AI ───
      const voicePayload = message.voice || message.audio;
      if (voicePayload?.file_id) {
        if (voicePayload.duration && Number(voicePayload.duration) > 120) {
          await sendMessage(chatId, '🎙 Голосове повідомлення занадто довге (до 2 хвилин). Скажіть трохи коротше.');
          return NextResponse.json({ ok: true });
        }
        await sendChatAction(chatId, 'typing').catch(() => {});
        const voiceActorKey = actor.ownBarberId
          ? `barber:${actor.ownBarberId}`
          : actor.email && !actor.email.endsWith('@telegram.local')
            ? `email:${actor.email.toLowerCase()}`
            : `tg:${chatId}`;
        const voiceDebug = {
          channel: 'Telegram (голос)',
          actorKey: voiceActorKey,
          actorName: actor.name,
          actorRole: roleLabel(actor.role),
          isDev,
        };
        try {
          await assertAiSubscriptionActive();

          const downloaded = await downloadTelegramFile(String(voicePayload.file_id));
          if (!downloaded) {
            void notifyDevAiError({
              reason: 'Не вдалося завантажити Telegram voice',
              details: `file_id=${String(voicePayload.file_id)}`,
              context: 'voice',
              debug: voiceDebug,
            });
            await sendMessage(chatId, `⚠️ <b>Eleven AI:</b> ${escapeHtml(AI_GENERIC_ERROR)}`);
            return NextResponse.json({ ok: true });
          }

          const transcript = await transcribeAudio({
            audioBuffer: downloaded.buffer,
            mimeType: voicePayload.mime_type || downloaded.mimeType,
            barberNames: actor.barbers.map((b) => b.name),
            debug: voiceDebug,
          });

          if (!transcript) {
            await sendMessage(chatId, '🎙 Не вдалося розпізнати мовлення. Спробуйте сказати трохи чіткіше або напишіть текстом.');
            return NextResponse.json({ ok: true });
          }

          await sendChatAction(chatId, 'typing').catch(() => {});
          const result = await runAiTurn({
            actor: toAiActor(chatId, actor, isDev),
            message: transcript,
          });
          const actionFooter =
            result.actions.filter((a) => a.mutated).length > 0
              ? `\n\n<i>Виконано: ${escapeHtml(
                  result.actions
                    .filter((a) => a.mutated)
                    .map((a) => a.label)
                    .join(' · ')
                )}</i>`
              : '';

          const keyboard: InlineButton[][] | undefined = result.pendingConfirmation
            ? [
                [
                  { text: '✅ Підтвердити', callback_data: `ai:confirm:${result.pendingConfirmation.token}` },
                  { text: '❌ Скасувати', callback_data: `ai:cancel:${result.pendingConfirmation.token}` },
                ],
              ]
            : undefined;

          await sendMessage(
            chatId,
            `🎙 <i>«${escapeHtml(transcript)}»</i>\n\n${formatAiReplyHtml(result.reply)}${actionFooter}`,
            keyboard
          );
        } catch (err: unknown) {
          if (err instanceof AiSubscriptionExpiredError) {
            await sendMessage(chatId, `⏳ <b>Eleven AI:</b> ${escapeHtml(err.message)}`);
            return NextResponse.json({ ok: true });
          }
          console.error('Telegram voice AI error:', err);
          if (!(err instanceof AiReportedError)) {
            void notifyDevAiError({
              reason: 'Помилка обробки голосового повідомлення в Telegram',
              details: err instanceof Error ? err.message : String(err),
              context: 'voice',
              debug: voiceDebug,
            });
          }
          await sendMessage(chatId, `⚠️ <b>Eleven AI:</b> ${escapeHtml(AI_GENERIC_ERROR)}`);
        }
        return NextResponse.json({ ok: true });
      }

      // ─── Автономний Eleven AI на будь-який вільний текст майстра або адміна ───
      if (text && !text.startsWith('/')) {
        await sendChatAction(chatId, 'typing').catch(() => {});
        try {
          const result = await runAiTurn({
            actor: toAiActor(chatId, actor, isDev),
            message: text,
          });
          const actionFooter =
            result.actions.filter((a) => a.mutated).length > 0
              ? `\n\n<i>Виконано: ${escapeHtml(
                  result.actions
                    .filter((a) => a.mutated)
                    .map((a) => a.label)
                    .join(' · ')
                )}</i>`
              : '';

          const keyboard: InlineButton[][] | undefined = result.pendingConfirmation
            ? [
                [
                  { text: '✅ Підтвердити', callback_data: `ai:confirm:${result.pendingConfirmation.token}` },
                  { text: '❌ Скасувати', callback_data: `ai:cancel:${result.pendingConfirmation.token}` },
                ],
              ]
            : undefined;

          await sendMessage(chatId, `${formatAiReplyHtml(result.reply)}${actionFooter}`, keyboard);
        } catch (err: unknown) {
          if (err instanceof AiSubscriptionExpiredError) {
            await sendMessage(chatId, `⏳ <b>Eleven AI:</b> ${escapeHtml(err.message)}`);
            return NextResponse.json({ ok: true });
          }
          console.error('Telegram AI error:', err);
          if (!(err instanceof AiReportedError)) {
            void notifyDevAiError({
              reason: 'Помилка обробки текстового запиту в Telegram',
              details: err instanceof Error ? err.message : String(err),
              context: 'chat',
              debug: {
                channel: 'Telegram',
                actorName: actor.name,
                actorRole: roleLabel(actor.role),
              },
            });
          }
          await sendMessage(chatId, `⚠️ <b>Eleven AI:</b> ${escapeHtml(AI_GENERIC_ERROR)}`);
        }
        return NextResponse.json({ ok: true });
      }
    }

    // ─── Клієнтська команда /my, /start, /help ───
    if (text === '/start' || text === '/help' || text === '/my') {
      const link = await db.query(`SELECT email FROM telegram_links WHERE telegramId = $1`, [chatId]);
      if (!link.rows.length) {
        await sendContactKeyboard(
          chatId,
          `<b>Eleven Barbershop</b>\n\nЦе бот запису та сповіщень.\n` +
            `• Якщо ви <b>клієнт</b> — відкрийте сайт ${SITE_URL} та натисніть «Підтвердити в Telegram».\n` +
            `• Якщо ви <b>майстер салону</b> — натисніть кнопку «Надіслати номер телефону» нижче, щоб активувати ваш календар і сповіщення.`
        );
        return NextResponse.json({ ok: true });
      }

      const { rows } = await db.query(
        `SELECT b.date, b.timeSlot, b.serviceName, b.id, br.name AS barber_name
         FROM bookings b LEFT JOIN barbers br ON br.id::text = b.barberId
         WHERE lower(b.customerEmail) = lower($1) AND b.status = 'active'
           AND b.date >= $2
         ORDER BY b.date ASC, b.timeSlot ASC LIMIT 5`,
        [link.rows[0].email, salonNow().date]
      );

      if (!rows.length) {
        await sendMessage(chatId, `У вас немає активних записів.\n\nЗаписатись: ${SITE_URL}`);
      } else {
        const list = rows
          .map(
            (b) =>
              `Талон #${b.id}\n${escapeHtml(b.date)} о ${escapeHtml(b.timeslot)}\n` +
              `${escapeHtml(b.servicename || 'Візит')}${b.barber_name ? `\nМайстер: ${escapeHtml(b.barber_name)}` : ''}`
          )
          .join('\n\n');
        await sendMessage(chatId, `<b>Ваші записи</b>\n\n${list}`);
      }
      return NextResponse.json({ ok: true });
    }

    // ─── Текстовий коментар до щойно поставленої оцінки ───
    if (text && !text.startsWith('/') && (await saveReviewComment(chatId, text))) {
      await sendMessage(chatId, 'Дякуємо, ваш відгук збережено. Майстер його побачить.');
      return NextResponse.json({ ok: true });
    }

    await sendMessage(
      chatId,
      actor
        ? `Натисніть /menu, щоб відкрити панель керування календарем, або просто напишіть команду ШІ-асистенту.`
        : `Я бот запису Eleven Barbershop.\n\n/my — ваші записи\n\nЗаписатись онлайн: ${SITE_URL}`
    );
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error('Webhook Error:', error);
    return NextResponse.json({ error: 'Internal error' }, { status: 500 });
  }
}

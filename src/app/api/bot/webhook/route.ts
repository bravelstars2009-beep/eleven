import { NextResponse } from 'next/server';
import db from '@/lib/db';
import { ensureSchema } from '@/lib/schema';
import {
  sendMessage,
  sendReplyKeyboard,
  sendContactKeyboard,
  sendMessageRemovingKeyboard,
  answerCallback,
  editMessageText,
  escapeHtml,
  notifyClient,
  type InlineButton,
  type ReplyKeyboardButton,
} from '@/lib/telegram';
import { saveRating, saveReviewComment, notifyNewBooking } from '@/lib/notifications';
import { upsertClient } from '@/lib/crm';
import { branchOfBarber } from '@/lib/branches';
import { salonNow } from '@/lib/clock';
import { getServerSecret, safeTokenEqual } from '@/lib/secrets';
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

const SITE_URL = process.env.NEXTAUTH_URL || 'https://eleven-studio.onrender.com';

const ADMIN_EMAILS = (process.env.ADMIN_EMAILS || 'vp4886408@gmail.com,eleven.barberwork@gmail.com')
  .split(',')
  .map((e) => e.trim().toLowerCase())
  .filter(Boolean);

interface BotActor {
  isAdmin: boolean;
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
    rows.push([{ text: '👥 Майстри' }]);
  }
  return rows;
}

/** Визначає, чи є Telegram-користувач майстром або адміністратором салону, та підхоплює прив'язку за @username. */
async function resolveBotActor(chatId: string, from?: { username?: string }): Promise<BotActor | null> {
  const uname = normalizeUsername(from?.username);

  // Зберігаємо актуальний username у telegram_links, якщо запис існує
  if (uname) {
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
    db.query(`SELECT id, name, title, telegram_id FROM barbers ORDER BY id ASC`),
    db.query(`SELECT email FROM telegram_links WHERE telegramId = $1`, [chatId]),
    db.query(
      `SELECT st.role, st.barber_id
       FROM staff st
       JOIN telegram_links tl ON lower(tl.email) = lower(st.email)
       WHERE tl.telegramId = $1 AND st.active = true`,
      [chatId]
    ),
  ]);

  const emails = linkedLinks.map((r) => String(r.email || '').toLowerCase());
  const isOwnerEmail = emails.some((e) => ADMIN_EMAILS.includes(e));
  const isStaffAdmin = staffRows.some((r) => ['owner', 'admin', 'manager'].includes(String(r.role)));
  const isAdmin = isOwnerEmail || isStaffAdmin;

  const directBarber = allBarbers.find((b) => String(b.telegram_id || '').trim() === chatId);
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

  const visibleBarbers = isAdmin
    ? allBarbers.map((b) => ({ id: String(b.id), name: b.name, title: b.title || '' }))
    : allBarbers
        .filter((b) => String(b.id) === ownBarberId)
        .map((b) => ({ id: String(b.id), name: b.name, title: b.title || '' }));

  const defaultBarberId =
    ownBarberId && visibleBarbers.some((b) => b.id === ownBarberId)
      ? ownBarberId
      : visibleBarbers[0]?.id || null;

  return { isAdmin, ownBarberId, defaultBarberId, barbers: visibleBarbers };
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
        `SELECT b.*, br.name AS barber_name FROM bookings b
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
        if (bk.status === 'active' && !String(bk.customeremail || '').endsWith('@phone.local')) {
          notifyClient(
            bk.customeremail,
            `<b>Ваш візит скасовано</b>\n\n${escapeHtml(bk.date)} о ${escapeHtml(bk.timeslot)}\n` +
              `${escapeHtml(bk.servicename || 'Послуга')}\n\nЯкщо це помилка — зателефонуйте нам або запишіться знову на сайті.`
          ).catch(() => {});
        }
        await answerCallback(query.id, `❌ Запис #${bookingId} скасовано, час вільний`);
      } else if (action === 'noshow') {
        await db.query(`UPDATE bookings SET status = 'no_show' WHERE id = $1`, [bookingId]);
        await answerCallback(query.id, `🚫 Запис #${bookingId}: клієнт не прийшов`);
      } else if (action === 'done') {
        await db.query(
          `UPDATE bookings SET status = 'completed', completed_at = COALESCE(completed_at, CURRENT_TIMESTAMP) WHERE id = $1`,
          [bookingId]
        );
        await answerCallback(query.id, `✅ Запис #${bookingId} позначено виконаним`);
      }

      const view = await buildDayView(actor, String(bk.barberid), bk.date);
      if (messageId) await editMessageText(chatId, messageId, view.text, view.keyboard);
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

    // ─── Крок 2 верифікації клієнта АБО автоприв'язка майстра за номером телефону ───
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
        'Номер отримано, але активної верифікації не знайдено. Почніть підтвердження на сайті або попросіть адміністратора надіслати посилання для майстра.'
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

    // ─── Перевіряємо, чи це майстер / адмін ───
    const actor = await resolveBotActor(chatId, from);

    // ─── Очікування введення імені/телефону для запису по телефону ───
    if (actor && text && !text.startsWith('/') && !['📅 Сьогодні', '📆 Завтра', '🗓 Календар', '📞 Запис по телефону', '👥 Майстри'].includes(text)) {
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
    if (actor && actor.defaultBarberId) {
      const today = salonNow().date;

      if (text === '/menu' || text === '/panel' || text === '/start') {
        await sendReplyKeyboard(
          chatId,
          `💈 <b>Панель керування Eleven Barbershop</b>\n\n` +
            `Користуйтеся кнопками нижче, щоб переглядати записи, закривати години на конкретну дату або вносити записи по телефону без переходу на сайт.`,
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
         WHERE b.customerEmail = $1 AND b.status = 'active'
           AND b.date >= to_char(CURRENT_DATE, 'YYYY-MM-DD')
         ORDER BY b.date ASC, b.timeSlot ASC LIMIT 5`,
        [link.rows[0].email]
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
        ? `Натисніть /menu, щоб відкрити панель керування календарем і записами.`
        : `Я бот запису Eleven Barbershop.\n\n/my — ваші записи\n\nЗаписатись онлайн: ${SITE_URL}`
    );
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error('Webhook Error:', error);
    return NextResponse.json({ error: 'Internal error' }, { status: 500 });
  }
}

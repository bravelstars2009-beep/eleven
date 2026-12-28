import pool from './db';
import { minutesUntil, salonNow } from './clock';
import {
  chatIdForEmail,
  sendMessage,
  sendLocation,
  sendOnce,
  escapeHtml,
  notifyStaff,
  type InlineButton,
} from './telegram';
import { formatUAH, parsePrice, toNumber } from './money';
import { formatHumanDateUK } from './slots';

/**
 * Автоматизація комунікації: підтвердження, нагадування за 2 години
 * з геолокацією та автозбір оцінок після візиту.
 */

export const REMINDER_LEAD_MINUTES = Number(process.env.REMINDER_LEAD_MINUTES || 120);
export const REVIEW_DELAY_MINUTES = Number(process.env.REVIEW_DELAY_MINUTES || 60);

async function settings(): Promise<Record<string, string>> {
  const { rows } = await pool.query(`SELECT key, value FROM site_settings`);
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}

function bookingSummary(b: any, barberName?: string | null) {
  const price = parsePrice(b.serviceprice ?? b.servicePrice);
  const lines = [
    `<b>${escapeHtml(b.servicename ?? b.serviceName ?? 'Візит')}</b>`,
    `Дата: ${escapeHtml(b.date)} о ${escapeHtml(b.timeslot ?? b.timeSlot)}`,
  ];
  if (barberName) lines.push(`Майстер: ${escapeHtml(barberName)}`);
  if (price) lines.push(`Вартість: ${escapeHtml(formatUAH(price))}`);
  lines.push(`Талон: #${b.id}`);
  return lines.join('\n');
}

/** Підтвердження одразу після створення запису. */
export async function sendBookingConfirmation(bookingId: number) {
  const { rows } = await pool.query(
    `SELECT b.*, br.name AS barber_name FROM bookings b
     LEFT JOIN barbers br ON br.id::text = b.barberId WHERE b.id = $1`,
    [bookingId]
  );
  const booking = rows[0];
  if (!booking) return false;

  const chatId = await chatIdForEmail(booking.customeremail);
  if (!chatId) return false;

  const cfg = await settings();
  const address = cfg.address || '';

  return sendOnce(bookingId, 'confirmation', async () => {
    await sendMessage(
      chatId,
      `<b>Запис підтверджено</b>\n\n${bookingSummary(booking, booking.barber_name)}` +
        (address ? `\n\nАдреса: ${escapeHtml(address)}` : '') +
        `\n\nЗа дві години до візиту надішлемо нагадування. Скасувати запис можна в особистому кабінеті на сайті.`
    );
  });
}

/**
 * Миттєве сповіщення майстру та адміністраторам у Telegram про новий запис
 * з інлайн-кнопками для керування прямо в чаті (відкрити день, виконати, скасувати).
 */
export async function notifyNewBooking(bookingId: number, options?: { excludeChatId?: string | null }) {
  const { rows } = await pool.query(
    `SELECT b.*, COALESCE(t.phone, b.guest_phone) AS customer_phone, br.name AS barber_name
     FROM bookings b
     LEFT JOIN telegram_links t ON t.email = b.customerEmail
     LEFT JOIN barbers br ON br.id::text = b.barberId
     WHERE b.id = $1`,
    [bookingId]
  );
  const b = rows[0];
  if (!b) return 0;

  const sourceLabel =
    b.source === 'phone'
      ? '📞 Запис по телефону'
      : b.source === 'widget'
      ? '🌐 Запис із віджета'
      : '💈 Новий онлайн-запис';

  const price = parsePrice(b.serviceprice);
  const lines = [
    `<b>${sourceLabel} #${b.id}</b>`,
    ``,
    `✂️ <b>Майстер:</b> ${escapeHtml(b.barber_name || `#${b.barberid}`)}`,
    `📅 <b>Дата:</b> ${escapeHtml(formatHumanDateUK(b.date))}`,
    `🕒 <b>Час:</b> ${escapeHtml(b.timeslot)}${b.endtime ? ` – ${escapeHtml(b.endtime)}` : ''} (${b.duration || 60} хв)`,
    `🪒 <b>Послуга:</b> ${escapeHtml(b.servicename || 'Стрижка')}${price ? ` · ${escapeHtml(formatUAH(price))}` : ''}`,
    `👤 <b>Клієнт:</b> ${escapeHtml(b.customername || 'Клієнт')}`,
  ];
  if (b.customer_phone) {
    const cleanPhone = String(b.customer_phone).startsWith('+') ? b.customer_phone : `+${b.customer_phone}`;
    lines.push(`📱 <b>Телефон:</b> ${escapeHtml(cleanPhone)}`);
  }
  if (b.admin_note) {
    lines.push(`📝 <b>Примітка:</b> ${escapeHtml(b.admin_note)}`);
  }

  const keyboard: InlineButton[][] = [
    [{ text: '📅 Розклад на цей день', callback_data: `cal:day:${b.barberid}:${b.date}` }],
    [
      { text: '📋 Деталі запису', callback_data: `cal:bkinfo:${b.id}:${b.barberid}:${b.date}` },
      { text: '❌ Скасувати', callback_data: `cal:bk:cancel:${b.id}` },
    ],
  ];

  return notifyStaff(lines.join('\n'), String(b.barberid), keyboard, options);
}

/** Сповіщення майстру та адмінам, коли запис скасовано (клієнтом, адміном чи через ШІ). */
export async function notifyBookingCancelled(
  bookingId: number,
  options?: { excludeChatId?: string | null; cancelledBy?: string }
) {
  const { rows } = await pool.query(
    `SELECT b.*, COALESCE(t.phone, b.guest_phone) AS customer_phone, br.name AS barber_name
     FROM bookings b
     LEFT JOIN telegram_links t ON lower(t.email) = lower(b.customerEmail)
     LEFT JOIN barbers br ON br.id::text = b.barberId
     WHERE b.id = $1`,
    [bookingId]
  );
  const b = rows[0];
  if (!b) return 0;

  const who = options?.cancelledBy || 'Клієнт';
  const lines = [
    `⚠️ <b>${escapeHtml(who)} скасував(ла) запис #${b.id}</b>`,
    ``,
    `✂️ <b>Майстер:</b> ${escapeHtml(b.barber_name || `#${b.barberid}`)}`,
    `📅 <b>Дата:</b> ${escapeHtml(formatHumanDateUK(b.date))} о ${escapeHtml(b.timeslot)}`,
    `🪒 <b>Послуга:</b> ${escapeHtml(b.servicename || 'Стрижка')}`,
    `👤 <b>Клієнт:</b> ${escapeHtml(b.customername || 'Клієнт')}${b.customer_phone ? ` (${escapeHtml(b.customer_phone)})` : ''}`,
    ``,
    `<i>Цей час знову відкритий для запису.</i>`,
  ];

  const keyboard: InlineButton[][] = [
    [{ text: '📅 Відкрити цей день', callback_data: `cal:day:${b.barberid}:${b.date}` }],
  ];

  return notifyStaff(lines.join('\n'), String(b.barberid), keyboard, options);
}

/** Нагадування за REMINDER_LEAD_MINUTES хвилин + точка на карті. */
export async function sendDueReminders(): Promise<number> {
  const { date } = salonNow();
  const { rows } = await pool.query(
    `SELECT b.*, br.name AS barber_name FROM bookings b
     LEFT JOIN barbers br ON br.id::text = b.barberId
     WHERE b.status = 'active' AND b.date >= $1 AND b.date <= to_char(CURRENT_DATE + INTERVAL '2 days', 'YYYY-MM-DD')`,
    [date]
  );

  const cfg = await settings();
  const lat = toNumber(cfg.map_lat);
  const lng = toNumber(cfg.map_lng);
  const address = cfg.address || '';
  const mapUrl = cfg.map_url || (lat && lng ? `https://maps.google.com/?q=${lat},${lng}` : '');

  let sent = 0;
  for (const booking of rows) {
    const left = minutesUntil(booking.date, booking.timeslot);
    // Вікно ширше за інтервал крона — дублі відсікає notification_log
    if (left > REMINDER_LEAD_MINUTES + 30 || left < 15) continue;

    const chatId = await chatIdForEmail(booking.customeremail);
    if (!chatId) continue;

    const keyboard: InlineButton[][] = mapUrl ? [[{ text: 'Прокласти маршрут', url: mapUrl }]] : [];

    const delivered = await sendOnce(booking.id, 'reminder', async () => {
      await sendMessage(
        chatId,
        `<b>Нагадування про візит</b>\n\nЧекаємо вас через ${Math.round(left / 60) || 1} год.\n\n` +
          `${bookingSummary(booking, booking.barber_name)}` +
          (address ? `\n\nАдреса: ${escapeHtml(address)}` : ''),
        keyboard.length ? keyboard : undefined
      );
      if (lat && lng) await sendLocation(chatId, lat, lng);
    });

    if (delivered) sent += 1;
  }
  return sent;
}

/** Запит оцінки через REVIEW_DELAY_MINUTES хвилин після завершення візиту. */
export async function sendReviewRequests(): Promise<number> {
  const { rows } = await pool.query(
    `SELECT b.id, b.customerEmail, b.serviceName, b.barberId, br.name AS barber_name
     FROM bookings b
     LEFT JOIN barbers br ON br.id::text = b.barberId
     LEFT JOIN reviews r ON r.booking_id = b.id
     WHERE b.status = 'completed'
       AND r.id IS NULL
       AND b.completed_at IS NOT NULL
       AND b.completed_at <= CURRENT_TIMESTAMP - make_interval(mins => $1::int)
       AND b.completed_at >= CURRENT_TIMESTAMP - INTERVAL '3 days'`,
    [REVIEW_DELAY_MINUTES]
  );

  let sent = 0;
  for (const booking of rows) {
    const chatId = await chatIdForEmail(booking.customeremail);
    if (!chatId) continue;

    const keyboard: InlineButton[][] = [
      [1, 2, 3, 4, 5].map((n) => ({ text: String(n), callback_data: `rate:${booking.id}:${n}` })),
    ];

    const delivered = await sendOnce(booking.id, 'review_request', async () => {
      await sendMessage(
        chatId,
        `<b>Як все пройшло?</b>\n\n` +
          `${escapeHtml(booking.servicename || 'Візит')}` +
          (booking.barber_name ? `\nМайстер: ${escapeHtml(booking.barber_name)}` : '') +
          `\n\nОцініть візит від 1 до 5 — це займе секунду і допоможе нам стати кращими.`,
        keyboard
      );
    });

    if (delivered) sent += 1;
  }
  return sent;
}

/**
 * Постійні утримання та надбавки за поточний місяць.
 * Це нарахування, а не рух грошей, тому нараховувати автоматично безпечно.
 * Повторний запуск нічого не задвоїть — позначка [авто #id] у примітці.
 */
export async function applyRecurringPayroll(): Promise<number> {
  const { date } = salonNow();
  const monthStart = `${date.slice(0, 7)}-01`;

  const { rows: rules } = await pool.query(
    `SELECT id, barber_id, kind, amount, note FROM payroll_recurring WHERE active = true`
  );

  let applied = 0;
  for (const rule of rules) {
    const marker = `[авто #${rule.id}]`;
    const { rows: exists } = await pool.query(
      `SELECT 1 FROM payroll_entries
       WHERE barber_id = $1 AND date >= $2 AND note LIKE $3 LIMIT 1`,
      [String(rule.barber_id), monthStart, `%${marker}%`]
    );
    if (exists.length) continue;

    await pool.query(
      `INSERT INTO payroll_entries (barber_id, date, kind, amount, note, author)
       VALUES ($1, $2, $3, $4, $5, 'auto')`,
      [
        String(rule.barber_id),
        monthStart,
        rule.kind,
        toNumber(rule.amount),
        `${rule.note || 'Постійне нарахування'} ${marker}`,
      ]
    );
    applied += 1;
  }
  return applied;
}

/**
 * Нагадування власнику розрахувати майстрів. Саме нагадування, а не виплата:
 * гроші з каси має випускати людина, яка бачила, що їх фізично віддали.
 */
export async function sendPayrollReminder(): Promise<boolean> {
  const cfg = await settings();
  const day = Number(cfg.payroll_reminder_day || 0);
  if (!day) return false;

  const { date } = salonNow();
  const dayOfMonth = Number(date.slice(8, 10));
  if (dayOfMonth !== day) return false;

  const month = date.slice(0, 7);
  const { computePayroll, monthBounds } = await import('./payroll');
  const bounds = monthBounds();
  const payroll = await computePayroll({ from: bounds.from, to: bounds.to });

  const owing = payroll.barbers.filter((b: any) => b.toPay > 0);
  if (!owing.length) return false;

  const lines = owing
    .map((b: any) => `• ${escapeHtml(b.barberName)} — ${escapeHtml(formatUAH(b.toPay))}`)
    .join('\n');
  const total = owing.reduce((s: number, b: any) => s + b.toPay, 0);

  return sendOnce(null, `payroll_reminder:${month}`, async () => {
    await notifyStaff(
      `<b>Пора розрахувати майстрів</b>\n\nЗа ${escapeHtml(month)} до видачі:\n\n${lines}\n\n` +
        `Разом: <b>${escapeHtml(formatUAH(total))}</b>\n\n` +
        `Відкрийте «Зарплата» в панелі та натисніть «Виплатити всім» — суми вже пораховані.`
    );
  });
}

/** Обробка натискання кнопки з оцінкою. */
export async function saveRating(bookingId: number, rating: number, telegramId: string) {
  const { rows } = await pool.query(
    `SELECT customerEmail, barberId FROM bookings WHERE id = $1`,
    [bookingId]
  );
  const booking = rows[0];
  if (!booking) return null;

  await pool.query(
    `INSERT INTO reviews (booking_id, client_email, barber_id, rating)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (booking_id) DO UPDATE SET rating = EXCLUDED.rating, created_at = CURRENT_TIMESTAMP`,
    [bookingId, booking.customeremail, booking.barberid, rating]
  );

  await pool.query(
    `INSERT INTO bot_state (telegram_id, state, payload, updated_at)
     VALUES ($1, 'awaiting_review_comment', $2, CURRENT_TIMESTAMP)
     ON CONFLICT (telegram_id) DO UPDATE SET state = EXCLUDED.state, payload = EXCLUDED.payload, updated_at = CURRENT_TIMESTAMP`,
    [telegramId, String(bookingId)]
  );

  // Низька оцінка — одразу сигнал адміністрації
  if (rating <= 3) {
    await notifyStaff(
      `<b>Низька оцінка візиту</b>\n\nТалон #${bookingId}\nОцінка: ${rating} з 5\n` +
        `Клієнт: ${escapeHtml(booking.customeremail)}\n\nВарто зателефонувати і з'ясувати причину.`,
      booking.barberid
    );
  }

  return { rating, bookingId };
}

export async function saveReviewComment(telegramId: string, comment: string): Promise<boolean> {
  const { rows } = await pool.query(
    `SELECT payload FROM bot_state WHERE telegram_id = $1 AND state = 'awaiting_review_comment'
       AND updated_at > CURRENT_TIMESTAMP - INTERVAL '1 day'`,
    [telegramId]
  );
  const bookingId = rows[0]?.payload;
  if (!bookingId) return false;

  await pool.query(`UPDATE reviews SET comment = $1 WHERE booking_id = $2`, [comment, bookingId]);
  await pool.query(`DELETE FROM bot_state WHERE telegram_id = $1`, [telegramId]);
  return true;
}

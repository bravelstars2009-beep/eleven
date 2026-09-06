import pool from './db';

/**
 * Тонкий клієнт Telegram Bot API + доставка повідомлень клієнтам/адмінам.
 * Текст усюди без емодзі, оформлення — через HTML (<b>, <i>).
 */

const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || '8793085516:AAHiSTydfIeGFpfUe5TrHVC8lQL6UpD1L6w';
const API = `https://api.telegram.org/bot${BOT_TOKEN}`;

export interface InlineButton {
  text: string;
  callback_data?: string;
  url?: string;
}

export function escapeHtml(text: string): string {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

async function call(method: string, payload: Record<string, unknown>) {
  try {
    const res = await fetch(`${API}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!data.ok) console.error(`Telegram ${method} failed:`, data.description);
    return data;
  } catch (err) {
    console.error(`Telegram ${method} error:`, err);
    return { ok: false };
  }
}

export function sendMessage(chatId: string, text: string, keyboard?: InlineButton[][]) {
  return call('sendMessage', {
    chat_id: chatId,
    text,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
    ...(keyboard ? { reply_markup: { inline_keyboard: keyboard } } : {}),
  });
}

export function sendContactKeyboard(chatId: string, text: string) {
  return call('sendMessage', {
    chat_id: chatId,
    text,
    parse_mode: 'HTML',
    reply_markup: {
      keyboard: [[{ text: 'Надіслати номер телефону', request_contact: true }]],
      resize_keyboard: true,
      one_time_keyboard: true,
    },
  });
}

export function sendMessageRemovingKeyboard(chatId: string, text: string) {
  return call('sendMessage', {
    chat_id: chatId,
    text,
    parse_mode: 'HTML',
    reply_markup: { remove_keyboard: true },
  });
}

export function sendLocation(chatId: string, latitude: number, longitude: number) {
  return call('sendLocation', { chat_id: chatId, latitude, longitude });
}

export function answerCallback(callbackQueryId: string, text?: string) {
  return call('answerCallbackQuery', { callback_query_id: callbackQueryId, text: text || '' });
}

export function editMessageText(chatId: string, messageId: number, text: string, keyboard?: InlineButton[][]) {
  return call('editMessageText', {
    chat_id: chatId,
    message_id: messageId,
    text,
    parse_mode: 'HTML',
    ...(keyboard ? { reply_markup: { inline_keyboard: keyboard } } : {}),
  });
}

/** Telegram-чат клієнта за його поштою (прив'язка робиться під час верифікації). */
export async function chatIdForEmail(email: string): Promise<string | null> {
  if (!email) return null;
  const { rows } = await pool.query(`SELECT telegramId FROM telegram_links WHERE email = $1`, [email]);
  return rows[0]?.telegramid || null;
}

export async function notifyClient(email: string, text: string, keyboard?: InlineButton[][]) {
  const chatId = await chatIdForEmail(email);
  if (!chatId) return false;
  await sendMessage(chatId, text, keyboard);
  return true;
}

/** Розсилка адміністраторам та майстрам, у яких заповнено telegram_id. */
export async function notifyStaff(text: string, barberId?: string | null) {
  const targets = new Set<string>();

  // Читаємо env напряму, щоб не тягнути next-auth у фонові розсилки
  const adminEmails = (process.env.ADMIN_EMAILS || 'vp4886408@gmail.com,eleven.barberwork@gmail.com')
    .split(',')
    .map((e) => e.trim())
    .filter(Boolean);

  const { rows: admins } = await pool.query(
    `SELECT telegramId FROM telegram_links WHERE email = ANY($1::text[])`,
    [adminEmails]
  );
  admins.forEach((r) => r.telegramid && targets.add(String(r.telegramid)));

  if (barberId) {
    const { rows } = await pool.query(
      `SELECT telegram_id FROM barbers WHERE id::text = $1 AND telegram_id IS NOT NULL AND telegram_id <> ''`,
      [String(barberId)]
    );
    rows.forEach((r) => targets.add(String(r.telegram_id)));
  }

  await Promise.all([...targets].map((chatId) => sendMessage(chatId, text)));
  return targets.size;
}

/** Одноразова відправка: другий виклик з тим самим (bookingId, kind) нічого не робить. */
export async function sendOnce(bookingId: number | null, kind: string, send: () => Promise<unknown>) {
  // Без явної цілі: спрацьовує і на (booking_id, kind), і на індекс для
  // глобальних розсилок, де booking_id порожній
  const { rowCount } = await pool.query(
    `INSERT INTO notification_log (booking_id, kind) VALUES ($1, $2)
     ON CONFLICT DO NOTHING`,
    [bookingId, kind]
  );
  if (!rowCount) return false;
  try {
    await send();
    return true;
  } catch (err) {
    await pool.query(`DELETE FROM notification_log WHERE booking_id = $1 AND kind = $2`, [bookingId, kind]);
    throw err;
  }
}

export const BOT_USERNAME = process.env.TELEGRAM_BOT_USERNAME || 'ElevenSupportsBot';

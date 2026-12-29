import pool from './db';
import { normalizePhoneDigits, normalizeUsername } from './slots';
import { getServerSecret } from './secrets';

/**
 * Клієнт Telegram Bot API + доставка сповіщень клієнтам, майстрам і адмінам.
 */

export interface InlineButton {
  text: string;
  callback_data?: string;
  url?: string;
}

export interface ReplyKeyboardButton {
  text: string;
  request_contact?: boolean;
}

export function escapeHtml(text: string): string {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

async function call(method: string, payload: Record<string, unknown>) {
  try {
    const token = await getServerSecret('telegram_bot_token', 'TELEGRAM_BOT_TOKEN');
    if (!token) {
      console.error(`Telegram ${method} skipped: TELEGRAM_BOT_TOKEN is not configured`);
      return { ok: false };
    }
    const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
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

export function sendReplyKeyboard(
  chatId: string,
  text: string,
  keyboard: ReplyKeyboardButton[][],
  options?: { oneTime?: boolean }
) {
  return call('sendMessage', {
    chat_id: chatId,
    text,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
    reply_markup: {
      keyboard,
      resize_keyboard: true,
      one_time_keyboard: !!options?.oneTime,
    },
  });
}

export function sendContactKeyboard(chatId: string, text: string) {
  return sendReplyKeyboard(chatId, text, [[{ text: '📱 Надіслати номер телефону', request_contact: true }]], {
    oneTime: true,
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

export function answerCallback(callbackQueryId: string, text?: string, showAlert = false) {
  return call('answerCallbackQuery', {
    callback_query_id: callbackQueryId,
    text: text || '',
    show_alert: showAlert,
  });
}

export function editMessageText(chatId: string, messageId: number, text: string, keyboard?: InlineButton[][]) {
  return call('editMessageText', {
    chat_id: chatId,
    message_id: messageId,
    text,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
    ...(keyboard ? { reply_markup: { inline_keyboard: keyboard } } : {}),
  });
}

export function sendChatAction(chatId: string, action: 'typing' = 'typing') {
  return call('sendChatAction', { chat_id: chatId, action });
}

/** Завантажує файл із Telegram (наприклад голосове повідомлення voice/audio) у Buffer. */
export async function downloadTelegramFile(
  fileId: string,
  maxBytes = 6 * 1024 * 1024
): Promise<{ buffer: Buffer; mimeType: string } | null> {
  try {
    const token = await getServerSecret('telegram_bot_token', 'TELEGRAM_BOT_TOKEN');
    if (!token || !fileId) return null;

    const infoRes = await fetch(`https://api.telegram.org/bot${token}/getFile`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ file_id: fileId }),
    });
    const info = (await infoRes.json().catch(() => null)) as {
      ok?: boolean;
      result?: { file_path?: string; file_size?: number };
    } | null;
    if (!info?.ok || !info.result?.file_path) return null;
    if (info.result.file_size && info.result.file_size > maxBytes) return null;

    const fileRes = await fetch(`https://api.telegram.org/file/bot${token}/${info.result.file_path}`);
    if (!fileRes.ok) return null;
    const arr = await fileRes.arrayBuffer();
    if (arr.byteLength === 0 || arr.byteLength > maxBytes) return null;

    const p = info.result.file_path.toLowerCase();
    const mimeType = p.endsWith('.ogg') || p.endsWith('.oga')
      ? 'audio/ogg'
      : p.endsWith('.mp3')
        ? 'audio/mpeg'
        : p.endsWith('.m4a') || p.endsWith('.mp4')
          ? 'audio/mp4'
          : p.endsWith('.wav')
            ? 'audio/wav'
            : 'audio/ogg';

    return { buffer: Buffer.from(arr), mimeType };
  } catch (err) {
    console.error('Telegram downloadTelegramFile error:', err);
    return null;
  }
}

/** Telegram-чат клієнта за його поштою (прив'язка робиться під час верифікації). */
export async function chatIdForEmail(email: string): Promise<string | null> {
  if (!email) return null;
  const { rows } = await pool.query(`SELECT telegramId FROM telegram_links WHERE lower(email) = lower($1)`, [email]);
  return rows[0]?.telegramid || null;
}

export async function notifyClient(email: string, text: string, keyboard?: InlineButton[][]) {
  const chatId = await chatIdForEmail(email);
  if (!chatId) return false;
  await sendMessage(chatId, text, keyboard);
  return true;
}

/**
 * Шукає вже відомий chat_id у telegram_links за номером телефону або @username.
 * Якщо майстер раніше відкривав бота — прив'язка відбувається миттєво.
 */
export async function resolveTelegramChatId(params: {
  telegramId?: string | null;
  phone?: string | null;
  username?: string | null;
  barberId?: string | number | null;
}): Promise<string | null> {
  const rawId = String(params.telegramId || '').trim();
  if (/^\d{5,}$/.test(rawId)) return rawId;

  const digits = normalizePhoneDigits(params.phone);
  if (digits.length >= 9) {
    const tail = digits.slice(-9);
    const { rows } = await pool.query(
      `SELECT telegramId FROM telegram_links
       WHERE regexp_replace(COALESCE(phone, ''), '\\D', '', 'g') LIKE $1
       ORDER BY linkedAt DESC LIMIT 1`,
      [`%${tail}`]
    );
    if (rows[0]?.telegramid) return String(rows[0].telegramid);
  }

  const uname = normalizeUsername(params.username);
  if (uname) {
    const { rows } = await pool.query(
      `SELECT telegramId FROM telegram_links WHERE lower(COALESCE(username, '')) = $1 LIMIT 1`,
      [uname]
    );
    if (rows[0]?.telegramid) return String(rows[0].telegramid);
  }

  if (params.barberId) {
    const { rows } = await pool.query(
      `SELECT tl.telegramId
       FROM staff st
       JOIN telegram_links tl ON lower(tl.email) = lower(st.email)
       WHERE st.barber_id = $1 AND st.active = true
       LIMIT 1`,
      [String(params.barberId)]
    );
    if (rows[0]?.telegramid) return String(rows[0].telegramid);
  }

  return null;
}

/**
 * Розсилка адміністраторам та конкретному майстру (за telegram_id або прив'язаним номером).
 * Підтримує інлайн-кнопки прямо в сповіщенні й виключає дублі, якщо майстер одночасно є адміном.
 */
export async function notifyStaff(
  text: string,
  barberId?: string | null,
  keyboard?: InlineButton[][],
  options?: { excludeChatId?: string | null }
) {
  const targets = new Set<string>();

  const adminEmails = (process.env.ADMIN_EMAILS || 'vp4886408@gmail.com,eleven.barberwork@gmail.com')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);

  const { rows: admins } = await pool.query(
    `SELECT telegramId FROM telegram_links WHERE lower(email) = ANY($1::text[])`,
    [adminEmails]
  );
  admins.forEach((r) => r.telegramid && targets.add(String(r.telegramid)));

  if (barberId) {
    const { rows } = await pool.query(
      `SELECT id, telegram_id, telegram_phone, telegram_username FROM barbers WHERE id::text = $1`,
      [String(barberId)]
    );
    const barber = rows[0];
    if (barber) {
      let chatId = barber.telegram_id ? String(barber.telegram_id).trim() : null;
      if (!chatId || !/^\d{5,}$/.test(chatId)) {
        chatId = await resolveTelegramChatId({
          phone: barber.telegram_phone,
          username: barber.telegram_username,
          barberId: barber.id,
        });
        if (chatId) {
          await pool
            .query(`UPDATE barbers SET telegram_id = $1 WHERE id = $2`, [chatId, barber.id])
            .catch(() => {});
        }
      }
      if (chatId) targets.add(chatId);
    }
  }

  if (options?.excludeChatId) {
    targets.delete(String(options.excludeChatId));
  }

  await Promise.all([...targets].map((chatId) => sendMessage(chatId, text, keyboard)));
  return targets.size;
}

/** Одноразова відправка: другий виклик з тим самим (bookingId, kind) нічого не робить. */
export async function sendOnce(bookingId: number | null, kind: string, send: () => Promise<unknown>) {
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

const DEV_USERNAME = 'mitsusane';
const devAlertThrottle = new Map<string, number>();

/**
 * Знаходить chat_id ВИКЛЮЧНО розробника @MitsuSane (нікому іншому не повертає).
 */
async function resolveDeveloperChatId(): Promise<string | null> {
  const envId = String(process.env.DEV_TELEGRAM_ID || '').trim();
  if (/^\d{5,}$/.test(envId)) return envId;

  const { rows: settingRows } = await pool
    .query<{ value: string }>(`SELECT value FROM site_settings WHERE key = 'dev_telegram_id' LIMIT 1`)
    .catch(() => ({ rows: [] as { value: string }[] }));
  const fromSetting = String(settingRows[0]?.value || '').trim();
  if (/^\d{5,}$/.test(fromSetting)) return fromSetting;

  const { rows: linkRows } = await pool
    .query<{ telegramid: string }>(
      `SELECT telegramId FROM telegram_links
       WHERE lower(replace(COALESCE(username, ''), '@', '')) = $1
       ORDER BY linkedAt DESC LIMIT 1`,
      [DEV_USERNAME]
    )
    .catch(() => ({ rows: [] as { telegramid: string }[] }));
  if (linkRows[0]?.telegramid && /^\d{5,}$/.test(String(linkRows[0].telegramid))) {
    return String(linkRows[0].telegramid);
  }

  const { rows: barberRows } = await pool
    .query<{ telegram_id: string }>(
      `SELECT telegram_id FROM barbers
       WHERE lower(replace(COALESCE(telegram_username, ''), '@', '')) = $1
         AND telegram_id IS NOT NULL AND telegram_id <> ''
       LIMIT 1`,
      [DEV_USERNAME]
    )
    .catch(() => ({ rows: [] as { telegram_id: string }[] }));
  if (barberRows[0]?.telegram_id && /^\d{5,}$/.test(String(barberRows[0].telegram_id))) {
    return String(barberRows[0].telegram_id);
  }

  return null;
}

/**
 * Перевіряє, чи належить Telegram-чат ВИКЛЮЧНО розробнику @MitsuSane.
 * Якщо username === 'mitsusane', автоматично оновлює dev_telegram_id у БД.
 */
export async function isDeveloperTelegram(chatId: string, username?: string | null): Promise<boolean> {
  const cleanChatId = String(chatId || '').trim();
  if (!/^\d{5,}$/.test(cleanChatId)) return false;

  const uname = normalizeUsername(username);
  if (uname === DEV_USERNAME) {
    await pool
      .query(
        `INSERT INTO site_settings (key, value) VALUES ('dev_telegram_id', $1)
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
        [cleanChatId]
      )
      .catch(() => {});
    return true;
  }

  const envId = String(process.env.DEV_TELEGRAM_ID || '').trim();
  if (/^\d{5,}$/.test(envId) && envId === cleanChatId) return true;

  const { rows: settingRows } = await pool
    .query<{ value: string }>(`SELECT value FROM site_settings WHERE key = 'dev_telegram_id' LIMIT 1`)
    .catch(() => ({ rows: [] as { value: string }[] }));
  const fromSetting = String(settingRows[0]?.value || '').trim();
  if (/^\d{5,}$/.test(fromSetting) && fromSetting === cleanChatId) return true;

  return false;
}

/**
 * Визначає, чи є користувач розробником @MitsuSane (і в Telegram, і у веб-кабінеті),
 * щоб його тести не рахувалися у витратах та статистиці салону.
 */
export async function isDeveloperActor(params: {
  telegramChatId?: string | null;
  username?: string | null;
  email?: string | null;
}): Promise<boolean> {
  if (normalizeUsername(params.username) === DEV_USERNAME) return true;

  const devChatId = await resolveDeveloperChatId();
  const cleanChatId = String(params.telegramChatId || '').trim();
  if (devChatId && cleanChatId && cleanChatId === devChatId) return true;

  const cleanEmail = String(params.email || '').trim().toLowerCase();
  if (cleanEmail) {
    const envDevEmail = String(process.env.DEV_EMAIL || '').trim().toLowerCase();
    if (envDevEmail && cleanEmail === envDevEmail) return true;

    const { rows } = await pool
      .query(
        `SELECT 1 FROM telegram_links
         WHERE lower(email) = $1
           AND (
             lower(replace(COALESCE(username, ''), '@', '')) = $2
             OR ($3 <> '' AND telegramId = $3)
           )
         LIMIT 1`,
        [cleanEmail, DEV_USERNAME, devChatId || '']
      )
      .catch(() => ({ rows: [] }));
    if (rows.length > 0) return true;
  }

  return false;
}

/**
 * Надсилає приватний технічний звіт ВИКЛЮЧНО у Telegram @MitsuSane (із захистом від спаму).
 * Нікому іншому (іншим адмінам чи майстрам) повідомлення не надсилається.
 */
export async function notifyDeveloperOnly(
  text: string,
  dedupeKey?: string,
  keyboard?: InlineButton[][]
): Promise<boolean> {
  try {
    if (dedupeKey) {
      const now = Date.now();
      const prev = devAlertThrottle.get(dedupeKey) || 0;
      if (now - prev < 45_000) return false;
      devAlertThrottle.set(dedupeKey, now);
      if (devAlertThrottle.size > 100) {
        const oldest = devAlertThrottle.keys().next().value;
        if (oldest) devAlertThrottle.delete(oldest);
      }
    }

    const devChatId = await resolveDeveloperChatId();
    if (!devChatId) return false;

    const res = await sendMessage(devChatId, text, keyboard);
    return Boolean(res?.ok);
  } catch (err) {
    console.error('notifyDeveloperOnly error:', err);
    return false;
  }
}

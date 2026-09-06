import { NextResponse } from 'next/server';
import db from '@/lib/db';
import { ensureSchema } from '@/lib/schema';
import {
  sendMessage,
  sendContactKeyboard,
  sendMessageRemovingKeyboard,
  answerCallback,
  escapeHtml,
} from '@/lib/telegram';
import { saveRating, saveReviewComment } from '@/lib/notifications';
import { upsertClient } from '@/lib/crm';

export const dynamic = 'force-dynamic';

const SITE_URL = process.env.NEXTAUTH_URL || 'https://eleven-studio.onrender.com';

async function handleCallback(query: any) {
  const chatId = String(query.message?.chat?.id || '');
  const data = String(query.data || '');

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

  await answerCallback(query.id);
}

export async function POST(request: Request) {
  try {
    await ensureSchema();
    const body = await request.json();

    if (body.callback_query) {
      await handleCallback(body.callback_query);
      return NextResponse.json({ ok: true });
    }

    const message = body.message;
    if (!message || !message.chat) return NextResponse.json({ ok: true });

    const chatId = message.chat.id.toString();

    // ─── Крок 2 верифікації: номер телефону ───
    if (message.contact) {
      const phone = message.contact.phone_number;
      const pendingRes = await db.query(`SELECT email, code FROM verification_codes WHERE telegramId = $1`, [chatId]);

      if (pendingRes.rows.length === 0) {
        await sendMessage(chatId, 'Я не очікую від вас номер телефону. Почніть верифікацію заново на сайті.');
        return NextResponse.json({ ok: true });
      }

      const { email, code } = pendingRes.rows[0];

      const emailLinkCheck = await db.query(`SELECT telegramId FROM telegram_links WHERE email = $1`, [email]);
      if (emailLinkCheck.rows.length > 0) {
        await sendMessage(chatId, `Ця пошта (${escapeHtml(email)}) вже прив'язана до іншого акаунта.`);
        return NextResponse.json({ ok: true });
      }

      await db.query(`INSERT INTO telegram_links (email, telegramId, phone) VALUES ($1, $2, $3)`, [
        email,
        chatId,
        phone,
      ]);
      await db.query(`DELETE FROM verification_codes WHERE code = $1`, [code]);
      await upsertClient(email, message.contact.first_name || null, phone);

      await sendMessageRemovingKeyboard(
        chatId,
        `<b>Готово</b>\n\nПошта ${escapeHtml(email)} та номер ${escapeHtml(phone)} прив'язані. ` +
          `Форма запису на сайті відкрита.\n\nСюди надходитимуть підтвердження, нагадування за дві години до візиту та запити на оцінку.`
      );
      return NextResponse.json({ ok: true });
    }

    const text = message.text ? message.text.trim() : '';

    // ─── Крок 1 верифікації: /start <код> ───
    if (text.startsWith('/start ')) {
      const code = text.split(' ')[1];

      const existingLink = await db.query(`SELECT email FROM telegram_links WHERE telegramId = $1`, [chatId]);
      if (existingLink.rows.length > 0) {
        await sendMessage(
          chatId,
          `Ваш Telegram уже прив'язаний до пошти: ${escapeHtml(existingLink.rows[0].email)}.`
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
        await sendMessage(chatId, `Ця пошта (${escapeHtml(email)}) вже прив'язана до іншого Telegram.`);
        return NextResponse.json({ ok: true });
      }

      await db.query(`UPDATE verification_codes SET telegramId = $1 WHERE code = $2`, [chatId, code]);
      await sendContactKeyboard(
        chatId,
        `Пошту ${escapeHtml(email)} знайдено.\n\nЩоб завершити захист від спаму, поділіться номером телефону кнопкою нижче.`
      );
      return NextResponse.json({ ok: true });
    }

    // ─── Найближчий візит ───
    if (text === '/start' || text === '/help' || text === '/my') {
      const link = await db.query(`SELECT email FROM telegram_links WHERE telegramId = $1`, [chatId]);
      if (!link.rows.length) {
        await sendMessage(
          chatId,
          `<b>Eleven Barbershop</b>\n\nЦе бот запису та нагадувань. Щоб почати, відкрийте сайт і натисніть «Підтвердити в Telegram».\n\n${SITE_URL}`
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
      `Я бот запису Eleven Barbershop.\n\n/my — ваші записи\n\nЗаписатись онлайн: ${SITE_URL}`
    );
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error('Webhook Error:', error);
    return NextResponse.json({ error: 'Internal error' }, { status: 500 });
  }
}

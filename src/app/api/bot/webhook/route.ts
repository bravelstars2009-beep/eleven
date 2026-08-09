import { NextResponse } from 'next/server';
import db from '@/lib/db';

export const dynamic = 'force-dynamic';

const BOT_TOKEN = '8793085516:AAHiSTydfIeGFpfUe5TrHVC8lQL6UpD1L6w';

async function sendMessage(chatId: string, text: string) {
  await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text }),
  });
}

async function sendMessageWithKeyboard(chatId: string, text: string) {
  await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: chatId,
      text,
      reply_markup: {
        keyboard: [[{ text: "📱 Отправить номер телефона", request_contact: true }]],
        resize_keyboard: true,
        one_time_keyboard: true
      }
    }),
  });
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const message = body.message;

    if (!message || !message.chat) {
      return NextResponse.json({ ok: true });
    }

    const chatId = message.chat.id.toString();

    // Обработка контакта (шаг 2)
    if (message.contact) {
      const phone = message.contact.phone_number;
      
      // Ищем ожидающую верификацию для этого чата
      const pendingRes = await db.query(`SELECT email, code FROM verification_codes WHERE telegramId = $1`, [chatId]);
      
      if (pendingRes.rows.length === 0) {
        await sendMessage(chatId, 'Я не ожидаю от вас номер телефона. Пожалуйста, начните верификацию заново на сайте.');
        return NextResponse.json({ ok: true });
      }

      const { email, code } = pendingRes.rows[0];

      // Проверяем, не привязана ли почта уже кем-то другим (защита от гонок)
      const emailLinkCheck = await db.query(`SELECT telegramId FROM telegram_links WHERE email = $1`, [email]);
      if (emailLinkCheck.rows.length > 0) {
        await sendMessage(chatId, `Эта почта (${email}) уже привязана к другому аккаунту.`);
        return NextResponse.json({ ok: true });
      }

      // Сохраняем привязку с номером телефона
      await db.query(`INSERT INTO telegram_links (email, telegramId, phone) VALUES ($1, $2, $3)`, [email, chatId, phone]);
      // Удаляем код
      await db.query(`DELETE FROM verification_codes WHERE code = $1`, [code]);

      await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId,
          text: `✅ Отлично! Ваша почта ${email} и номер ${phone} успешно привязаны. Форма записи на сайте открыта!`,
          reply_markup: { remove_keyboard: true }
        }),
      });
      return NextResponse.json({ ok: true });
    }

    // Обработка команды /start (шаг 1)
    const text = message.text ? message.text.trim() : '';

    if (text.startsWith('/start ')) {
      const code = text.split(' ')[1];

      // Проверяем, не привязан ли этот Telegram аккаунт уже к чему-то
      const existingLink = await db.query(`SELECT email FROM telegram_links WHERE telegramId = $1`, [chatId]);
      if (existingLink.rows.length > 0) {
        await sendMessage(chatId, `Ваш Telegram аккаунт уже привязан к почте: ${existingLink.rows[0].email}. Отвязать нельзя.`);
        return NextResponse.json({ ok: true });
      }

      // Ищем код в базе
      const codeRes = await db.query(`SELECT email FROM verification_codes WHERE code = $1`, [code]);
      if (codeRes.rows.length === 0) {
        await sendMessage(chatId, 'Неверный или устаревший код подтверждения. Пожалуйста, обновите страницу на сайте.');
        return NextResponse.json({ ok: true });
      }

      const email = codeRes.rows[0].email;

      // Проверяем, не привязана ли почта (быстрая проверка)
      const emailLinkCheck = await db.query(`SELECT telegramId FROM telegram_links WHERE email = $1`, [email]);
      if (emailLinkCheck.rows.length > 0) {
        await sendMessage(chatId, `Эта почта (${email}) уже привязана к другому Telegram аккаунту.`);
        return NextResponse.json({ ok: true });
      }

      // Запоминаем telegramId для этого кода, чтобы ждать контакт
      await db.query(`UPDATE verification_codes SET telegramId = $1 WHERE code = $2`, [chatId, code]);

      await sendMessageWithKeyboard(chatId, `Почта ${email} найдена!\n\nДля завершения защиты от спама, пожалуйста, нажмите кнопку ниже, чтобы поделиться вашим номером телефона.`);
    } else {
      await sendMessage(chatId, 'Я бот для верификации. Перейдите на сайт барбершопа, чтобы получить ссылку для входа: https://eleven-studio.onrender.com/');
    }

    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error('Webhook Error:', error);
    return NextResponse.json({ error: 'Internal error' }, { status: 500 });
  }
}

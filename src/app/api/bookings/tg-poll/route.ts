import { NextResponse } from 'next/server';
import pool from '@/lib/db';
import { ensureSchema } from '@/lib/schema';
import { setClientSessionCookie } from '@/lib/client-session';

export const dynamic = 'force-dynamic';

/**
 * Перевіряє статус підтвердження чернетки в Telegram-боті.
 * Щойно бот підтвердив запис — встановлює підписану HttpOnly куку на 90 днів
 * (наступний запис з цього телефону буде вже в 1 клік без переходу в Telegram).
 */
export async function GET(request: Request) {
  try {
    await ensureSchema();
    await pool.query(`DELETE FROM pending_bookings WHERE expires_at < NOW()`).catch(() => {});

    const token = new URL(request.url).searchParams.get('token')?.trim();
    if (!token || !/^[a-f0-9]{16,64}$/i.test(token)) {
      return NextResponse.json({ status: 'expired' }, { status: 400 });
    }

    const { rows } = await pool.query(
      `SELECT status, booking_id, error_message, telegram_id, customer_email, customer_name, customer_phone
       FROM pending_bookings WHERE token = $1`,
      [token]
    );
    const row = rows[0];
    if (!row) {
      return NextResponse.json({ status: 'expired' });
    }

    if (row.status === 'confirmed' && row.telegram_id && row.customer_email) {
      const res = NextResponse.json({
        status: 'confirmed',
        bookingId: row.booking_id,
        client: {
          name: row.customer_name || 'Клієнт',
          phone: row.customer_phone || null,
        },
      });
      await setClientSessionCookie(res, {
        email: row.customer_email,
        name: row.customer_name || 'Клієнт',
        phone: row.customer_phone || null,
        telegramId: String(row.telegram_id),
      });
      // Одноразову чернетку прибираємо одразу після видачі куки
      await pool.query(`DELETE FROM pending_bookings WHERE token = $1`, [token]).catch(() => {});
      return res;
    }

    if (row.status === 'failed') {
      const errMsg = row.error_message || 'Не вдалося створити запис';
      const res = NextResponse.json({
        status: 'failed',
        error: errMsg,
        signedIn: !!(row.telegram_id && row.customer_email),
      });
      // Якщо клієнт підтвердив Telegram, але вже має активний запис — авторизуємо пристрій,
      // щоб він одразу побачив свій запис на сайті й міг його скасувати або перенести.
      if (row.telegram_id && row.customer_email) {
        await setClientSessionCookie(res, {
          email: row.customer_email,
          name: row.customer_name || 'Клієнт',
          phone: row.customer_phone || null,
          telegramId: String(row.telegram_id),
        });
      }
      await pool.query(`DELETE FROM pending_bookings WHERE token = $1`, [token]).catch(() => {});
      return res;
    }

    return NextResponse.json({ status: row.status }); // 'pending' | 'awaiting_phone'
  } catch (err) {
    console.error('tg-poll error:', err);
    return NextResponse.json({ status: 'error' }, { status: 500 });
  }
}

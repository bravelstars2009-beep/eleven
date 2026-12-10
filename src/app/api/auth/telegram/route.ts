import crypto from 'crypto';
import { NextResponse } from 'next/server';
import pool from '@/lib/db';
import { ensureSchema } from '@/lib/schema';
import { BOT_USERNAME } from '@/lib/telegram';
import { setClientSessionCookie } from '@/lib/client-session';

export const dynamic = 'force-dynamic';

/** Створює одноразовий 10-хвилинний токен для швидкого входу через Telegram (без Google). */
export async function POST(request: Request) {
  try {
    await ensureSchema();
    await pool.query(`DELETE FROM telegram_auth_tokens WHERE expires_at < NOW()`).catch(() => {});

    const ipAddress =
      request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
      request.headers.get('x-real-ip') ||
      'unknown';

    if (ipAddress !== 'unknown') {
      const { rows } = await pool.query(
        `SELECT count(*)::int AS n FROM telegram_auth_tokens WHERE ip_address = $1 AND expires_at > NOW()`,
        [ipAddress]
      );
      if ((rows[0]?.n || 0) >= 8) {
        return NextResponse.json({ error: 'Забагато спроб входу. Зачекайте кілька хвилин.' }, { status: 429 });
      }
    }

    const token = crypto.randomBytes(16).toString('hex');
    await pool.query(
      `INSERT INTO telegram_auth_tokens (token, ip_address, status, expires_at)
       VALUES ($1, $2, 'pending', NOW() + INTERVAL '10 minutes')`,
      [token, ipAddress]
    );

    return NextResponse.json({
      token,
      botUrl: `https://t.me/${BOT_USERNAME}?start=login_${token}`,
    });
  } catch (err) {
    console.error('Telegram auth start error:', err);
    return NextResponse.json({ error: 'Не вдалося почати вхід' }, { status: 500 });
  }
}

/** Перевіряє статус входу і видає HttpOnly сесійну куку на 90 днів. */
export async function GET(request: Request) {
  try {
    await ensureSchema();
    await pool.query(`DELETE FROM telegram_auth_tokens WHERE expires_at < NOW()`).catch(() => {});

    const token = new URL(request.url).searchParams.get('token')?.trim();
    if (!token || !/^[a-f0-9]{16,64}$/i.test(token)) {
      return NextResponse.json({ status: 'expired' }, { status: 400 });
    }

    const { rows } = await pool.query(
      `SELECT status, telegram_id, customer_email, customer_name, customer_phone
       FROM telegram_auth_tokens WHERE token = $1`,
      [token]
    );
    const row = rows[0];
    if (!row) return NextResponse.json({ status: 'expired' });

    if (row.status === 'confirmed' && row.telegram_id && row.customer_email) {
      const res = NextResponse.json({ status: 'confirmed' });
      await setClientSessionCookie(res, {
        email: row.customer_email,
        name: row.customer_name || 'Клієнт',
        phone: row.customer_phone || null,
        telegramId: String(row.telegram_id),
      });
      await pool.query(`DELETE FROM telegram_auth_tokens WHERE token = $1`, [token]).catch(() => {});
      return res;
    }

    return NextResponse.json({ status: row.status });
  } catch (err) {
    console.error('Telegram auth poll error:', err);
    return NextResponse.json({ status: 'error' }, { status: 500 });
  }
}

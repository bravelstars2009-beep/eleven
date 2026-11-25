import { NextResponse } from 'next/server';
import pool from '@/lib/db';
import { format, addDays } from 'date-fns';
import { ensureVapidConfigured } from '@/lib/push';
import { ensureSchema } from '@/lib/schema';
import { getServerSecret, safeTokenEqual } from '@/lib/secrets';
import webpush from 'web-push';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  try {
    await ensureSchema();
    const expected = await getServerSecret('cron_secret', 'CRON_SECRET');
    const provided = req.headers.get('x-cron-key') || new URL(req.url).searchParams.get('key');
    if (!expected || !safeTokenEqual(provided, expected)) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    if (!(await ensureVapidConfigured())) {
      return NextResponse.json({ error: 'Push not configured' }, { status: 503 });
    }

    const tomorrow = format(addDays(new Date(), 1), 'yyyy-MM-dd');

    const bookingsRes = await pool.query(
      `SELECT customerName, customerEmail, timeSlot FROM bookings WHERE date = $1 AND status = 'active'`,
      [tomorrow]
    );

    if (bookingsRes.rows.length === 0) {
      return NextResponse.json({ success: true, message: 'No bookings tomorrow' });
    }

    const payload = JSON.stringify({
      title: 'Нагадування про візит',
      body: 'Чекаємо на вас завтра в Eleven Barbershop!',
      url: '/profile',
    });

    let sentCount = 0;

    for (const b of bookingsRes.rows) {
      const email = b.customeremail;
      const userRes = await pool
        .query(`SELECT push_enabled FROM users WHERE email = $1`, [email])
        .catch(() => ({ rows: [] as any[] }));
      if (userRes.rows.length > 0 && userRes.rows[0].push_enabled === false) {
        continue;
      }

      const subsRes = await pool.query(
        `SELECT endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = $1`,
        [email]
      );

      for (const sub of subsRes.rows) {
        try {
          await webpush.sendNotification(
            { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
            payload
          );
          sentCount++;
        } catch (e: any) {
          if (e.statusCode === 410 || e.statusCode === 404) {
            await pool.query(`DELETE FROM push_subscriptions WHERE endpoint = $1`, [sub.endpoint]);
          }
        }
      }
    }

    return NextResponse.json({ success: true, sent: sentCount });
  } catch (err) {
    console.error('Cron error:', err);
    return NextResponse.json({ error: 'Internal Error' }, { status: 500 });
  }
}

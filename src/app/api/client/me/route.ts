import { NextResponse } from 'next/server';
import pool from '@/lib/db';
import { ensureSchema } from '@/lib/schema';
import { clearClientSessionCookie, getCurrentClient } from '@/lib/client-session';

export const dynamic = 'force-dynamic';

/** Повертає профіль і активні записи поточного клієнта (Telegram-кука або Google-сесія). */
export async function GET() {
  try {
    await ensureSchema();
    const client = await getCurrentClient();
    if (!client) {
      return NextResponse.json({ signedIn: false, client: null, bookings: [] });
    }

    const { rows } = await pool.query(
      `SELECT id, barberId, date, timeSlot, serviceName, servicePrice, duration
       FROM bookings
       WHERE lower(customerEmail) = lower($1) AND status = 'active'
       ORDER BY date ASC, timeSlot ASC`,
      [client.email]
    );

    const bookings = rows.map((r) => ({
      id: r.id,
      barberId: r.barberid,
      date: r.date,
      timeSlot: r.timeslot,
      serviceName: r.servicename || 'Стрижка',
      servicePrice: r.serviceprice || '',
      duration: r.duration || 60,
    }));

    return NextResponse.json({
      signedIn: true,
      client: {
        name: client.name,
        email: client.email,
        displayContact: client.phone
          ? client.phone.startsWith('+')
            ? client.phone
            : `+${client.phone}`
          : client.email.endsWith('@phone.local')
          ? ''
          : client.email,
        phone: client.phone,
        verified: client.verified,
        authType: client.authType,
      },
      bookings,
    });
  } catch (err) {
    console.error('Client me GET error:', err);
    return NextResponse.json({ signedIn: false, client: null, bookings: [] });
  }
}

/** Вихід для Telegram-сесії клієнта (очищає HttpOnly куку). */
export async function DELETE() {
  const res = NextResponse.json({ ok: true });
  clearClientSessionCookie(res);
  return res;
}

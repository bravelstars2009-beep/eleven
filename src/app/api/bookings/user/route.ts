import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth/next';
import db from '@/lib/db';
import { ensureSchema } from '@/lib/schema';
import { REVENUE_SQL } from '@/lib/crm';
import { round2, toNumber } from '@/lib/money';

export const dynamic = 'force-dynamic';

/** Історія візитів для особистого кабінету: повертає лише записи поточного авторизованого клієнта. */
export async function GET() {
  const session = await getServerSession();
  const email = session?.user?.email;
  if (!email) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    await ensureSchema();

    const { rows } = await db.query(
      `SELECT b.id, b.date, b.timeSlot, b.endTime, b.serviceName, b.servicePrice,
              b.duration, b.status, b.barberId,
              ${REVENUE_SQL} AS revenue,
              br.name AS barber_name, br.title AS barber_title,
              r.rating
       FROM bookings b
       LEFT JOIN barbers br ON br.id::text = b.barberId
       LEFT JOIN reviews r ON r.booking_id = b.id
       WHERE lower(b.customerEmail) = lower($1)
       ORDER BY b.date DESC, b.timeSlot DESC
       LIMIT 60`,
      [email]
    );

    const bookings = rows.map((r) => ({
      id: r.id,
      date: r.date,
      timeSlot: r.timeslot,
      endTime: r.endtime,
      serviceName: r.servicename || 'Візит',
      servicePrice: r.serviceprice || '',
      duration: r.duration || 60,
      status: r.status,
      barberId: r.barberid,
      barberName: r.barber_name || null,
      barberTitle: r.barber_title || null,
      rating: r.rating,
    }));

    const completed = rows.filter((r) => r.status === 'completed');
    const spent = round2(completed.reduce((sum, r) => sum + toNumber(r.revenue), 0));

    return NextResponse.json({
      bookings,
      stats: {
        visits: completed.length,
        spent,
        upcoming: bookings.filter((b) => b.status === 'active').length,
      },
    });
  } catch (err) {
    console.error('User bookings error:', err);
    return NextResponse.json({ error: 'Internal error' }, { status: 500 });
  }
}

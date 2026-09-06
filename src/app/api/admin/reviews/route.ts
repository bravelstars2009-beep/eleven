import { NextResponse } from 'next/server';
import pool from '@/lib/db';
import { ensureSchema } from '@/lib/schema';
import { requirePerm } from '@/lib/auth';

export const dynamic = 'force-dynamic';

export async function GET() {
  if (!(await requirePerm('reviews.view.all'))) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    await ensureSchema();

    const { rows } = await pool.query(
      `SELECT r.*, b.date, b.serviceName, b.customerName, br.name AS barber_name
       FROM reviews r
       LEFT JOIN bookings b ON b.id = r.booking_id
       LEFT JOIN barbers br ON br.id::text = r.barber_id
       ORDER BY r.created_at DESC LIMIT 100`
    );

    const { rows: agg } = await pool.query(
      `SELECT COALESCE(AVG(rating), 0) AS avg, COUNT(*) AS n,
              COUNT(*) FILTER (WHERE rating <= 3) AS low
       FROM reviews WHERE rating IS NOT NULL`
    );

    const { rows: byBarber } = await pool.query(
      `SELECT br.name AS barber_name, ROUND(AVG(r.rating)::numeric, 2) AS avg, COUNT(*) AS n
       FROM reviews r JOIN barbers br ON br.id::text = r.barber_id
       WHERE r.rating IS NOT NULL
       GROUP BY br.name ORDER BY avg DESC`
    );

    return NextResponse.json({
      reviews: rows.map((r) => ({
        id: r.id,
        bookingId: r.booking_id,
        rating: r.rating,
        comment: r.comment,
        createdAt: r.created_at,
        date: r.date,
        serviceName: r.servicename,
        customerName: r.customername,
        barberName: r.barber_name,
      })),
      summary: {
        average: Number(Number(agg[0]?.avg || 0).toFixed(2)),
        total: Number(agg[0]?.n) || 0,
        low: Number(agg[0]?.low) || 0,
      },
      byBarber: byBarber.map((b) => ({ barberName: b.barber_name, average: Number(b.avg), total: Number(b.n) })),
    });
  } catch (err) {
    console.error('Reviews GET error:', err);
    return NextResponse.json({ error: 'Не вдалося завантажити відгуки' }, { status: 500 });
  }
}

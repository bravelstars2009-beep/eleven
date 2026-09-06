import { NextRequest, NextResponse } from 'next/server';
import pool from '@/lib/db';
import { ensureSchema } from '@/lib/schema';
import { currentStaff } from '@/lib/auth';
import { can, roleLabel } from '@/lib/roles';
import { computePayroll, monthBounds } from '@/lib/payroll';
import { round2, toNumber } from '@/lib/money';

export const dynamic = 'force-dynamic';

/**
 * Кабінет співробітника: свій графік, свої гроші, свої відгуки.
 * Майстер бачить ТІЛЬКИ свої дані — фільтр по barberId зашитий на сервері,
 * клієнт не може його підмінити.
 */
export async function GET(req: NextRequest) {
  const staff = await currentStaff();
  if (!staff) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    await ensureSchema();
    const { searchParams } = new URL(req.url);
    const bounds = monthBounds();
    const from = searchParams.get('from') || bounds.from;
    const to = searchParams.get('to') || bounds.to;

    const profile = {
      email: staff.email,
      name: staff.name,
      role: staff.role,
      roleLabel: roleLabel(staff.role),
      barberId: staff.barberId,
      canSeeAll: can(staff.role, 'bookings.view.all'),
    };

    if (!staff.barberId) {
      // Власник/адмін без привʼязки до майстра — кабінет порожній, їм потрібна адмінка
      return NextResponse.json({ profile, linked: false });
    }

    const barberId = staff.barberId;

    const [{ rows: barberRows }, payroll] = await Promise.all([
      pool.query(`SELECT name, title, image_base64, grade, commission_rate, fixed_salary FROM barbers WHERE id::text = $1`, [barberId]),
      computePayroll({ from, to, barberId }),
    ]);

    const me = payroll.barbers.find((b) => b.barberId === barberId) || null;

    const { rows: upcoming } = await pool.query(
      `SELECT b.id, b.date, b.timeSlot, b.endTime, b.serviceName, b.servicePrice, b.duration,
              b.customerName, t.phone AS customer_phone,
              c.tags, c.notes
       FROM bookings b
       LEFT JOIN telegram_links t ON t.email = b.customerEmail
       LEFT JOIN clients c ON c.email = b.customerEmail
       WHERE b.barberId = $1 AND b.status = 'active'
         AND b.date >= to_char(CURRENT_DATE, 'YYYY-MM-DD')
       ORDER BY b.date ASC, b.timeSlot ASC
       LIMIT 50`,
      [barberId]
    );

    const { rows: reviewRows } = await pool.query(
      `SELECT r.rating, r.comment, r.created_at, b.serviceName, b.date
       FROM reviews r LEFT JOIN bookings b ON b.id = r.booking_id
       WHERE r.barber_id = $1 AND r.rating IS NOT NULL
       ORDER BY r.created_at DESC LIMIT 30`,
      [barberId]
    );

    const { rows: ratingRows } = await pool.query(
      `SELECT COALESCE(AVG(rating), 0) AS avg, COUNT(*) AS n
       FROM reviews WHERE barber_id = $1 AND rating IS NOT NULL`,
      [barberId]
    );

    return NextResponse.json({
      profile,
      linked: true,
      from,
      to,
      barber: barberRows[0]
        ? {
            name: barberRows[0].name,
            title: barberRows[0].title,
            image: barberRows[0].image_base64,
            grade: barberRows[0].grade,
            rate: toNumber(barberRows[0].commission_rate, 35),
            fixedSalary: toNumber(barberRows[0].fixed_salary),
          }
        : null,
      payroll: me,
      // Розшифровка тільки по своїх візитах
      visits: payroll.entries,
      manualEntries: payroll.manualEntries,
      pendingClosure: payroll.pendingClosure,
      upcoming: upcoming.map((u) => ({
        id: u.id,
        date: u.date,
        timeSlot: u.timeslot,
        endTime: u.endtime,
        serviceName: u.servicename || 'Візит',
        servicePrice: u.serviceprice || '',
        duration: u.duration || 60,
        customerName: u.customername,
        customerPhone: u.customer_phone || null,
        tags: String(u.tags || '').split(',').map((t: string) => t.trim()).filter(Boolean),
        notes: u.notes || '',
      })),
      reviews: reviewRows.map((r) => ({
        rating: r.rating,
        comment: r.comment,
        createdAt: r.created_at,
        serviceName: r.servicename,
        date: r.date,
      })),
      rating: {
        average: round2(toNumber(ratingRows[0]?.avg)),
        total: Number(ratingRows[0]?.n) || 0,
      },
    });
  } catch (err) {
    console.error('Staff me error:', err);
    return NextResponse.json({ error: 'Не вдалося завантажити кабінет' }, { status: 500 });
  }
}

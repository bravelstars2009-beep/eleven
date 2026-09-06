import { NextResponse } from 'next/server';
import pool from '@/lib/db';
import { ensureSchema } from '@/lib/schema';
import { currentStaff } from '@/lib/auth';
import { can } from '@/lib/roles';
import { REVENUE_SQL } from '@/lib/crm';
import { round2, toNumber } from '@/lib/money';
import { salonNow } from '@/lib/clock';
import { lowStockItems } from '@/lib/inventory';
import { resolveBranch } from '@/lib/branches';

export const dynamic = 'force-dynamic';

/**
 * Огляд дня: усе, що потрібно знати з порогу — розклад, гроші, що не закрито,
 * що закінчується на складі. Кожен блок віддається лише тим, кому він дозволений.
 */
export async function GET(req: Request) {
  const staff = await currentStaff();
  if (!staff) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    await ensureSchema();
    const { date: today, time } = salonNow();

    // Ціле число з resolveBranch — підставляти в текст запиту безпечно
    const branchId = resolveBranch(new URL(req.url).searchParams.get('branchId'), staff.branchId);
    const bf = branchId ? ` AND b.branch_id = ${branchId}` : '';
    const nf = branchId ? ` AND branch_id = ${branchId}` : '';

    const seeBookings = can(staff.role, 'bookings.view.all');
    const seeMoney = can(staff.role, 'payroll.view.all') || can(staff.role, 'finance.view');
    const seeStock = can(staff.role, 'inventory.view');
    const seeClients = can(staff.role, 'clients.view');

    const result: any = { today, time, role: staff.role };

    if (seeBookings) {
      const { rows: schedule } = await pool.query(
        `SELECT b.id, b.timeSlot, b.endTime, b.customerName, b.serviceName, b.servicePrice,
                b.status, b.duration, br.name AS barber_name,
                t.phone AS customer_phone, c.tags
         FROM bookings b
         LEFT JOIN barbers br ON br.id::text = b.barberId
         LEFT JOIN telegram_links t ON t.email = b.customerEmail
         LEFT JOIN clients c ON c.email = b.customerEmail
         WHERE b.date = $1${bf}
         ORDER BY b.timeSlot ASC`,
        [today]
      );

      const { rows: counters } = await pool.query(
        `SELECT
           COUNT(*) FILTER (WHERE date = $1 AND status = 'active') AS today_active,
           COUNT(*) FILTER (WHERE date = $1 AND status = 'completed') AS today_done,
           COUNT(*) FILTER (WHERE status = 'active' AND date > $1) AS upcoming,
           COUNT(*) FILTER (WHERE status = 'active' AND date < $1) AS pending
         FROM bookings WHERE true${nf}`,
        [today]
      );

      result.schedule = schedule.map((s) => ({
        id: s.id,
        timeSlot: s.timeslot,
        endTime: s.endtime,
        customerName: s.customername,
        customerPhone: s.customer_phone,
        serviceName: s.servicename || 'Візит',
        servicePrice: s.serviceprice || '',
        duration: s.duration || 60,
        status: s.status,
        barberName: s.barber_name,
        tags: String(s.tags || '').split(',').map((t: string) => t.trim()).filter(Boolean),
      }));

      result.bookings = {
        todayActive: Number(counters[0].today_active) || 0,
        todayDone: Number(counters[0].today_done) || 0,
        upcoming: Number(counters[0].upcoming) || 0,
        pending: Number(counters[0].pending) || 0,
      };
    }

    if (seeMoney) {
      const { rows: money } = await pool.query(
        `SELECT
           COALESCE(SUM(${REVENUE_SQL}) FILTER (WHERE b.status = 'completed' AND b.date = $1), 0) AS today_revenue,
           COALESCE(SUM(${REVENUE_SQL}) FILTER (WHERE b.status = 'completed' AND b.date >= $2), 0) AS month_revenue,
           COALESCE(SUM(b.payout_amount) FILTER (WHERE b.status = 'completed' AND b.date >= $2), 0) AS month_payout
         FROM bookings b WHERE true${bf}`,
        [today, today.slice(0, 8) + '01']
      );

      result.money = {
        todayRevenue: round2(toNumber(money[0].today_revenue)),
        monthRevenue: round2(toNumber(money[0].month_revenue)),
        monthPayout: round2(toNumber(money[0].month_payout)),
      };

      if (can(staff.role, 'finance.view')) {
        const { rows: accounts } = await pool.query(
          `SELECT a.name, a.balance,
                  (SELECT s.id FROM cash_shifts s WHERE s.account_id = a.id AND s.closed_at IS NULL LIMIT 1) AS open_shift
           FROM cash_accounts a WHERE a.archived = false${
             branchId ? ` AND a.branch_id = ${branchId}` : ''
           } ORDER BY a.is_default DESC, a.id ASC`
        );
        result.accounts = accounts.map((a) => ({
          name: a.name,
          balance: round2(toNumber(a.balance)),
          shiftOpen: !!a.open_shift,
        }));
      }
    }

    if (seeStock) {
      const low = await lowStockItems();
      result.lowStock = low.slice(0, 5);
      result.lowStockCount = low.length;
    }

    if (seeClients) {
      const { rows: clients } = await pool.query(
        `SELECT
           (SELECT COUNT(*) FROM clients) AS total,
           (SELECT COUNT(*) FROM clients WHERE created_at >= date_trunc('month', CURRENT_DATE)) AS new_month,
           (SELECT COALESCE(AVG(rating), 0) FROM reviews WHERE rating IS NOT NULL) AS rating,
           (SELECT COUNT(*) FROM reviews WHERE rating IS NOT NULL) AS reviews`
      );
      result.clients = {
        total: Number(clients[0].total) || 0,
        newThisMonth: Number(clients[0].new_month) || 0,
        rating: Number(Number(clients[0].rating).toFixed(2)),
        reviews: Number(clients[0].reviews) || 0,
      };
    }

    return NextResponse.json(result);
  } catch (err) {
    console.error('Dashboard error:', err);
    return NextResponse.json({ error: 'Не вдалося завантажити огляд' }, { status: 500 });
  }
}

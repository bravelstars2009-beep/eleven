import { NextRequest, NextResponse } from 'next/server';
import pool from '@/lib/db';
import { ensureSchema } from '@/lib/schema';
import { requireAdmin } from '@/lib/auth';
import { REVENUE_SQL } from '@/lib/crm';
import { calcPayout, gradeLabel, round2, toNumber } from '@/lib/money';

export const dynamic = 'force-dynamic';

function monthBounds() {
  const now = new Date();
  const first = new Date(now.getFullYear(), now.getMonth(), 1);
  const last = new Date(now.getFullYear(), now.getMonth() + 1, 0);
  const fmt = (d: Date) => d.toISOString().slice(0, 10);
  return { from: fmt(first), to: fmt(last) };
}

export async function GET(req: NextRequest) {
  if (!(await requireAdmin())) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    await ensureSchema();
    const { searchParams } = new URL(req.url);
    const bounds = monthBounds();
    const from = searchParams.get('from') || bounds.from;
    const to = searchParams.get('to') || bounds.to;
    const barberFilter = searchParams.get('barberId');

    const params: any[] = [from, to];
    let barberClause = '';
    if (barberFilter && barberFilter !== 'all') {
      params.push(barberFilter);
      barberClause = ` AND b.barberId = $3`;
    }

    const { rows } = await pool.query(
      `SELECT b.id, b.date, b.timeSlot, b.customerName, b.customerEmail, b.serviceName,
              b.barberId, b.status, b.completed_at,
              ${REVENUE_SQL} AS revenue,
              COALESCE(b.material_cost, 0) AS material_cost,
              b.payout_amount, b.payout_rate,
              br.name AS barber_name, br.grade, br.commission_rate, br.deduct_materials
       FROM bookings b
       LEFT JOIN barbers br ON br.id::text = b.barberId
       WHERE b.status = 'completed' AND b.date >= $1 AND b.date <= $2${barberClause}
       ORDER BY b.date DESC, b.timeSlot DESC`,
      params
    );

    const byBarber = new Map<string, any>();
    const entries = rows.map((r) => {
      const rate = r.payout_rate !== null && r.payout_rate !== undefined
        ? toNumber(r.payout_rate)
        : toNumber(r.commission_rate, 35);
      const deduct = r.deduct_materials !== false;
      const computed = calcPayout({
        revenue: toNumber(r.revenue),
        materialCost: toNumber(r.material_cost),
        rate,
        deductMaterials: deduct,
      });
      // Знімок, зроблений у момент закриття візиту, має пріоритет над перерахунком.
      const payout = r.payout_amount !== null && r.payout_amount !== undefined
        ? round2(toNumber(r.payout_amount))
        : computed.payout;

      const key = String(r.barberid || 'unknown');
      const bucket = byBarber.get(key) || {
        barberId: key,
        barberName: r.barber_name || `ID ${key}`,
        grade: r.grade || 'junior',
        gradeLabel: gradeLabel(r.grade),
        rate,
        deductMaterials: deduct,
        visits: 0,
        revenue: 0,
        materialCost: 0,
        payout: 0,
        salon: 0,
      };
      bucket.visits += 1;
      bucket.revenue = round2(bucket.revenue + computed.revenue);
      bucket.materialCost = round2(bucket.materialCost + computed.materialCost);
      bucket.payout = round2(bucket.payout + payout);
      bucket.salon = round2(bucket.revenue - bucket.materialCost - bucket.payout);
      byBarber.set(key, bucket);

      return {
        id: r.id,
        date: r.date,
        timeSlot: r.timeslot,
        customerName: r.customername,
        customerEmail: r.customeremail,
        serviceName: r.servicename,
        barberId: key,
        barberName: r.barber_name || `ID ${key}`,
        revenue: computed.revenue,
        materialCost: computed.materialCost,
        base: computed.base,
        rate,
        payout,
      };
    });

    const barbers = [...byBarber.values()].sort((a, b) => b.payout - a.payout);
    const totals = barbers.reduce(
      (acc, b) => ({
        visits: acc.visits + b.visits,
        revenue: round2(acc.revenue + b.revenue),
        materialCost: round2(acc.materialCost + b.materialCost),
        payout: round2(acc.payout + b.payout),
        salon: round2(acc.salon + b.salon),
      }),
      { visits: 0, revenue: 0, materialCost: 0, payout: 0, salon: 0 }
    );

    // Незакриті візити за період — по них зарплата ще не нарахована.
    const { rows: pendingRows } = await pool.query(
      `SELECT COUNT(*) AS n FROM bookings
       WHERE status = 'active' AND date >= $1 AND date <= $2
         AND date < to_char(CURRENT_DATE, 'YYYY-MM-DD')`,
      [from, to]
    );

    return NextResponse.json({
      from,
      to,
      barbers,
      entries,
      totals,
      pendingClosure: Number(pendingRows[0]?.n) || 0,
    });
  } catch (err) {
    console.error('Payroll GET error:', err);
    return NextResponse.json({ error: 'Не вдалося порахувати зарплату' }, { status: 500 });
  }
}

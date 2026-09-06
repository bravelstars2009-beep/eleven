import { NextRequest, NextResponse } from 'next/server';
import pool from '@/lib/db';
import { ensureSchema } from '@/lib/schema';
import { requireAdmin } from '@/lib/auth';
import { REVENUE_SQL } from '@/lib/crm';
import { calcPayout, gradeLabel, round2, toNumber } from '@/lib/money';

export const dynamic = 'force-dynamic';

/**
 * Види ручних операцій. bonus/fine міняють нарахування, advance/payout — залишок до видачі.
 * Не експортуємо: Next.js дозволяє в route.ts лише HTTP-методи та службові конфіги.
 */
const ENTRY_KINDS = ['bonus', 'fine', 'advance', 'payout'] as const;

function monthBounds() {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const y = now.getFullYear();
  const m = now.getMonth();
  const last = new Date(y, m + 1, 0).getDate();
  return { from: `${y}-${pad(m + 1)}-01`, to: `${y}-${pad(m + 1)}-${pad(last)}` };
}

/**
 * Оклад задається за календарний місяць. Якщо період не збігається з місяцем,
 * беремо пропорційну частку по кожному зачепленому місяцю.
 * Приклад: оклад 8000, обраний період 10–24 вересня → 8000 × 15/30 = 4000.
 */
function proratedSalary(monthly: number, from: string, to: string): number {
  if (!monthly) return 0;
  const start = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) return 0;

  let total = 0;
  const cursor = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1));

  while (cursor <= end) {
    const year = cursor.getUTCFullYear();
    const month = cursor.getUTCMonth();
    const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    const monthStart = new Date(Date.UTC(year, month, 1));
    const monthEnd = new Date(Date.UTC(year, month, daysInMonth));

    const overlapStart = start > monthStart ? start : monthStart;
    const overlapEnd = end < monthEnd ? end : monthEnd;
    const days = Math.floor((overlapEnd.getTime() - overlapStart.getTime()) / 86400000) + 1;

    if (days > 0) total += (monthly * days) / daysInMonth;
    cursor.setUTCMonth(month + 1);
  }

  return round2(total);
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

    // Усі майстри, а не лише ті, хто мав візити: оклад нараховується в будь-якому разі
    const { rows: staff } = await pool.query(
      `SELECT id, name, grade, commission_rate, deduct_materials, fixed_salary FROM barbers ORDER BY id ASC`
    );

    const entryParams: any[] = [from, to];
    let entryClause = '';
    if (barberFilter && barberFilter !== 'all') {
      entryParams.push(barberFilter);
      entryClause = ` AND barber_id = $3`;
    }
    const { rows: entryRows } = await pool.query(
      `SELECT id, barber_id, date, kind, amount, note, author
       FROM payroll_entries
       WHERE date >= $1 AND date <= $2${entryClause}
       ORDER BY date DESC, id DESC`,
      entryParams
    );

    const byBarber = new Map<string, any>();

    const bucketFor = (id: string, source?: any) => {
      let bucket = byBarber.get(id);
      if (!bucket) {
        const rate = toNumber(source?.commission_rate, 35);
        bucket = {
          barberId: id,
          barberName: source?.name || source?.barber_name || `ID ${id}`,
          grade: source?.grade || 'junior',
          gradeLabel: gradeLabel(source?.grade),
          rate,
          deductMaterials: source?.deduct_materials !== false,
          fixedSalaryMonthly: round2(toNumber(source?.fixed_salary)),
          fixedSalary: proratedSalary(toNumber(source?.fixed_salary), from, to),
          visits: 0,
          revenue: 0,
          materialCost: 0,
          commission: 0,
          bonuses: 0,
          fines: 0,
          paidOut: 0,
          salon: 0,
        };
        byBarber.set(id, bucket);
      }
      return bucket;
    };

    for (const s of staff) {
      if (barberFilter && barberFilter !== 'all' && String(s.id) !== barberFilter) continue;
      bucketFor(String(s.id), s);
    }

    const entries = rows.map((r) => {
      const rate =
        r.payout_rate !== null && r.payout_rate !== undefined
          ? toNumber(r.payout_rate)
          : toNumber(r.commission_rate, 35);
      const computed = calcPayout({
        revenue: toNumber(r.revenue),
        materialCost: toNumber(r.material_cost),
        rate,
        deductMaterials: r.deduct_materials !== false,
      });
      // Знімок, зроблений у момент закриття візиту, має пріоритет над перерахунком
      const payout =
        r.payout_amount !== null && r.payout_amount !== undefined
          ? round2(toNumber(r.payout_amount))
          : computed.payout;

      const key = String(r.barberid || 'unknown');
      const bucket = bucketFor(key, r);
      bucket.visits += 1;
      bucket.revenue = round2(bucket.revenue + computed.revenue);
      bucket.materialCost = round2(bucket.materialCost + computed.materialCost);
      bucket.commission = round2(bucket.commission + payout);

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

    const manualEntries = entryRows.map((e) => ({
      id: Number(e.id),
      barberId: String(e.barber_id),
      date: e.date,
      kind: e.kind,
      amount: round2(toNumber(e.amount)),
      note: e.note || '',
      author: e.author || '',
    }));

    for (const e of manualEntries) {
      const bucket = bucketFor(e.barberId);
      if (e.kind === 'bonus') bucket.bonuses = round2(bucket.bonuses + e.amount);
      else if (e.kind === 'fine') bucket.fines = round2(bucket.fines + e.amount);
      else bucket.paidOut = round2(bucket.paidOut + e.amount); // advance | payout
    }

    const barbers = [...byBarber.values()].map((b) => {
      const accrued = round2(b.fixedSalary + b.commission + b.bonuses - b.fines);
      return {
        ...b,
        accrued,
        toPay: round2(accrued - b.paidOut),
        salon: round2(b.revenue - b.materialCost - accrued),
      };
    });

    // Майстрів без жодної активності за період не показуємо
    const visible = barbers
      .filter((b) => b.visits > 0 || b.fixedSalary > 0 || b.bonuses || b.fines || b.paidOut)
      .sort((a, b) => b.toPay - a.toPay);

    const totals = visible.reduce(
      (acc, b) => ({
        visits: acc.visits + b.visits,
        revenue: round2(acc.revenue + b.revenue),
        materialCost: round2(acc.materialCost + b.materialCost),
        fixedSalary: round2(acc.fixedSalary + b.fixedSalary),
        commission: round2(acc.commission + b.commission),
        bonuses: round2(acc.bonuses + b.bonuses),
        fines: round2(acc.fines + b.fines),
        accrued: round2(acc.accrued + b.accrued),
        paidOut: round2(acc.paidOut + b.paidOut),
        toPay: round2(acc.toPay + b.toPay),
        salon: round2(acc.salon + b.salon),
      }),
      {
        visits: 0,
        revenue: 0,
        materialCost: 0,
        fixedSalary: 0,
        commission: 0,
        bonuses: 0,
        fines: 0,
        accrued: 0,
        paidOut: 0,
        toPay: 0,
        salon: 0,
      }
    );

    const { rows: pendingRows } = await pool.query(
      `SELECT COUNT(*) AS n FROM bookings
       WHERE status = 'active' AND date >= $1 AND date <= $2
         AND date < to_char(CURRENT_DATE, 'YYYY-MM-DD')`,
      [from, to]
    );

    return NextResponse.json({
      from,
      to,
      barbers: visible,
      entries,
      manualEntries,
      totals,
      pendingClosure: Number(pendingRows[0]?.n) || 0,
    });
  } catch (err) {
    console.error('Payroll GET error:', err);
    return NextResponse.json({ error: 'Не вдалося порахувати зарплату' }, { status: 500 });
  }
}

/** Додає премію, штраф, аванс або виплату. */
export async function POST(req: NextRequest) {
  const admin = await requireAdmin();
  if (!admin) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    await ensureSchema();
    const { barberId, date, kind, amount, note } = await req.json();

    if (!barberId || !date || !ENTRY_KINDS.includes(kind)) {
      return NextResponse.json({ error: 'Вкажіть майстра, дату та тип операції' }, { status: 400 });
    }
    const value = Math.abs(toNumber(amount));
    if (!value) return NextResponse.json({ error: 'Сума має бути більшою за нуль' }, { status: 400 });

    await pool.query(
      `INSERT INTO payroll_entries (barber_id, date, kind, amount, note, author)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [String(barberId), date, kind, value, note || null, admin]
    );

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error('Payroll POST error:', err);
    return NextResponse.json({ error: 'Не вдалося зберегти операцію' }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  if (!(await requireAdmin())) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    await ensureSchema();
    const id = new URL(req.url).searchParams.get('id');
    if (!id) return NextResponse.json({ error: 'Не вказано id' }, { status: 400 });
    await pool.query(`DELETE FROM payroll_entries WHERE id = $1`, [id]);
    return NextResponse.json({ success: true });
  } catch (err) {
    console.error('Payroll DELETE error:', err);
    return NextResponse.json({ error: 'Не вдалося видалити операцію' }, { status: 500 });
  }
}

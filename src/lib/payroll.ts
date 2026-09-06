import pool from './db';
import { REVENUE_SQL } from './crm';
import { calcPayout, gradeLabel, round2, toNumber } from './money';

/**
 * Розрахунок зарплати. Спільний для адмінської вкладки та кабінету майстра,
 * щоб майстер і власник бачили однакові цифри, пораховані одним кодом.
 *
 *   оклад за період + відсоток з візитів + премії − штрафи = нараховано
 *   нараховано − аванси та виплати = до видачі
 */

export const ENTRY_KINDS = ['bonus', 'fine', 'advance', 'payout'] as const;
export type EntryKind = (typeof ENTRY_KINDS)[number];

export function monthBounds() {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const y = now.getFullYear();
  const m = now.getMonth();
  const last = new Date(y, m + 1, 0).getDate();
  return { from: `${y}-${pad(m + 1)}-01`, to: `${y}-${pad(m + 1)}-${pad(last)}` };
}

/**
 * Оклад задається за календарний місяць. За неповний період беремо
 * пропорційну частку по кожному зачепленому місяцю:
 * оклад 8000, період 10–24 вересня → 8000 × 15/30 = 4000.
 */
export function proratedSalary(monthly: number, from: string, to: string): number {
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

export interface PayrollQuery {
  from: string;
  to: string;
  /** 'all' або id майстра. Кабінет майстра завжди передає свій id. */
  barberId?: string | null;
  /** null — усі філії. Майстри фільтруються за своєю філією. */
  branchId?: number | null;
}

export async function computePayroll({ from, to, barberId, branchId }: PayrollQuery) {
  const scoped = barberId && barberId !== 'all' ? String(barberId) : null;
  // Ціле число з resolveBranch — підставляти в текст запиту безпечно
  const bf = branchId ? ` AND b.branch_id = ${branchId}` : '';
  const staffBf = branchId ? ` branch_id = ${branchId}` : '';

  const visitParams: any[] = [from, to];
  let visitClause = '';
  if (scoped) {
    visitParams.push(scoped);
    visitClause = ` AND b.barberId = $3`;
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
     WHERE b.status = 'completed' AND b.date >= $1 AND b.date <= $2${visitClause}${bf}
     ORDER BY b.date DESC, b.timeSlot DESC`,
    visitParams
  );

  // Усіх майстрів беремо окремо: оклад нараховується навіть без жодного візиту
  const staffParams: any[] = [];
  const staffConds: string[] = [];
  if (scoped) {
    staffParams.push(scoped);
    staffConds.push(`id::text = $1`);
  }
  if (staffBf) staffConds.push(staffBf.trim());
  const staffClause = staffConds.length ? ` WHERE ${staffConds.join(' AND ')}` : '';
  const { rows: staff } = await pool.query(
    `SELECT id, name, grade, commission_rate, deduct_materials, fixed_salary, goods_commission_rate
     FROM barbers${staffClause} ORDER BY id ASC`,
    staffParams
  );

  const entryParams: any[] = [from, to];
  let entryClause = '';
  if (scoped) {
    entryParams.push(scoped);
    entryClause = ` AND barber_id = $3`;
  }
  const { rows: entryRows } = await pool.query(
    `SELECT id, barber_id, date, kind, amount, note, author
     FROM payroll_entries
     WHERE date >= $1 AND date <= $2${entryClause}
     ORDER BY date DESC, id DESC`,
    entryParams
  );

  // Відсоток із проданого товару — окрема стаття, не змішується з послугами
  const { rows: saleRows } = await pool.query(
    `SELECT barber_id, COALESCE(SUM(total), 0) AS revenue, COALESCE(SUM(cost), 0) AS cost,
            COALESCE(SUM(commission), 0) AS commission, COUNT(*) AS n
     FROM product_sales
     WHERE barber_id IS NOT NULL AND date >= $1 AND date <= $2${scoped ? ' AND barber_id = $3' : ''}${
       branchId ? ` AND branch_id = ${branchId}` : ''
     }
     GROUP BY barber_id`,
    scoped ? [from, to, scoped] : [from, to]
  );

  const byBarber = new Map<string, any>();

  const bucketFor = (id: string, source?: any) => {
    let bucket = byBarber.get(id);
    if (!bucket) {
      bucket = {
        barberId: id,
        barberName: source?.name || source?.barber_name || `ID ${id}`,
        grade: source?.grade || 'junior',
        gradeLabel: gradeLabel(source?.grade),
        rate: toNumber(source?.commission_rate, 35),
        deductMaterials: source?.deduct_materials !== false,
        fixedSalaryMonthly: round2(toNumber(source?.fixed_salary)),
        fixedSalary: proratedSalary(toNumber(source?.fixed_salary), from, to),
        goodsRate: toNumber(source?.goods_commission_rate),
        visits: 0,
        revenue: 0,
        materialCost: 0,
        commission: 0,
        goodsRevenue: 0,
        goodsCost: 0,
        goodsCommission: 0,
        goodsSales: 0,
        bonuses: 0,
        fines: 0,
        paidOut: 0,
      };
      byBarber.set(id, bucket);
    }
    return bucket;
  };

  for (const s of staff) bucketFor(String(s.id), s);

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
    // Знімок, зроблений при закритті візиту, має пріоритет над перерахунком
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
    kind: e.kind as EntryKind,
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

  for (const s of saleRows) {
    const bucket = bucketFor(String(s.barber_id));
    bucket.goodsRevenue = round2(bucket.goodsRevenue + toNumber(s.revenue));
    bucket.goodsCost = round2(bucket.goodsCost + toNumber(s.cost));
    bucket.goodsCommission = round2(bucket.goodsCommission + toNumber(s.commission));
    bucket.goodsSales += Number(s.n) || 0;
  }

  const barbers = [...byBarber.values()]
    .map((b) => {
      const accrued = round2(b.fixedSalary + b.commission + b.goodsCommission + b.bonuses - b.fines);
      return {
        ...b,
        accrued,
        toPay: round2(accrued - b.paidOut),
        // Салону лишається все, що принесли послуги й товар, за вирахуванням
        // собівартості та всього нарахованого майстрові
        salon: round2(b.revenue - b.materialCost + b.goodsRevenue - b.goodsCost - accrued),
      };
    })
    .filter(
      (b) => b.visits > 0 || b.fixedSalary > 0 || b.goodsCommission || b.bonuses || b.fines || b.paidOut
    )
    .sort((a, b) => b.toPay - a.toPay);

  const totals = barbers.reduce(
    (acc, b) => ({
      visits: acc.visits + b.visits,
      revenue: round2(acc.revenue + b.revenue),
      materialCost: round2(acc.materialCost + b.materialCost),
      fixedSalary: round2(acc.fixedSalary + b.fixedSalary),
      commission: round2(acc.commission + b.commission),
      goodsRevenue: round2(acc.goodsRevenue + b.goodsRevenue),
      goodsCost: round2(acc.goodsCost + b.goodsCost),
      goodsCommission: round2(acc.goodsCommission + b.goodsCommission),
      bonuses: round2(acc.bonuses + b.bonuses),
      fines: round2(acc.fines + b.fines),
      accrued: round2(acc.accrued + b.accrued),
      paidOut: round2(acc.paidOut + b.paidOut),
      toPay: round2(acc.toPay + b.toPay),
      salon: round2(acc.salon + b.salon),
    }),
    {
      visits: 0, revenue: 0, materialCost: 0, fixedSalary: 0, commission: 0,
      goodsRevenue: 0, goodsCost: 0, goodsCommission: 0,
      bonuses: 0, fines: 0, accrued: 0, paidOut: 0, toPay: 0, salon: 0,
    }
  );

  const { rows: pendingRows } = await pool.query(
    `SELECT COUNT(*) AS n FROM bookings
     WHERE status = 'active' AND date >= $1 AND date <= $2
       AND date < to_char(CURRENT_DATE, 'YYYY-MM-DD')${scoped ? ' AND barberId = $3' : ''}${
         branchId ? ` AND branch_id = ${branchId}` : ''
       }`,
    scoped ? [from, to, scoped] : [from, to]
  );

  return {
    from,
    to,
    barbers,
    entries,
    manualEntries,
    totals,
    pendingClosure: Number(pendingRows[0]?.n) || 0,
  };
}

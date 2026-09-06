import { NextRequest, NextResponse } from 'next/server';
import pool from '@/lib/db';
import { ensureSchema } from '@/lib/schema';
import { requirePerm } from '@/lib/auth';
import { REVENUE_SQL } from '@/lib/crm';
import { round2, toNumber } from '@/lib/money';
import { salonNow } from '@/lib/clock';
import { resolveBranch } from '@/lib/branches';

export const dynamic = 'force-dynamic';

/** Попередній період такої ж довжини — щоб було з чим порівняти. */
function previousRange(from: string, to: string) {
  const start = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  const days = Math.max(1, Math.floor((end.getTime() - start.getTime()) / 86400000) + 1);
  const prevEnd = new Date(start.getTime() - 86400000);
  const prevStart = new Date(prevEnd.getTime() - (days - 1) * 86400000);
  return { from: prevStart.toISOString().slice(0, 10), to: prevEnd.toISOString().slice(0, 10), days };
}

function delta(now: number, before: number): number | null {
  if (!before) return null;
  return round2(((now - before) / before) * 100);
}

export async function GET(req: NextRequest) {
  const staff = await requirePerm('finance.view');
  if (!staff) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    await ensureSchema();
    const { searchParams } = new URL(req.url);
    const today = salonNow().date;
    const from = searchParams.get('from') || `${today.slice(0, 7)}-01`;
    const to = searchParams.get('to') || today;
    const prev = previousRange(from, to);

    /* Фільтр філії. resolveBranch повертає або ціле число, або null, тож
       підставляти його в текст запиту безпечно — так не доводиться
       перенумеровувати $N у дванадцяти різних запитах нижче. */
    const branchId = resolveBranch(searchParams.get('branchId'), staff.branchId);
    const bf = branchId ? ` AND b.branch_id = ${branchId}` : '';
    const nf = branchId ? ` AND branch_id = ${branchId}` : '';

    /* ─── Основні цифри за період і за попередній ─── */
    const kpiSql = `
      SELECT
        COUNT(*) FILTER (WHERE status = 'completed') AS visits,
        COUNT(*) FILTER (WHERE status = 'no_show') AS no_shows,
        COUNT(*) FILTER (WHERE status = 'cancelled') AS cancelled,
        COUNT(*) AS total,
        COALESCE(SUM(${REVENUE_SQL}) FILTER (WHERE status = 'completed'), 0) AS revenue,
        COUNT(DISTINCT LOWER(customerEmail)) FILTER (WHERE status = 'completed') AS clients
      FROM bookings b WHERE date >= $1 AND date <= $2${bf}`;

    const [cur, before] = await Promise.all([
      pool.query(kpiSql, [from, to]),
      pool.query(kpiSql, [prev.from, prev.to]),
    ]);

    const k = cur.rows[0];
    const p = before.rows[0];
    const revenue = round2(toNumber(k.revenue));
    const visits = Number(k.visits) || 0;
    const prevRevenue = round2(toNumber(p.revenue));
    const prevVisits = Number(p.visits) || 0;

    /* ─── Виручка по днях: видно провали й піки тижня ─── */
    const { rows: byDay } = await pool.query(
      `SELECT date,
              COUNT(*) FILTER (WHERE status = 'completed') AS visits,
              COALESCE(SUM(${REVENUE_SQL}) FILTER (WHERE status = 'completed'), 0) AS revenue
       FROM bookings b WHERE date >= $1 AND date <= $2${bf}
       GROUP BY date ORDER BY date ASC`,
      [from, to]
    );

    /* ─── Послуги: ABC-аналіз за виручкою ───
       A — перші 80% грошей, B — наступні 15%, C — решта.
       Показує, на чому салон реально заробляє, а що просто займає прайс. */
    const { rows: serviceRows } = await pool.query(
      `SELECT COALESCE(serviceName, 'Без послуги') AS name,
              COUNT(*) AS n,
              COALESCE(SUM(${REVENUE_SQL}), 0) AS revenue
       FROM bookings b
       WHERE status = 'completed' AND date >= $1 AND date <= $2${bf}
       GROUP BY serviceName ORDER BY revenue DESC`,
      [from, to]
    );

    let cumulative = 0;
    const services = serviceRows.map((s) => {
      const value = round2(toNumber(s.revenue));
      // Група визначається за накопиченою часткою ДО цієї позиції,
      // тому послідовність A → B → C ніколи не «стрибає» назад
      const shareStart = revenue > 0 ? cumulative / revenue : 0;
      cumulative += value;
      return {
        name: s.name,
        count: Number(s.n) || 0,
        revenue: value,
        share: revenue > 0 ? round2((value / revenue) * 100) : 0,
        avg: Number(s.n) ? round2(value / Number(s.n)) : 0,
        abc: shareStart < 0.8 ? 'A' : shareStart < 0.95 ? 'B' : 'C',
      };
    });

    /* ─── Майстри: виручка, середній чек, відсоток неявок ─── */
    const { rows: barberRows } = await pool.query(
      `SELECT b.barberId AS id, COALESCE(br.name, 'Не вказано') AS name,
              COUNT(*) FILTER (WHERE b.status = 'completed') AS visits,
              COUNT(*) FILTER (WHERE b.status = 'no_show') AS no_shows,
              COALESCE(SUM(${REVENUE_SQL}) FILTER (WHERE b.status = 'completed'), 0) AS revenue,
              COALESCE(SUM(b.duration) FILTER (WHERE b.status = 'completed'), 0) AS minutes,
              COUNT(DISTINCT LOWER(b.customerEmail)) FILTER (WHERE b.status = 'completed') AS clients
       FROM bookings b LEFT JOIN barbers br ON br.id::text = b.barberId
       WHERE b.date >= $1 AND b.date <= $2${bf}
       GROUP BY b.barberId, br.name
       ORDER BY revenue DESC`,
      [from, to]
    );

    /* ─── Нові та ті, хто повернувся ───
       Новий — той, у кого перший в житті візит потрапив у цей період. */
    const { rows: newRows } = await pool.query(
      `WITH first_visit AS (
         SELECT LOWER(customerEmail) AS email, MIN(date) AS first_date
         FROM bookings WHERE status = 'completed'${nf} GROUP BY LOWER(customerEmail)
       )
       SELECT COUNT(*) AS n FROM first_visit WHERE first_date >= $1 AND first_date <= $2`,
      [from, to]
    );
    const newClients = Number(newRows[0]?.n) || 0;
    const activeClients = Number(k.clients) || 0;

    /* Повернення: скільки з тих, хто був у минулому періоді, прийшли й тепер */
    const { rows: retRows } = await pool.query(
      `SELECT
         COUNT(DISTINCT prev.email) AS was,
         COUNT(DISTINCT prev.email) FILTER (WHERE now_period.email IS NOT NULL) AS came_back
       FROM (
         SELECT DISTINCT LOWER(customerEmail) AS email FROM bookings
         WHERE status = 'completed' AND date >= $1 AND date <= $2${nf}
       ) prev
       LEFT JOIN (
         SELECT DISTINCT LOWER(customerEmail) AS email FROM bookings
         WHERE status = 'completed' AND date >= $3 AND date <= $4${nf}
       ) now_period ON now_period.email = prev.email`,
      [prev.from, prev.to, from, to]
    );
    const was = Number(retRows[0]?.was) || 0;
    const cameBack = Number(retRows[0]?.came_back) || 0;

    /* ─── Завантаження по годинах: коли справді черга ─── */
    const { rows: hourRows } = await pool.query(
      `SELECT substring(timeSlot from 1 for 2) AS hour, COUNT(*) AS n
       FROM bookings
       WHERE status = 'completed' AND date >= $1 AND date <= $2${nf}
       GROUP BY 1 ORDER BY 1`,
      [from, to]
    );

    /* ─── Дні тижня ─── */
    const { rows: dowRows } = await pool.query(
      `SELECT EXTRACT(DOW FROM date::date)::int AS dow,
              COUNT(*) AS n,
              COALESCE(SUM(${REVENUE_SQL}), 0) AS revenue
       FROM bookings b
       WHERE status = 'completed' AND date >= $1 AND date <= $2${nf}
       GROUP BY 1 ORDER BY 1`,
      [from, to]
    );

    /* ─── Товар і лояльність за той самий період ─── */
    const { rows: goodsRows } = await pool.query(
      `SELECT COALESCE(SUM(total), 0) AS revenue, COALESCE(SUM(cost), 0) AS cost, COUNT(*) AS n
       FROM product_sales WHERE date >= $1 AND date <= $2${nf}`,
      [from, to]
    );

    /* ─── Звідки приходять записи ─── */
    const { rows: sourceRows } = await pool.query(
      `SELECT COALESCE(source, 'site') AS source,
              COUNT(*) AS n,
              COALESCE(SUM(${REVENUE_SQL}) FILTER (WHERE status = 'completed'), 0) AS revenue
       FROM bookings b WHERE date >= $1 AND date <= $2${bf}
       GROUP BY 1 ORDER BY n DESC`,
      [from, to]
    );

    const SOURCE_LABEL: Record<string, string> = {
      site: 'Сайт салону',
      widget: 'Віджет на іншому сайті',
      admin: 'Створено адміністратором',
    };

    /* ─── Хто давно не приходив: готовий список для обдзвону ─── */
    const { rows: sleeping } = await pool.query(
      `SELECT LOWER(b.customerEmail) AS email,
              MAX(b.customerName) AS name,
              MAX(b.date) AS last_visit,
              COUNT(*) AS visits,
              COALESCE(SUM(${REVENUE_SQL}), 0) AS ltv
       FROM bookings b
       WHERE b.status = 'completed'${bf}
       GROUP BY LOWER(b.customerEmail)
       HAVING MAX(b.date) < to_char(CURRENT_DATE - INTERVAL '45 days', 'YYYY-MM-DD')
          AND COUNT(*) >= 2
       ORDER BY ltv DESC LIMIT 25`
    );

    const WEEKDAYS = ['Неділя', 'Понеділок', 'Вівторок', 'Середа', 'Четвер', 'Пʼятниця', 'Субота'];

    return NextResponse.json({
      from,
      to,
      previous: { from: prev.from, to: prev.to },
      kpi: {
        revenue,
        revenueDelta: delta(revenue, prevRevenue),
        visits,
        visitsDelta: delta(visits, prevVisits),
        avgCheck: visits ? round2(revenue / visits) : 0,
        avgCheckDelta: delta(visits ? revenue / visits : 0, prevVisits ? prevRevenue / prevVisits : 0),
        clients: activeClients,
        newClients,
        returning: Math.max(0, activeClients - newClients),
        noShows: Number(k.no_shows) || 0,
        noShowRate: Number(k.total) ? round2((Number(k.no_shows) / Number(k.total)) * 100) : 0,
        cancelled: Number(k.cancelled) || 0,
        retention: was ? round2((cameBack / was) * 100) : 0,
        retentionBase: was,
        retentionCame: cameBack,
        goodsRevenue: round2(toNumber(goodsRows[0]?.revenue)),
        goodsProfit: round2(toNumber(goodsRows[0]?.revenue) - toNumber(goodsRows[0]?.cost)),
        goodsSales: Number(goodsRows[0]?.n) || 0,
      },
      byDay: byDay.map((d) => ({
        date: d.date,
        visits: Number(d.visits) || 0,
        revenue: round2(toNumber(d.revenue)),
      })),
      services,
      barbers: barberRows.map((b) => {
        const rev = round2(toNumber(b.revenue));
        const v = Number(b.visits) || 0;
        const noShow = Number(b.no_shows) || 0;
        return {
          id: b.id,
          name: b.name,
          visits: v,
          revenue: rev,
          share: revenue > 0 ? round2((rev / revenue) * 100) : 0,
          avgCheck: v ? round2(rev / v) : 0,
          hours: round2((Number(b.minutes) || 0) / 60),
          clients: Number(b.clients) || 0,
          noShows: noShow,
          noShowRate: v + noShow ? round2((noShow / (v + noShow)) * 100) : 0,
        };
      }),
      byHour: hourRows.map((h) => ({ hour: `${h.hour}:00`, count: Number(h.n) || 0 })),
      byWeekday: dowRows.map((d) => ({
        name: WEEKDAYS[Number(d.dow)] || '—',
        count: Number(d.n) || 0,
        revenue: round2(toNumber(d.revenue)),
      })),
      sources: sourceRows.map((s) => ({
        name: SOURCE_LABEL[s.source] || s.source,
        count: Number(s.n) || 0,
        revenue: round2(toNumber(s.revenue)),
      })),
      sleeping: sleeping.map((s) => ({
        email: s.email,
        name: s.name || '',
        lastVisit: s.last_visit,
        visits: Number(s.visits) || 0,
        ltv: round2(toNumber(s.ltv)),
      })),
    });
  } catch (err) {
    console.error('Analytics GET error:', err);
    return NextResponse.json({ error: 'Не вдалося порахувати аналітику' }, { status: 500 });
  }
}

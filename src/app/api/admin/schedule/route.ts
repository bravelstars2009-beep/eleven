import { NextRequest, NextResponse } from 'next/server';
import pool from '@/lib/db';
import { ensureSchema } from '@/lib/schema';
import { requirePerm } from '@/lib/auth';
import { REVENUE_SQL } from '@/lib/crm';
import { round2, toNumber } from '@/lib/money';

export const dynamic = 'force-dynamic';

const WEEKDAYS = ['Неділя', 'Понеділок', 'Вівторок', 'Середа', 'Четвер', "П'ятниця", 'Субота'];

function daysOfMonth(month: string): string[] {
  const [y, m] = month.split('-').map(Number);
  const total = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return Array.from({ length: total }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`);
}

function minutesBetween(start?: string | null, end?: string | null): number {
  if (!start || !end) return 0;
  const [sh, sm] = start.split(':').map(Number);
  const [eh, em] = end.split(':').map(Number);
  return Math.max(0, (eh * 60 + em) - (sh * 60 + sm));
}

/**
 * Табель на місяць. Джерело правди — рядок у work_schedule; якщо його немає,
 * день добудовується із загальних правил майстра (вихідні дні тижня + робочі години),
 * тому таблиця повна навіть до того, як хтось щось заповнив руками.
 */
export async function GET(req: NextRequest) {
  if (!(await requirePerm('catalog.manage'))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    await ensureSchema();
    const month = new URL(req.url).searchParams.get('month') || new Date().toISOString().slice(0, 7);
    const days = daysOfMonth(month);
    const from = days[0];
    const to = days[days.length - 1];

    const { rows: barbers } = await pool.query(
      `SELECT id, name, title, days_off, time_slots FROM barbers ORDER BY id ASC`
    );

    const { rows: overrides } = await pool.query(
      `SELECT barber_id, date, is_working, start_time, end_time, note
       FROM work_schedule WHERE date >= $1 AND date <= $2`,
      [from, to]
    );

    // Скільки візитів і грошей припало на кожен день майстра
    const { rows: load } = await pool.query(
      `SELECT barberId, date,
              COUNT(*) FILTER (WHERE status IN ('active', 'completed')) AS visits,
              COALESCE(SUM(${REVENUE_SQL}) FILTER (WHERE status = 'completed'), 0) AS revenue
       FROM bookings b
       WHERE date >= $1 AND date <= $2
       GROUP BY barberId, date`,
      [from, to]
    );

    const overrideMap = new Map(overrides.map((o) => [`${o.barber_id}|${o.date}`, o]));
    const loadMap = new Map(load.map((l) => [`${l.barberid}|${l.date}`, l]));

    const rows = barbers.map((b) => {
      const id = String(b.id);
      const offList = String(b.days_off || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const slots = String(b.time_slots || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const defaultStart = slots[0] || '10:00';
      const defaultEnd = slots.length ? slots[slots.length - 1] : '20:00';

      let workedDays = 0;
      let minutes = 0;
      let visits = 0;
      let revenue = 0;

      const cells = days.map((date) => {
        const override = overrideMap.get(`${id}|${date}`);
        const weekday = WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()];

        // Загальне правило: вихідний за днем тижня або конкретною датою
        const ruleOff =
          offList.some((d) => d === date) ||
          offList.some(
            (d) => d.toLowerCase().replace(/['ʼ’]/g, '') === weekday.toLowerCase().replace(/['ʼ’]/g, '')
          );

        const working = override ? override.is_working !== false : !ruleOff;
        const start = override?.start_time || defaultStart;
        const end = override?.end_time || defaultEnd;

        const dayLoad = loadMap.get(`${id}|${date}`);
        const dayVisits = Number(dayLoad?.visits) || 0;
        const dayRevenue = round2(toNumber(dayLoad?.revenue));

        if (working) {
          workedDays += 1;
          minutes += minutesBetween(start, end);
        }
        visits += dayVisits;
        revenue = round2(revenue + dayRevenue);

        return {
          date,
          weekday,
          working,
          start: working ? start : null,
          end: working ? end : null,
          note: override?.note || '',
          custom: !!override,
          visits: dayVisits,
          revenue: dayRevenue,
        };
      });

      return {
        barberId: id,
        name: b.name,
        title: b.title,
        defaultStart,
        defaultEnd,
        cells,
        totals: {
          days: workedDays,
          hours: Math.round((minutes / 60) * 10) / 10,
          visits,
          revenue,
        },
      };
    });

    return NextResponse.json({ month, days, rows });
  } catch (err) {
    console.error('Schedule GET error:', err);
    return NextResponse.json({ error: 'Не вдалося завантажити табель' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const staff = await requirePerm('catalog.manage');
  if (!staff) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    await ensureSchema();
    const body = await req.json();

    /* Заповнити місяць за загальними правилами майстра — прибрати всі ручні правки */
    if (body.action === 'reset') {
      const { barberId, month } = body;
      if (!barberId || !month) return NextResponse.json({ error: 'Не вказано майстра або місяць' }, { status: 400 });
      const days = daysOfMonth(month);
      await pool.query(`DELETE FROM work_schedule WHERE barber_id = $1 AND date >= $2 AND date <= $3`, [
        String(barberId),
        days[0],
        days[days.length - 1],
      ]);
      return NextResponse.json({ success: true });
    }

    /* Зміна одного або кількох днів */
    const changes = Array.isArray(body.changes) ? body.changes : [body];
    for (const change of changes) {
      const { barberId, date, working, start, end, note } = change;
      if (!barberId || !date) continue;

      await pool.query(
        `INSERT INTO work_schedule (barber_id, date, is_working, start_time, end_time, note, author, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, CURRENT_TIMESTAMP)
         ON CONFLICT (barber_id, date) DO UPDATE SET
           is_working = EXCLUDED.is_working,
           start_time = EXCLUDED.start_time,
           end_time = EXCLUDED.end_time,
           note = EXCLUDED.note,
           author = EXCLUDED.author,
           updated_at = CURRENT_TIMESTAMP`,
        [
          String(barberId),
          date,
          working !== false,
          working !== false ? start || null : null,
          working !== false ? end || null : null,
          note || null,
          staff.email,
        ]
      );
    }

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error('Schedule POST error:', err);
    return NextResponse.json({ error: 'Не вдалося зберегти табель' }, { status: 500 });
  }
}

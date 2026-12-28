import { NextRequest, NextResponse } from 'next/server';
import pool from '@/lib/db';
import { ensureSchema } from '@/lib/schema';
import { upsertClient } from '@/lib/crm';
import { salonNow } from '@/lib/clock';
import { branchOfBarber } from '@/lib/branches';
import { getBarberDayState, normalizeSlotTime } from '@/lib/slots';
import { notifyNewBooking } from '@/lib/notifications';

export const dynamic = 'force-dynamic';

/**
 * Публічний віджет онлайн-запису — його вставляють на чужий сайт через iframe.
 *
 * Тут немає входу через Google: у сторонньому фреймі він просто не працює,
 * та й клієнт не стане реєструватися заради стрижки. Ідентифікатор клієнта —
 * номер телефону. Щоб уся решта системи (CRM, LTV, техкарти, зарплата)
 * працювала без переписування, з номера робиться стабільний ключ вигляду
 * 380671234567@phone.local — це той самий «email» у решті таблиць.
 */

/** Лишає тільки цифри й приводить український номер до формату 380XXXXXXXXX. */
function normalizePhone(raw: string): string | null {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('380')) return digits;
  if (digits.length === 10 && digits.startsWith('0')) return `38${digits}`;
  if (digits.length === 9) return `380${digits}`;
  return null;
}

function phoneKey(phone: string): string {
  return `${phone}@phone.local`;
}

/** Дані для віджета: майстри, послуги та контакти салону. */
export async function GET(req: NextRequest) {
  try {
    await ensureSchema();
    const barberId = new URL(req.url).searchParams.get('barberId') || 'all';

    const [barbers, services, settings] = await Promise.all([
      pool.query(`SELECT id, name, title, image_base64 FROM barbers ORDER BY id ASC`),
      pool.query(
        `SELECT id, name, price, duration, category, barber_id FROM services
         WHERE barber_id = 'all' OR barber_id = $1 ORDER BY id ASC`,
        [barberId]
      ),
      pool.query(`SELECT key, value FROM site_settings WHERE key IN ('phone', 'address')`),
    ]);

    const map: Record<string, string> = {};
    for (const row of settings.rows) map[row.key] = row.value;

    return NextResponse.json({
      barbers: barbers.rows.map((b) => ({
        id: String(b.id),
        name: b.name,
        title: b.title,
        image: b.image_base64 || null,
      })),
      services: services.rows.map((s) => ({
        id: s.id,
        name: s.name,
        price: s.price,
        duration: s.duration || 60,
        category: s.category,
      })),
      salon: { phone: map.phone || '', address: map.address || '' },
    });
  } catch (err) {
    console.error('Widget GET error:', err);
    return NextResponse.json({ error: 'Не вдалося завантажити дані' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    await ensureSchema();
    const body = await req.json();
    const { barberId, date, timeSlot, name, phone, serviceId, serviceName, servicePrice, duration } = body;

    if (!barberId || !date || !timeSlot || !name?.trim() || !phone?.trim()) {
      return NextResponse.json({ error: 'Заповніть імʼя, телефон, дату й час' }, { status: 400 });
    }

    const normalized = normalizePhone(phone);
    if (!normalized) {
      return NextResponse.json({ error: 'Перевірте номер телефону' }, { status: 400 });
    }

    const today = salonNow().date;
    const maxDateObj = new Date(`${today}T12:00:00Z`);
    maxDateObj.setUTCDate(maxDateObj.getUTCDate() + 14);
    const maxDate = maxDateObj.toISOString().slice(0, 10);

    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < today || date > maxDate) {
      return NextResponse.json({ error: 'Оберіть дату в межах найближчих 14 днів' }, { status: 400 });
    }

    const email = phoneKey(normalized);
    const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || req.headers.get('x-real-ip') || 'unknown';

    // Стоп-лист діє і тут — інакше через віджет обходили б заборону
    const { rows: blocked } = await pool.query(`SELECT blacklisted FROM clients WHERE email = $1`, [email]);
    if (blocked[0]?.blacklisted) {
      return NextResponse.json(
        { error: 'Онлайн-запис недоступний. Зателефонуйте, будь ласка, адміністратору.' },
        { status: 403 }
      );
    }

    // Захист від спаму: один активний запис на номер і не більше 5 з IP за добу
    const { rows: active } = await pool.query(
      `SELECT count(*)::int AS n FROM bookings
       WHERE customerEmail = $1 AND status = 'active' AND date >= $2`,
      [email, today]
    );
    if (active[0].n >= 1) {
      return NextResponse.json(
        { error: 'На цей номер уже є активний запис. Скасуйте його або зателефонуйте нам.' },
        { status: 403 }
      );
    }

    const { rows: fromIp } = await pool.query(
      `SELECT count(*)::int AS n FROM bookings
       WHERE ipAddress = $1 AND createdAt > NOW() - INTERVAL '24 hours'`,
      [ip]
    );
    if (fromIp[0].n >= 5) {
      return NextResponse.json({ error: 'Забагато спроб. Зателефонуйте, будь ласка, нам.' }, { status: 429 });
    }

    // Беремо реальні ціну та тривалість із БД (захист від підміни запиту клієнтом)
    let resolvedName = 'Стрижка';
    let resolvedPrice = '';
    let dur = 60;
    let verifiedServiceId: number | null = null;
    if (serviceId && Number.isInteger(Number(serviceId))) {
      const { rows: svcRows } = await pool.query(
        `SELECT id, name, price, duration FROM services
         WHERE id = $1 AND (barber_id = 'all' OR barber_id = $2)`,
        [Number(serviceId), String(barberId)]
      );
      if (!svcRows.length) {
        return NextResponse.json({ error: 'Послугу не знайдено для обраного майстра' }, { status: 400 });
      }
      verifiedServiceId = Number(svcRows[0].id);
      resolvedName = String(svcRows[0].name || 'Стрижка');
      resolvedPrice = String(svcRows[0].price || '');
      dur = Math.max(15, Math.min(240, Number(svcRows[0].duration) || 60));
    }

    const normSlot = normalizeSlotTime(timeSlot);
    if (!/^\d{2}:\d{2}$/.test(normSlot)) {
      return NextResponse.json({ error: 'Некоректний час' }, { status: 400 });
    }
    const [h, m] = normSlot.split(':').map(Number);
    const endMinutes = h * 60 + m + dur;
    const endTime = `${String(Math.floor(endMinutes / 60)).padStart(2, '0')}:${String(endMinutes % 60).padStart(2, '0')}`;

    // Єдина перевірка доступності (вихідні, табель, точково закриті години та чужі записи)
    const dayState = await getBarberDayState(String(barberId), date, dur, { hidePastToday: true });
    if (!dayState.working) {
      return NextResponse.json({ error: 'Цього дня майстер не працює. Оберіть іншу дату.' }, { status: 409 });
    }
    const slotCell = dayState.availableSlots.find((s) => s.time === normSlot);
    if (!slotCell || !slotCell.available) {
      return NextResponse.json({ error: 'Цей час вже зайняли або закрили. Оберіть інший.' }, { status: 409 });
    }

    const safeName = String(name).trim().slice(0, 100);
    const reqStartMins = h * 60 + m;
    const branchId = await branchOfBarber(barberId);

    const pgClient = await pool.connect();
    let createdId: number;
    try {
      await pgClient.query('BEGIN');
      await pgClient.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`booking:${String(barberId)}:${date}`]);

      const { rows: overlapRows } = await pgClient.query(
        `SELECT timeSlot, duration FROM bookings
         WHERE barberId = $1 AND date = $2 AND status IN ('active', 'completed')`,
        [String(barberId), date]
      );
      const hasOverlap = overlapRows.some((b) => {
        const [bh, bm] = String(b.timeslot || '00:00').split(':').map(Number);
        const bStart = (bh || 0) * 60 + (bm || 0);
        const bEnd = bStart + (Number(b.duration) || 60);
        return reqStartMins < bEnd && endMinutes > bStart;
      });
      if (hasOverlap) {
        await pgClient.query('ROLLBACK');
        return NextResponse.json({ error: 'Цей час щойно зайняли. Оберіть інший.' }, { status: 409 });
      }

      const { rows: created } = await pgClient.query(
        `INSERT INTO bookings
           (barberId, date, timeSlot, customerName, customerEmail, ipAddress, status,
            serviceId, serviceName, servicePrice, duration, endTime, source, guest_phone, branch_id)
         VALUES ($1, $2, $3, $4, $5, $6, 'active', $7, $8, $9, $10, $11, 'widget', $12, $13)
         RETURNING id`,
        [
          String(barberId),
          date,
          normSlot,
          safeName,
          email,
          ip,
          verifiedServiceId,
          resolvedName,
          resolvedPrice,
          dur,
          endTime,
          normalized,
          branchId,
        ]
      );
      createdId = created[0].id;
      await pgClient.query('COMMIT');
    } catch (txErr) {
      await pgClient.query('ROLLBACK').catch(() => {});
      throw txErr;
    } finally {
      pgClient.release();
    }

    await upsertClient(email, safeName, normalized).catch((e) => console.error('CRM upsert failed:', e));
    notifyNewBooking(createdId).catch((e) => console.error('TG widget notify failed:', e));

    return NextResponse.json({
      success: true,
      id: createdId,
      message: 'Записали. Адміністратор зателефонує для підтвердження.',
    });
  } catch (err) {
    console.error('Widget POST error:', err);
    return NextResponse.json({ error: 'Не вдалося створити запис' }, { status: 500 });
  }
}

import { NextResponse } from 'next/server';
import db from '@/lib/db';
import { ensureSchema } from '@/lib/schema';
import { upsertClient } from '@/lib/crm';
import { sendBookingConfirmation, notifyNewBooking } from '@/lib/notifications';
import { branchOfBarber } from '@/lib/branches';
import { getBarberDayState, normalizeSlotTime, shiftDateISO } from '@/lib/slots';
import { salonNow } from '@/lib/clock';
import { getCurrentClient } from '@/lib/client-session';

export const dynamic = 'force-dynamic';

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const SLOT_TIME_RE = /^\d{2}:\d{2}$/;

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const action = searchParams.get('action');

  if (action === 'slots') {
    const barberId = searchParams.get('barberId');
    const date = searchParams.get('date');
    const durationParam = searchParams.get('duration');
    const reqDuration = Math.max(15, Math.min(240, parseInt(durationParam || '60', 10) || 60));

    if (!barberId || !date || !ISO_DATE_RE.test(date)) {
      return NextResponse.json({ error: 'Missing or invalid params' }, { status: 400 });
    }

    const dayState = await getBarberDayState(barberId, date, reqDuration, { hidePastToday: true });
    return NextResponse.json({
      availableSlots: dayState.availableSlots,
      dayOff: !dayState.working,
      dayOffReason: dayState.dayOffReason,
    });
  }

  /** Статус наступних 14 днів для майстра — щоб календар на головній враховував табель та точкові вихідні. */
  if (action === 'calendar_days') {
    const barberId = searchParams.get('barberId');
    if (!barberId) return NextResponse.json({ error: 'Missing barberId' }, { status: 400 });
    const today = salonNow().date;
    const dates = Array.from({ length: 14 }, (_, i) => shiftDateISO(today, i));
    const states = await Promise.all(
      dates.map(async (d) => {
        const st = await getBarberDayState(barberId, d, 30, { hidePastToday: true });
        return {
          date: d,
          working: st.working,
          freeCount: st.availableSlots.filter((s) => s.available).length,
        };
      })
    );
    return NextResponse.json({ days: states });
  }

  if (action === 'user_bookings') {
    const client = await getCurrentClient();
    if (!client) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const { rows } = await db.query(
      `SELECT id, barberId, date, timeSlot, serviceName, servicePrice, duration
       FROM bookings
       WHERE lower(customerEmail) = lower($1) AND status = 'active'
       ORDER BY date ASC, timeSlot ASC`,
      [client.email]
    );

    const bookings = rows.map((r) => ({
      id: r.id,
      barberId: r.barberid,
      date: r.date,
      timeSlot: r.timeslot,
      serviceName: r.servicename || 'Стрижка',
      servicePrice: r.serviceprice || '',
      duration: r.duration || 60,
    }));

    return NextResponse.json({ bookings });
  }

  return NextResponse.json({ error: 'Invalid action' }, { status: 400 });
}

export async function POST(request: Request) {
  try {
    // Авторизація обовʼязкова: підтримує і Telegram-сесію (HttpOnly кука), і Google-сесію
    const client = await getCurrentClient();
    if (!client) {
      return NextResponse.json({ error: 'Підтвердіть запис через Telegram.' }, { status: 401 });
    }
    if (!client.verified) {
      return NextResponse.json({ error: 'Будь ласка, підтвердіть номер у Telegram.' }, { status: 403 });
    }
    const customerEmail = client.email;
    const customerName = String(client.name || 'Клієнт').trim().slice(0, 100);

    const body = await request.json();
    const barberId = String(body?.barberId || '').trim();
    const date = String(body?.date || '').trim();
    const timeSlot = normalizeSlotTime(body?.timeSlot);
    const serviceId = body?.serviceId ? Number(body.serviceId) : null;
    const ipAddress = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || request.headers.get('x-real-ip') || 'unknown';

    if (!barberId || !ISO_DATE_RE.test(date) || !SLOT_TIME_RE.test(timeSlot)) {
      return NextResponse.json({ error: 'Оберіть майстра, дату та коректний час.' }, { status: 400 });
    }

    const todayISO = salonNow().date;
    const maxDateISO = shiftDateISO(todayISO, 14);

    if (date < todayISO) {
      return NextResponse.json({ error: 'Неможливо записатися на минулу дату' }, { status: 400 });
    }
    if (date > maxDateISO) {
      return NextResponse.json({ error: 'Запис відкрито лише на 14 днів уперед' }, { status: 400 });
    }

    await ensureSchema();

    const blacklist = await db.query(`SELECT blacklisted FROM clients WHERE lower(email) = lower($1)`, [customerEmail]);
    if (blacklist.rows[0]?.blacklisted) {
      return NextResponse.json(
        { error: 'Онлайн-запис для вашого акаунта закрито. Зателефонуйте, будь ласка, адміністратору.' },
        { status: 403 }
      );
    }

    const activeBookingsRes = await db.query(
      `SELECT count(*) as count FROM bookings WHERE lower(customerEmail) = lower($1) AND status = 'active' AND date >= $2`,
      [customerEmail, todayISO]
    );

    if (parseInt(activeBookingsRes.rows[0].count, 10) >= 1) {
      return NextResponse.json(
        { error: 'У вас уже є 1 активний запис. Спочатку скасуйте його, щоб створити новий.' },
        { status: 403 }
      );
    }

    // Ціну, назву й тривалість беремо з бази даних (захист від підміни параметрів у браузері)
    let serviceName = 'Стрижка';
    let servicePrice = '';
    let dur = 60;
    let verifiedServiceId: number | null = null;

    if (serviceId && Number.isInteger(serviceId)) {
      const { rows: svcRows } = await db.query(
        `SELECT id, name, price, duration FROM services
         WHERE id = $1 AND (barber_id = 'all' OR barber_id = $2)`,
        [serviceId, barberId]
      );
      if (!svcRows.length) {
        return NextResponse.json({ error: 'Обрану послугу не знайдено для цього майстра.' }, { status: 400 });
      }
      verifiedServiceId = Number(svcRows[0].id);
      serviceName = String(svcRows[0].name || 'Стрижка');
      servicePrice = String(svcRows[0].price || '');
      dur = Math.max(15, Math.min(240, Number(svcRows[0].duration) || 60));
    }

    // Єдина перевірка доступності: враховує вихідні, табель, точково закриті години та активні записи
    const dayState = await getBarberDayState(barberId, date, dur, { hidePastToday: true });
    if (!dayState.working) {
      return NextResponse.json({ error: 'Цього дня майстер не працює.' }, { status: 409 });
    }
    const targetSlot = dayState.availableSlots.find((s) => s.time === timeSlot);
    if (!targetSlot || !targetSlot.available) {
      return NextResponse.json(
        { error: 'Цей час або інтервал вже зайнято чи закрито для обраного майстра.' },
        { status: 409 }
      );
    }

    const ipCheckRes = await db.query(
      `SELECT count(*) as count FROM bookings WHERE ipAddress = $1 AND status = 'active' AND date >= $2`,
      [ipAddress, todayISO]
    );

    if (ipAddress !== 'unknown' && parseInt(ipCheckRes.rows[0].count, 10) >= 5) {
      return NextResponse.json(
        { error: 'Забагато активних записів із вашого пристрою. Скасуйте попередні.' },
        { status: 429 }
      );
    }

    const reqStartMins = timeSlot.split(':').map(Number)[0] * 60 + timeSlot.split(':').map(Number)[1];
    const reqEndMins = reqStartMins + dur;
    const endH = Math.floor(reqEndMins / 60);
    const endM = reqEndMins % 60;
    const endTimeStr = `${endH.toString().padStart(2, '0')}:${endM.toString().padStart(2, '0')}`;
    const branchId = await branchOfBarber(barberId);

    // Атомарна перевірка + вставка під advisory lock (захист від подвійного запису на один слот)
    const pgClient = await db.connect();
    let bookingId: number;
    try {
      await pgClient.query('BEGIN');
      await pgClient.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`booking:${barberId}:${date}`]);

      const { rows: overlapRows } = await pgClient.query(
        `SELECT timeSlot, duration FROM bookings
         WHERE barberId = $1 AND date = $2 AND status IN ('active', 'completed')`,
        [barberId, date]
      );
      const hasOverlap = overlapRows.some((b) => {
        const [bh, bm] = String(b.timeslot || '00:00').split(':').map(Number);
        const bStart = (bh || 0) * 60 + (bm || 0);
        const bEnd = bStart + (Number(b.duration) || 60);
        return reqStartMins < bEnd && reqEndMins > bStart;
      });
      if (hasOverlap) {
        await pgClient.query('ROLLBACK');
        return NextResponse.json(
          { error: 'Цей час щойно зайняли. Оберіть інший слот.' },
          { status: 409 }
        );
      }

      const insertRes = await pgClient.query(
        `INSERT INTO bookings (barberId, date, timeSlot, customerName, customerEmail, ipAddress, status, serviceId, serviceName, servicePrice, duration, endTime, guest_phone, branch_id)
         VALUES ($1, $2, $3, $4, $5, $6, 'active', $7, $8, $9, $10, $11, $12, $13) RETURNING id`,
        [
          barberId,
          date,
          timeSlot,
          customerName,
          customerEmail,
          ipAddress,
          verifiedServiceId,
          serviceName,
          servicePrice,
          dur,
          endTimeStr,
          client.phone || null,
          branchId,
        ]
      );
      bookingId = insertRes.rows[0].id;
      await pgClient.query('COMMIT');
    } catch (txErr) {
      await pgClient.query('ROLLBACK').catch(() => {});
      throw txErr;
    } finally {
      pgClient.release();
    }

    await upsertClient(customerEmail, customerName, client.phone || undefined).catch((e) =>
      console.error('CRM upsert failed:', e)
    );

    sendBookingConfirmation(bookingId).catch((e) => console.error('TG confirmation failed:', e));
    notifyNewBooking(bookingId).catch((e) => console.error('TG staff notification failed:', e));

    import('@/lib/push')
      .then(({ sendPushToAdmins }) => {
        sendPushToAdmins(
          {
            title: 'Новий запис',
            body: `${customerName} — ${date} о ${timeSlot}. Послуга: ${serviceName || 'Стрижка'}`,
            url: '/admin',
          },
          barberId
        );
      })
      .catch((e) => console.error('Failed to load push module:', e));

    return NextResponse.json({ success: true, bookingId });
  } catch (error) {
    console.error('Booking Error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

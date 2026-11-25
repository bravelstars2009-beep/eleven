import { NextResponse } from 'next/server';
import db from '@/lib/db';
import { addDays, format, isBefore, startOfToday, parse } from 'date-fns';
import { ensureSchema } from '@/lib/schema';
import { upsertClient } from '@/lib/crm';
import { sendBookingConfirmation, notifyNewBooking } from '@/lib/notifications';
import { branchOfBarber } from '@/lib/branches';
import { getBarberDayState, normalizeSlotTime, shiftDateISO } from '@/lib/slots';
import { salonNow } from '@/lib/clock';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const action = searchParams.get('action');

  if (action === 'slots') {
    const barberId = searchParams.get('barberId');
    const date = searchParams.get('date');
    const durationParam = searchParams.get('duration');
    const reqDuration = parseInt(durationParam || '60', 10) || 60;

    if (!barberId || !date) return NextResponse.json({ error: 'Missing params' }, { status: 400 });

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
    const email = searchParams.get('email');
    if (!email) return NextResponse.json({ error: 'Missing email' }, { status: 400 });
    const { rows } = await db.query(
      `SELECT id, barberId, date, timeSlot, serviceName, servicePrice, duration FROM bookings WHERE customerEmail = $1 AND status = 'active' ORDER BY date ASC, timeSlot ASC`,
      [email]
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
    const body = await request.json();
    const {
      barberId,
      date,
      timeSlot: rawTimeSlot,
      customerName,
      customerEmail,
      serviceId = null,
      serviceName = null,
      servicePrice = null,
      duration = 60,
    } = body;
    const timeSlot = normalizeSlotTime(rawTimeSlot);
    const ipAddress = request.headers.get('x-forwarded-for') || request.headers.get('x-real-ip') || 'unknown';

    if (!barberId || !date || !timeSlot || !customerName || !customerEmail) {
      return NextResponse.json({ error: 'Усі поля обовʼязкові' }, { status: 400 });
    }

    const targetDate = parse(date, 'yyyy-MM-dd', new Date());
    const today = startOfToday();
    const maxDate = addDays(today, 14);

    if (isBefore(targetDate, today)) {
      return NextResponse.json({ error: 'Неможливо записатися на минулу дату' }, { status: 400 });
    }
    if (targetDate > maxDate) {
      return NextResponse.json({ error: 'Запис відкрито лише на 14 днів уперед' }, { status: 400 });
    }

    const tgCheck = await db.query(`SELECT telegramId, phone FROM telegram_links WHERE email = $1`, [customerEmail]);
    if (tgCheck.rows.length === 0) {
      return NextResponse.json({ error: 'Будь ласка, підтвердіть акаунт через Telegram.' }, { status: 403 });
    }

    await ensureSchema();

    const blacklist = await db.query(`SELECT blacklisted FROM clients WHERE email = $1`, [customerEmail]);
    if (blacklist.rows[0]?.blacklisted) {
      return NextResponse.json(
        { error: 'Онлайн-запис для вашого акаунта закрито. Зателефонуйте, будь ласка, адміністратору.' },
        { status: 403 }
      );
    }

    const activeBookingsRes = await db.query(
      `SELECT count(*) as count FROM bookings WHERE customerEmail = $1 AND status = 'active' AND date >= $2`,
      [customerEmail, format(today, 'yyyy-MM-dd')]
    );

    if (parseInt(activeBookingsRes.rows[0].count, 10) >= 1) {
      return NextResponse.json(
        { error: 'У вас уже є 1 активний запис. Спочатку скасуйте його, щоб створити новий.' },
        { status: 403 }
      );
    }

    const dur = parseInt(String(duration), 10) || 60;

    // Єдина перевірка доступності: враховує вихідні, табель, точково закриті години та активні записи
    const dayState = await getBarberDayState(String(barberId), date, dur, { hidePastToday: true });
    if (!dayState.working) {
      return NextResponse.json({ error: 'Цього дня майстер не працює.' }, { status: 409 });
    }
    const targetSlot = dayState.availableSlots.find((s) => s.time === timeSlot);
    if (!targetSlot || !targetSlot.available) {
      return NextResponse.json({ error: 'Цей час або інтервал вже зайнято чи закрито для обраного майстра.' }, { status: 409 });
    }

    const ipCheckRes = await db.query(
      `SELECT count(*) as count FROM bookings WHERE ipAddress = $1 AND status = 'active' AND date >= $2`,
      [ipAddress, format(today, 'yyyy-MM-dd')]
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

    const insertRes = await db.query(
      `INSERT INTO bookings (barberId, date, timeSlot, customerName, customerEmail, ipAddress, status, serviceId, serviceName, servicePrice, duration, endTime, branch_id)
       VALUES ($1, $2, $3, $4, $5, $6, 'active', $7, $8, $9, $10, $11, $12) RETURNING id`,
      [
        barberId,
        date,
        timeSlot,
        customerName,
        customerEmail,
        ipAddress,
        serviceId,
        serviceName,
        servicePrice,
        dur,
        endTimeStr,
        await branchOfBarber(barberId),
      ]
    );

    const bookingId = insertRes.rows[0].id;

    // Картка клієнта в CRM
    await upsertClient(customerEmail, customerName, tgCheck.rows[0]?.phone).catch((e) =>
      console.error('CRM upsert failed:', e)
    );

    // Підтвердження клієнту в Telegram
    sendBookingConfirmation(bookingId).catch((e) => console.error('TG confirmation failed:', e));

    // Миттєве сповіщення майстру та адміністраторам у Telegram
    notifyNewBooking(bookingId).catch((e) => console.error('TG staff notification failed:', e));

    // Web Push адміністраторам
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

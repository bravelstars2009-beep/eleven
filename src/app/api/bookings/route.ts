import { NextResponse } from 'next/server';
import db from '@/lib/db';
import { addDays, format, isBefore, startOfToday, parse } from 'date-fns';
import { ensureSchema } from '@/lib/schema';
import { upsertClient } from '@/lib/crm';
import { sendBookingConfirmation } from '@/lib/notifications';
import { branchOfBarber } from '@/lib/branches';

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

    let customSlots: string[] = [];
    try {
      // First get barber-specific time_slots
      let barberRes = null;
      try {
        barberRes = await db.query(`SELECT time_slots FROM barbers WHERE id = $1`, [barberId]);
      } catch (err) {
        // time_slots column might not exist yet
      }
      
      let slotsStr = barberRes?.rows[0]?.time_slots;
      
      if (!slotsStr) {
        // Fallback to global settings
        const settingsRes = await db.query(`SELECT value FROM site_settings WHERE key = 'time_slots'`);
        slotsStr = settingsRes.rows[0]?.value;
      }
      
      if (slotsStr) {
        if (slotsStr.startsWith('{')) {
          try {
            const parsed = JSON.parse(slotsStr);
            const [year, month, day] = date.split('-');
            const dateObj = new Date(Number(year), Number(month) - 1, Number(day));
            const dayStr = dateObj.getDay().toString();
            customSlots = parsed[dayStr] || [];
          } catch(e) {}
        } else {
          customSlots = slotsStr.split(',').map((s: string) => s.trim()).filter(Boolean);
        }
      }
    } catch (err) {}

    // Табель перекриває загальні правила: якщо на цей день заданий рядок,
    // саме він вирішує, чи працює майстер і в які години
    let shift: { working: boolean; start?: string | null; end?: string | null } | null = null;
    try {
      await ensureSchema();
      const shiftRes = await db.query(
        `SELECT is_working, start_time, end_time FROM work_schedule WHERE barber_id = $1 AND date = $2`,
        [String(barberId), date]
      );
      if (shiftRes.rows.length) {
        shift = {
          working: shiftRes.rows[0].is_working !== false,
          start: shiftRes.rows[0].start_time,
          end: shiftRes.rows[0].end_time,
        };
      }
    } catch (err) {
      // табель ще не створений — працюємо за загальними правилами
    }

    if (shift && !shift.working) {
      return NextResponse.json({ availableSlots: [], dayOff: true });
    }

    // Отримуємо всі активні записи для цього майстра на цю дату
    const { rows } = await db.query(
      `SELECT timeSlot, duration, endTime FROM bookings WHERE barberId = $1 AND date = $2 AND status = 'active'`,
      [barberId, date]
    );

    const timeToMins = (t: string) => {
      const parts = t.split(':').map(Number);
      return (parts[0] || 0) * 60 + (parts[1] || 0);
    };

    const minsToTime = (m: number) => {
      const h = Math.floor(m / 60);
      const min = m % 60;
      return `${h.toString().padStart(2, '0')}:${min.toString().padStart(2, '0')}`;
    };

    // Будуємо зайняті інтервали [start, end)
    const bookedIntervals = rows.map(r => {
      const start = timeToMins(r.timeslot);
      const dur = r.duration ? parseInt(r.duration, 10) : 60;
      return { start, end: start + dur };
    });

    let allSlots: string[] = [];
    if (customSlots.length > 0) {
      allSlots = customSlots;
    } else {
      // Генеруємо слоти кожні 30 хвилин від 10:00 до 23:00
      let startHour = 10;
      let endHour = 23;
      for (let m = startHour * 60; m <= (endHour * 60) + 30; m += 30) {
        allSlots.push(minsToTime(m));
      }
    }

    // Межі зміни з табеля, якщо вони задані на цей день
    const shiftStart = shift?.start ? timeToMins(shift.start) : null;
    const shiftEnd = shift?.end ? timeToMins(shift.end) : null;

    const availableSlots = allSlots
      .filter(slot => {
        if (shiftStart === null || shiftEnd === null) return true;
        const start = timeToMins(slot);
        return start >= shiftStart && start + reqDuration <= shiftEnd;
      })
      .map(slot => {
        const slotStart = timeToMins(slot);
        const slotEnd = slotStart + reqDuration;

        // Перетин є, якщо slotStart < b.end && slotEnd > b.start
        const hasOverlap = bookedIntervals.some(b => {
          return slotStart < b.end && slotEnd > b.start;
        });

        return {
          time: slot,
          available: !hasOverlap
        };
      });

    return NextResponse.json({ availableSlots });
  }

  if (action === 'user_bookings') {
    const email = searchParams.get('email');
    if (!email) return NextResponse.json({ error: 'Missing email' }, { status: 400 });
    const { rows } = await db.query(
      `SELECT id, barberId, date, timeSlot, serviceName, servicePrice, duration FROM bookings WHERE customerEmail = $1 AND status = 'active' ORDER BY date ASC, timeSlot ASC`,
      [email]
    );
    
    const bookings = rows.map(r => ({
      id: r.id,
      barberId: r.barberid,
      date: r.date,
      timeSlot: r.timeslot,
      serviceName: r.servicename || 'Стрижка',
      servicePrice: r.serviceprice || '',
      duration: r.duration || 60
    }));
    
    return NextResponse.json({ bookings });
  }

  return NextResponse.json({ error: 'Invalid action' }, { status: 400 });
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { barberId, date, timeSlot, customerName, customerEmail, serviceId = null, serviceName = null, servicePrice = null, duration = 60 } = body;
    const ipAddress = request.headers.get('x-forwarded-for') || request.headers.get('x-real-ip') || 'unknown';

    if (!barberId || !date || !timeSlot || !customerName || !customerEmail) {
      return NextResponse.json({ error: 'All fields are required' }, { status: 400 });
    }

    const targetDate = parse(date, 'yyyy-MM-dd', new Date());
    const today = startOfToday();
    const maxDate = addDays(today, 14);

    if (isBefore(targetDate, today)) {
      return NextResponse.json({ error: 'Нельзя записаться на прошедшую дату' }, { status: 400 });
    }
    if (targetDate > maxDate) {
      return NextResponse.json({ error: 'Запись открыта только на 14 дней вперед' }, { status: 400 });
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

    const activeBookingsRes = await db.query(`SELECT count(*) as count FROM bookings WHERE customerEmail = $1 AND status = 'active' AND date >= $2`, [customerEmail, format(today, 'yyyy-MM-dd')]);
    
    if (parseInt(activeBookingsRes.rows[0].count, 10) >= 1) {
      return NextResponse.json({ error: 'У вас уже є 1 активний запис. Спочатку скасуйте його, щоб створити новий.' }, { status: 403 });
    }

    // Перевірка на перетин у часі для конкретного майстра (з урахуванням тривалості)
    const reqStartMins = timeSlot.split(':').map(Number)[0] * 60 + timeSlot.split(':').map(Number)[1];
    const reqEndMins = reqStartMins + (parseInt(duration, 10) || 60);

    const existRes = await db.query(
      `SELECT timeSlot, duration FROM bookings WHERE barberId = $1 AND date = $2 AND status = 'active'`,
      [barberId, date]
    );

    const hasConflict = existRes.rows.some(b => {
      const bStart = b.timeslot.split(':').map(Number)[0] * 60 + b.timeslot.split(':').map(Number)[1];
      const bEnd = bStart + (b.duration ? parseInt(b.duration, 10) : 60);
      return reqStartMins < bEnd && reqEndMins > bStart;
    });

    if (hasConflict) {
      return NextResponse.json({ error: 'Цей час або інтервал вже зайнято для обраного майстра.' }, { status: 409 });
    }

    const ipCheckRes = await db.query(`SELECT count(*) as count FROM bookings WHERE ipAddress = $1 AND status = 'active' AND date >= $2`, [ipAddress, format(today, 'yyyy-MM-dd')]);
    
    if (ipAddress !== 'unknown' && parseInt(ipCheckRes.rows[0].count, 10) >= 5) {
      return NextResponse.json({ error: 'Слишком много активных записей с вашего устройства. Пожалуйста, отмените предыдущие.' }, { status: 429 });
    }

    const endTimeMins = reqEndMins;
    const endH = Math.floor(endTimeMins / 60);
    const endM = endTimeMins % 60;
    const endTimeStr = `${endH.toString().padStart(2, '0')}:${endM.toString().padStart(2, '0')}`;

    const insertRes = await db.query(
      `INSERT INTO bookings (barberId, date, timeSlot, customerName, customerEmail, ipAddress, status, serviceId, serviceName, servicePrice, duration, endTime, branch_id) VALUES ($1, $2, $3, $4, $5, $6, 'active', $7, $8, $9, $10, $11, $12) RETURNING id`,
      [barberId, date, timeSlot, customerName, customerEmail, ipAddress, serviceId, serviceName, servicePrice, duration, endTimeStr, await branchOfBarber(barberId)]
    );

    const bookingId = insertRes.rows[0].id;

    // Картка клієнта в CRM
    await upsertClient(customerEmail, customerName, tgCheck.rows[0]?.phone).catch((e) =>
      console.error('CRM upsert failed:', e)
    );

    // Підтвердження клієнту в Telegram
    sendBookingConfirmation(bookingId).catch((e) => console.error('TG confirmation failed:', e));

    // Web Push адміністраторам
    import('@/lib/push').then(({ sendPushToAdmins }) => {
      sendPushToAdmins({
        title: 'Новий запис',
        body: `${customerName} — ${date} о ${timeSlot}. Послуга: ${serviceName || 'Стрижка'}`,
        url: '/admin'
      }, barberId);
    }).catch(e => console.error("Failed to load push module:", e));

    return NextResponse.json({ success: true, bookingId });
  } catch (error) {
    console.error('Booking Error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}


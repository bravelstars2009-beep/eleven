import crypto from 'crypto';
import { NextResponse } from 'next/server';
import pool from '@/lib/db';
import { ensureSchema } from '@/lib/schema';
import { getBarberDayState, normalizeSlotTime, shiftDateISO } from '@/lib/slots';
import { BOT_USERNAME } from '@/lib/telegram';
import { salonNow } from '@/lib/clock';
import { getCurrentClient } from '@/lib/client-session';

export const dynamic = 'force-dynamic';

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const SLOT_TIME_RE = /^\d{2}:\d{2}$/;

/**
 * Створює короткоживучу чернетку запису (15 хв) для підтвердження в 1 клік через Telegram.
 * Жодного сміття в основній БД: якщо клієнт не натисне Start у боті, чернетка видалиться сама.
 */
export async function POST(request: Request) {
  try {
    await ensureSchema();

    // Автоматично чистимо прострочені чернетки
    await pool.query(`DELETE FROM pending_bookings WHERE expires_at < NOW()`).catch(() => {});

    const ipAddress =
      request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
      request.headers.get('x-real-ip') ||
      'unknown';

    // Захист від спаму чернетками: максимум 8 активних спроб за 15 хв з одного IP
    if (ipAddress !== 'unknown') {
      const { rows: ipCnt } = await pool.query(
        `SELECT count(*)::int AS n FROM pending_bookings WHERE ip_address = $1 AND expires_at > NOW()`,
        [ipAddress]
      );
      if ((ipCnt[0]?.n || 0) >= 8) {
        return NextResponse.json(
          { error: 'Забагато спроб запису. Зачекайте кілька хвилин або підтвердіть попередній запит у Telegram.' },
          { status: 429 }
        );
      }
    }

    const body = await request.json();
    const barberId = String(body?.barberId || '').trim();
    const date = String(body?.date || '').trim();
    const timeSlot = normalizeSlotTime(body?.timeSlot);
    const serviceId = body?.serviceId ? Number(body.serviceId) : null;

    if (!barberId || !ISO_DATE_RE.test(date) || !SLOT_TIME_RE.test(timeSlot)) {
      return NextResponse.json({ error: 'Оберіть майстра, дату та час.' }, { status: 400 });
    }

    const todayISO = salonNow().date;
    const maxDateISO = shiftDateISO(todayISO, 14);
    if (date < todayISO || date > maxDateISO) {
      return NextResponse.json({ error: 'Оберіть дату в межах найближчих 14 днів.' }, { status: 400 });
    }

    // Реальну послугу, ціну й тривалість беремо виключно з БД
    let serviceName = 'Стрижка';
    let servicePrice = '';
    let duration = 60;
    let verifiedServiceId: number | null = null;

    if (serviceId && Number.isInteger(serviceId)) {
      const { rows: svcRows } = await pool.query(
        `SELECT id, name, price, duration FROM services
         WHERE id = $1 AND (barber_id = 'all' OR barber_id = $2)`,
        [serviceId, barberId]
      );
      if (!svcRows.length) {
        return NextResponse.json({ error: 'Послугу не знайдено для обраного майстра.' }, { status: 400 });
      }
      verifiedServiceId = Number(svcRows[0].id);
      serviceName = String(svcRows[0].name || 'Стрижка');
      servicePrice = String(svcRows[0].price || '');
      duration = Math.max(15, Math.min(240, Number(svcRows[0].duration) || 60));
    }

    const dayState = await getBarberDayState(barberId, date, duration, { hidePastToday: true });
    if (!dayState.working) {
      return NextResponse.json({ error: 'Цього дня майстер не працює.' }, { status: 409 });
    }
    const slotCell = dayState.availableSlots.find((s) => s.time === timeSlot);
    if (!slotCell || !slotCell.available) {
      return NextResponse.json({ error: 'Цей час вже зайнято або закрито. Оберіть інший.' }, { status: 409 });
    }

    // Якщо користувач вже увійшов через Google, але ще не прив'язав Telegram —
    // збережемо його Google email у чернетці, щоб бот одразу прив'язав їх разом.
    const existingClient = await getCurrentClient().catch(() => null);
    const prefillEmail = existingClient?.authType === 'google' ? existingClient.email : null;
    const prefillName = existingClient?.authType === 'google' ? existingClient.name : null;

    const token = crypto.randomBytes(16).toString('hex');
    await pool.query(
      `INSERT INTO pending_bookings
         (token, barber_id, date, time_slot, service_id, service_name, service_price, duration, ip_address, customer_email, customer_name, status, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'pending', NOW() + INTERVAL '15 minutes')`,
      [token, barberId, date, timeSlot, verifiedServiceId, serviceName, servicePrice, duration, ipAddress, prefillEmail, prefillName]
    );

    return NextResponse.json({
      token,
      botUrl: `https://t.me/${BOT_USERNAME}?start=book_${token}`,
      barberName: dayState.barberName,
      serviceName,
      servicePrice,
      duration,
      date,
      timeSlot,
    });
  } catch (err) {
    console.error('tg-start error:', err);
    return NextResponse.json({ error: 'Не вдалося підготувати запис' }, { status: 500 });
  }
}

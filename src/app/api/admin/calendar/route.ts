import { NextRequest, NextResponse } from 'next/server';
import pool from '@/lib/db';
import { ensureSchema } from '@/lib/schema';
import { currentStaff } from '@/lib/auth';
import { can } from '@/lib/roles';
import { salonNow } from '@/lib/clock';
import { branchOfBarber } from '@/lib/branches';
import { upsertClient } from '@/lib/crm';
import { notifyNewBooking, notifyBookingCancelled } from '@/lib/notifications';
import { notifyClient, escapeHtml } from '@/lib/telegram';
import {
  getBarberDayState,
  getBarberMonthSummary,
  minsToTime,
  normalizePhoneDigits,
  normalizeSlotTime,
  timeToMins,
  toggleDateDayOff,
  toggleDateSlot,
} from '@/lib/slots';

export const dynamic = 'force-dynamic';

/** Перевіряє, чи має поточний співробітник право переглядати/редагувати календар обраного майстра. */
function resolveTargetBarberId(staff: NonNullable<Awaited<ReturnType<typeof currentStaff>>>, requestedId: string | null) {
  const canManageAll = can(staff.role, 'bookings.manage') || can(staff.role, 'catalog.manage');
  if (canManageAll) {
    return { allowed: true, canManageAll: true, barberId: requestedId };
  }
  if (staff.role === 'master' && staff.barberId) {
    // Майстер працює виключно зі своїм календарем
    return { allowed: true, canManageAll: false, barberId: String(staff.barberId) };
  }
  return { allowed: false, canManageAll: false, barberId: null };
}

export async function GET(req: NextRequest) {
  const staff = await currentStaff();
  if (!staff) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    await ensureSchema();
    const sp = new URL(req.url).searchParams;
    const access = resolveTargetBarberId(staff, sp.get('barberId'));
    if (!access.allowed) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

    const { date: today, time: nowTime } = salonNow();

    const barbersRes = access.canManageAll
      ? await pool.query(`SELECT id, name, title, image_base64, telegram_id FROM barbers ORDER BY id ASC`)
      : await pool.query(`SELECT id, name, title, image_base64, telegram_id FROM barbers WHERE id::text = $1`, [
          access.barberId,
        ]);

    const barbers = barbersRes.rows.map((b) => ({
      id: String(b.id),
      name: b.name,
      title: b.title,
      image: b.image_base64 || null,
      telegramLinked: !!b.telegram_id,
    }));

    const selectedBarberId =
      access.barberId && barbers.some((b) => b.id === String(access.barberId))
        ? String(access.barberId)
        : barbers[0]?.id || null;

    const date = sp.get('date') || today;
    const month = sp.get('month') || date.slice(0, 7);

    if (!selectedBarberId) {
      return NextResponse.json({
        today,
        nowTime,
        month,
        date,
        barbers: [],
        services: [],
        monthDays: [],
        day: null,
        canSwitchBarber: access.canManageAll,
      });
    }

    const [monthDays, day, servicesRes] = await Promise.all([
      getBarberMonthSummary(selectedBarberId, month),
      getBarberDayState(selectedBarberId, date, 30),
      pool.query(
        `SELECT id, name, price, duration, category FROM services
         WHERE barber_id = 'all' OR barber_id = $1 ORDER BY id ASC`,
        [selectedBarberId]
      ),
    ]);

    return NextResponse.json({
      today,
      nowTime,
      month,
      date,
      barberId: selectedBarberId,
      canSwitchBarber: access.canManageAll,
      barbers,
      services: servicesRes.rows,
      monthDays,
      day,
    });
  } catch (err) {
    console.error('Calendar GET error:', err);
    return NextResponse.json({ error: 'Не вдалося завантажити календар' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const staff = await currentStaff();
  if (!staff) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    await ensureSchema();
    const body = await req.json();
    const action = String(body.action || '');
    const access = resolveTargetBarberId(staff, body.barberId ? String(body.barberId) : null);
    if (!access.allowed || !access.barberId) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const barberId = access.barberId;
    const date = String(body.date || salonNow().date);
    const month = String(body.month || date.slice(0, 7));

    let feedback = '';

    if (action === 'toggle_slot') {
      const timeSlot = normalizeSlotTime(body.timeSlot);
      if (!timeSlot) return NextResponse.json({ error: 'Не вказано час' }, { status: 400 });
      const res = await toggleDateSlot({
        barberId,
        date,
        timeSlot,
        duration: Number(body.duration) || 30,
        reason: body.reason || 'Закрито вручну',
        author: staff.email,
      });
      feedback =
        res.action === 'blocked'
          ? `Годину ${res.timeSlot} закрито лише на ${date}`
          : res.action === 'unblocked'
          ? `Годину ${res.timeSlot} знову відкрито на ${date}`
          : res.action === 'opened'
          ? `Додаткову годину ${res.timeSlot} відкрито на ${date}`
          : `Додаткову годину ${res.timeSlot} прибрано`;
    } else if (action === 'block_range') {
      const slots: string[] = Array.isArray(body.slots) ? body.slots : [];
      const reason = String(body.reason || 'Закрито вручну').trim();
      for (const raw of slots) {
        const ts = normalizeSlotTime(raw);
        if (!ts) continue;
        await pool.query(
          `INSERT INTO blocked_slots (barber_id, date, time_slot, duration, kind, reason, author)
           VALUES ($1, $2, $3, 30, 'block', $4, $5)
           ON CONFLICT (barber_id, date, time_slot) DO UPDATE SET kind = 'block', reason = EXCLUDED.reason, author = EXCLUDED.author`,
          [barberId, date, ts, reason, staff.email]
        );
      }
      feedback = `Закрито годин: ${slots.length} на ${date}`;
    } else if (action === 'clear_blocks') {
      await pool.query(`DELETE FROM blocked_slots WHERE barber_id = $1 AND date = $2`, [barberId, date]);
      feedback = `Усі ручні блокування на ${date} знято`;
    } else if (action === 'toggle_day_off') {
      const res = await toggleDateDayOff({
        barberId,
        date,
        working: typeof body.working === 'boolean' ? body.working : undefined,
        note: body.note,
        author: staff.email,
      });
      feedback = res.working ? `День ${date} відкрито для запису` : `День ${date} позначено як вихідний`;
    } else if (action === 'phone_booking') {
      const timeSlot = normalizeSlotTime(body.timeSlot);
      if (!timeSlot) return NextResponse.json({ error: 'Оберіть час запису' }, { status: 400 });

      const duration = Math.max(15, Math.min(240, Number(body.duration) || 60));
      const startMins = timeToMins(timeSlot);
      const endMins = startMins + duration;
      const endTime = minsToTime(endMins);

      // Перевіряємо перетин із уже активними записами
      const { rows: existing } = await pool.query(
        `SELECT id, timeSlot, duration FROM bookings WHERE barberId = $1 AND date = $2 AND status = 'active'`,
        [barberId, date]
      );
      const conflict = existing.find((b) => {
        const bStart = timeToMins(b.timeslot);
        const bEnd = bStart + (Number(b.duration) || 60);
        return startMins < bEnd && endMins > bStart;
      });
      if (conflict) {
        return NextResponse.json(
          { error: `На цей час вже є активний запис о ${conflict.timeslot}` },
          { status: 409 }
        );
      }

      const rawPhone = String(body.customerPhone || '').trim();
      const digits = normalizePhoneDigits(rawPhone);
      const customerName = String(body.customerName || '').trim() || 'Запис по телефону';
      const customerEmail = digits.length >= 9 ? `${digits}@phone.local` : `phone-${Date.now()}@phone.local`;
      const serviceName = String(body.serviceName || '').trim() || 'Запис по телефону';
      const servicePrice = String(body.servicePrice || '').trim();
      const serviceId = body.serviceId ? Number(body.serviceId) : null;
      const note = String(body.note || '').trim() || null;

      // Прибираємо ручний блок із зайнятого слота, якщо він там був
      await pool.query(
        `DELETE FROM blocked_slots WHERE barber_id = $1 AND date = $2 AND time_slot = $3`,
        [barberId, date, timeSlot]
      );

      const { rows: inserted } = await pool.query(
        `INSERT INTO bookings
           (barberId, date, timeSlot, customerName, customerEmail, ipAddress, status,
            serviceId, serviceName, servicePrice, duration, endTime, source, guest_phone, admin_note, branch_id)
         VALUES ($1, $2, $3, $4, $5, 'staff', 'active', $6, $7, $8, $9, $10, 'phone', $11, $12, $13)
         RETURNING id`,
        [
          barberId,
          date,
          timeSlot,
          customerName,
          customerEmail,
          serviceId,
          serviceName,
          servicePrice,
          duration,
          endTime,
          digits.length >= 9 ? `+${digits}` : rawPhone || null,
          note,
          await branchOfBarber(barberId),
        ]
      );

      if (digits.length >= 9) {
        await upsertClient(customerEmail, customerName, `+${digits}`).catch(() => {});
      }

      notifyNewBooking(Number(inserted[0].id)).catch(() => {});
      feedback = `Запис по телефону на ${timeSlot} додано`;
    } else if (action === 'booking_status') {
      const bookingId = Number(body.bookingId);
      const nextStatus = String(body.status || '');
      if (!bookingId || !['cancelled', 'no_show'].includes(nextStatus)) {
        return NextResponse.json({ error: 'Неприпустима дія' }, { status: 400 });
      }

      const { rows } = await pool.query(
        `SELECT id, barberId, date, timeSlot, serviceName, customerEmail, status FROM bookings WHERE id = $1`,
        [bookingId]
      );
      const bk = rows[0];
      if (!bk) return NextResponse.json({ error: 'Запис не знайдено' }, { status: 404 });
      if (!access.canManageAll && String(bk.barberid) !== barberId) {
        return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
      }

      await pool.query(`UPDATE bookings SET status = $1 WHERE id = $2`, [nextStatus, bookingId]);

      if (nextStatus === 'cancelled' && bk.status === 'active') {
        const who = staff.role === 'master' ? 'Майстер' : 'Адміністратор';
        await Promise.all([
          notifyClient(
            bk.customeremail,
            `<b>Ваш візит скасовано</b>\n\n${escapeHtml(bk.date)} о ${escapeHtml(bk.timeslot)}\n` +
              `${escapeHtml(bk.servicename || 'Послуга')}\n\nЯкщо це помилка — зателефонуйте нам або запишіться знову на сайті.`
          ).catch(() => {}),
          notifyBookingCancelled(bookingId, { cancelledBy: who }).catch(() => {}),
        ]);
      }
      feedback = nextStatus === 'cancelled' ? `Запис #${bookingId} скасовано` : `Запис #${bookingId}: неявка`;
    } else {
      return NextResponse.json({ error: 'Невідома дія' }, { status: 400 });
    }

    const [monthDays, day] = await Promise.all([
      getBarberMonthSummary(barberId, month),
      getBarberDayState(barberId, date, 30),
    ]);

    return NextResponse.json({ success: true, feedback, monthDays, day });
  } catch (err) {
    console.error('Calendar POST error:', err);
    return NextResponse.json({ error: 'Помилка збереження календаря' }, { status: 500 });
  }
}

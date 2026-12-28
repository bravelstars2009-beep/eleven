import pool from './db';
import { ensureSchema } from './schema';
import { salonNow } from './clock';

export const WEEKDAYS_UK = ['Неділя', 'Понеділок', 'Вівторок', 'Середа', 'Четвер', "П'ятниця", 'Субота'];
export const WEEKDAYS_SHORT_UK = ['Нд', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];
export const MONTHS_UK = [
  'Січень', 'Лютий', 'Березень', 'Квітень', 'Травень', 'Червень',
  'Липень', 'Серпень', 'Вересень', 'Жовтень', 'Листопад', 'Грудень',
];
export const MONTHS_GEN_UK = [
  'січня', 'лютого', 'березня', 'квітня', 'травня', 'червня',
  'липня', 'серпня', 'вересня', 'жовтня', 'листопада', 'грудня',
];

/** Стандартна сітка годин салону: кожні 30 хв з 10:00 до 23:30 */
export const ALL_DAY_SLOTS: string[] = [];
for (let h = 10; h <= 23; h++) {
  ALL_DAY_SLOTS.push(`${String(h).padStart(2, '0')}:00`, `${String(h).padStart(2, '0')}:30`);
}

export function timeToMins(t: string): number {
  const [h, m] = String(t || '00:00').split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

export function minsToTime(m: number): string {
  const h = Math.floor(m / 60);
  const min = m % 60;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

export function normalizeSlotTime(t: string): string {
  const [h, m] = String(t || '').trim().split(':').map(Number);
  if (Number.isNaN(h)) return t.trim();
  return `${String(h).padStart(2, '0')}:${String(m || 0).padStart(2, '0')}`;
}

/** Приводить номер телефону до цифр (для українських номерів -> 380XXXXXXXXX). */
export function normalizePhoneDigits(raw: string | null | undefined): string {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length === 12 && digits.startsWith('380')) return digits;
  if (digits.length === 10 && digits.startsWith('0')) return `38${digits}`;
  if (digits.length === 9) return `380${digits}`;
  return digits;
}

export function normalizeUsername(raw: string | null | undefined): string {
  return String(raw || '').trim().replace(/^@+/, '').toLowerCase();
}

export function weekdayIndex(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, (m || 1) - 1, d || 1, 12, 0, 0)).getUTCDay();
}

export function formatHumanDateUK(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  const wd = WEEKDAYS_UK[weekdayIndex(date)];
  return `${wd}, ${d} ${MONTHS_GEN_UK[(m || 1) - 1] || ''} ${y}`;
}

export function formatShortDateUK(date: string): string {
  const [, m, d] = date.split('-').map(Number);
  const wd = WEEKDAYS_SHORT_UK[weekdayIndex(date)];
  return `${wd}, ${d} ${MONTHS_GEN_UK[(m || 1) - 1]?.slice(0, 3) || ''}`;
}

export function shiftDateISO(date: string, deltaDays: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, d + deltaDays, 12, 0, 0));
  return dt.toISOString().slice(0, 10);
}

export function daysOfMonth(month: string): string[] {
  const [y, m] = month.split('-').map(Number);
  const total = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return Array.from({ length: total }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`);
}

function normDayName(s: string): string {
  return s.toLowerCase().replace(/['ʼ’`]/g, '').trim();
}

/** Витягує відкриті за тижневим шаблоном слоти для конкретного дня тижня (0..6). */
export function parseTemplateSlots(
  barberSlotsStr: string | null | undefined,
  globalSlotsStr: string | null | undefined,
  dayOfWeek: number
): string[] {
  const raw = barberSlotsStr && String(barberSlotsStr).trim() ? String(barberSlotsStr).trim() : String(globalSlotsStr || '').trim();
  if (!raw) return [...ALL_DAY_SLOTS];

  if (raw.startsWith('{')) {
    try {
      const parsed = JSON.parse(raw);
      const daySlots = parsed[String(dayOfWeek)];
      if (Array.isArray(daySlots)) {
        return [...new Set(daySlots.map((s: string) => normalizeSlotTime(s)).filter(Boolean))].sort(
          (a, b) => timeToMins(a) - timeToMins(b)
        );
      }
      return [];
    } catch {
      return [...ALL_DAY_SLOTS];
    }
  }

  const list = raw
    .split(',')
    .map((s) => normalizeSlotTime(s))
    .filter(Boolean);
  return list.length ? [...new Set(list)].sort((a, b) => timeToMins(a) - timeToMins(b)) : [...ALL_DAY_SLOTS];
}

export interface CalendarBookingItem {
  id: number;
  barberId: string;
  date: string;
  timeSlot: string;
  endTime: string;
  duration: number;
  customerName: string;
  customerEmail: string;
  customerPhone: string | null;
  serviceId: number | null;
  serviceName: string;
  servicePrice: string;
  status: string;
  source: string;
  adminNote: string | null;
}

export interface BlockedSlotItem {
  id: number;
  barberId: string;
  date: string;
  timeSlot: string;
  duration: number;
  kind: 'block' | 'open';
  reason: string;
  author: string | null;
}

export interface DaySlotCell {
  time: string;
  inTemplate: boolean;
  status: 'free' | 'booked' | 'blocked' | 'outside' | 'day_off';
  availableForClient: boolean;
  booking?: CalendarBookingItem | null;
  block?: BlockedSlotItem | null;
}

export interface BarberDayState {
  barberId: string;
  barberName: string;
  barberTitle: string;
  date: string;
  weekday: string;
  working: boolean;
  customShift: boolean;
  dayOffReason: string | null;
  shiftStart: string | null;
  shiftEnd: string | null;
  shiftNote: string;
  bookings: CalendarBookingItem[];
  blockedSlots: BlockedSlotItem[];
  slots: DaySlotCell[];
  availableSlots: { time: string; available: boolean }[];
}

/**
 * Єдине джерело правди для доступності годин майстра на конкретну дату.
 * Враховує: глобальні вихідні, регулярні вихідні майстра, тижневі слоти,
 * табель (work_schedule), точкові блокування/відкриття (blocked_slots) та активні записи.
 */
export async function getBarberDayState(
  barberId: string,
  date: string,
  reqDuration = 60,
  options?: { hidePastToday?: boolean }
): Promise<BarberDayState> {
  await ensureSchema();

  const [barberRes, settingsRes, shiftRes, blockedRes, bookingsRes] = await Promise.all([
    pool.query(`SELECT id, name, title, days_off, time_slots FROM barbers WHERE id::text = $1`, [String(barberId)]),
    pool.query(`SELECT key, value FROM site_settings WHERE key IN ('time_slots', 'days_off')`),
    pool.query(
      `SELECT is_working, start_time, end_time, note FROM work_schedule WHERE barber_id = $1 AND date = $2`,
      [String(barberId), date]
    ),
    pool.query(
      `SELECT id, barber_id, date, time_slot, duration, kind, reason, author
       FROM blocked_slots WHERE barber_id = $1 AND date = $2 ORDER BY time_slot ASC`,
      [String(barberId), date]
    ),
    pool.query(
      `SELECT b.id, b.barberId, b.date, b.timeSlot, b.endTime, b.duration,
              b.customerName, b.customerEmail, COALESCE(t.phone, b.guest_phone) AS customer_phone,
              b.serviceId, b.serviceName, b.servicePrice, b.status, COALESCE(b.source, 'site') AS source,
              b.admin_note
       FROM bookings b
       LEFT JOIN telegram_links t ON t.email = b.customerEmail
       WHERE b.barberId = $1 AND b.date = $2 AND b.status IN ('active', 'completed')
       ORDER BY b.timeSlot ASC, b.id ASC`,
      [String(barberId), date]
    ),
  ]);

  const barber = barberRes.rows[0] || { id: barberId, name: `Майстер #${barberId}`, title: '', days_off: '', time_slots: '' };
  const settingsMap: Record<string, string> = {};
  for (const r of settingsRes.rows) settingsMap[r.key] = r.value;

  const wdIdx = weekdayIndex(date);
  const weekday = WEEKDAYS_UK[wdIdx];
  const globalDaysOff = String(settingsMap.days_off || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const barberDaysOff = String(barber.days_off || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const isGlobalOff = globalDaysOff.includes(date);
  const isRuleOff =
    barberDaysOff.includes(date) ||
    barberDaysOff.some((d) => normDayName(d) === normDayName(weekday));

  const shiftRow = shiftRes.rows[0] || null;
  const customShift = !!shiftRow;

  // Табель (work_schedule) перекриває регулярний вихідний, але глобальний вихідний салону діє, якщо зміну не відкрито вручну
  let working = true;
  let dayOffReason: string | null = null;
  if (shiftRow) {
    working = shiftRow.is_working !== false;
    if (!working) dayOffReason = shiftRow.note || 'Вихідний на цю дату';
  } else if (isGlobalOff) {
    working = false;
    dayOffReason = 'Вихідний день салону';
  } else if (isRuleOff) {
    working = false;
    dayOffReason = 'Регулярний вихідний майстра';
  }

  const blockedSlots: BlockedSlotItem[] = blockedRes.rows.map((r) => ({
    id: r.id,
    barberId: String(r.barber_id),
    date: r.date,
    timeSlot: normalizeSlotTime(r.time_slot),
    duration: Number(r.duration) || 30,
    kind: r.kind === 'open' ? 'open' : 'block',
    reason: r.reason || 'Закрито майстром',
    author: r.author || null,
  }));

  const blockByTime = new Map(blockedSlots.map((b) => [b.timeSlot, b]));

  const bookings: CalendarBookingItem[] = bookingsRes.rows.map((r) => {
    const start = normalizeSlotTime(r.timeslot);
    const dur = Number(r.duration) || 60;
    const end = r.endtime ? normalizeSlotTime(r.endtime) : minsToTime(timeToMins(start) + dur);
    return {
      id: Number(r.id),
      barberId: String(r.barberid),
      date: r.date,
      timeSlot: start,
      endTime: end,
      duration: dur,
      customerName: r.customername || 'Клієнт',
      customerEmail: r.customeremail || '',
      customerPhone: r.customer_phone || null,
      serviceId: r.serviceid ? Number(r.serviceid) : null,
      serviceName: r.servicename || 'Стрижка',
      servicePrice: r.serviceprice || '',
      status: r.status || 'active',
      source: r.source || 'site',
      adminNote: r.admin_note || null,
    };
  });

  const occupiedBookings = bookings.filter((b) => b.status === 'active' || b.status === 'completed');
  const bookedIntervals = occupiedBookings.map((b) => ({
    start: timeToMins(b.timeSlot),
    end: timeToMins(b.timeSlot) + b.duration,
    booking: b,
  }));

  const blockedIntervals = blockedSlots
    .filter((b) => b.kind === 'block')
    .map((b) => ({
      start: timeToMins(b.timeSlot),
      end: timeToMins(b.timeSlot) + b.duration,
      block: b,
    }));

  // Базовий шаблон робочих годин на цей день тижня
  const templateList = parseTemplateSlots(barber.time_slots, settingsMap.time_slots, wdIdx);
  const templateSet = new Set(templateList);

  const shiftStart = shiftRow?.start_time ? normalizeSlotTime(shiftRow.start_time) : null;
  const shiftEnd = shiftRow?.end_time ? normalizeSlotTime(shiftRow.end_time) : null;
  const shiftStartMins = shiftStart ? timeToMins(shiftStart) : null;
  const shiftEndMins = shiftEnd ? timeToMins(shiftEnd) : null;

  // Об'єднуємо стандартну сітку (10:00..23:30) з будь-якими нестандартними годинами
  const unionTimes = new Set<string>(ALL_DAY_SLOTS);
  templateList.forEach((t) => unionTimes.add(t));
  blockedSlots.forEach((b) => unionTimes.add(b.timeSlot));
  bookings.forEach((b) => unionTimes.add(b.timeSlot));
  const sortedGrid = [...unionTimes].sort((a, b) => timeToMins(a) - timeToMins(b));

  const now = salonNow();
  const isToday = date === now.date;
  const nowMins = timeToMins(now.time);

  const slots: DaySlotCell[] = sortedGrid.map((time) => {
    const start = timeToMins(time);
    const slotEnd30 = start + 30;
    const reqEnd = start + reqDuration;

    const exactBlock = blockByTime.get(time) || null;
    const manuallyOpened = exactBlock?.kind === 'open';
    const manuallyBlocked = exactBlock?.kind === 'block';

    // Чи входить слот у робочий графік цього дня
    let inTemplate = templateSet.has(time);
    if (shiftStartMins !== null && shiftEndMins !== null) {
      inTemplate = start >= shiftStartMins && start < shiftEndMins;
    }
    const effectivelyOpenInSchedule = working && (inTemplate || manuallyOpened);

    // Знаходимо запис, який покриває цей 30-хв слот
    const coveringBooking =
      bookedIntervals.find((iv) => start >= iv.start && start < iv.end)?.booking || null;

    // Знаходимо блокування, яке покриває цей 30-хв слот
    const coveringBlock =
      manuallyBlocked
        ? exactBlock
        : blockedIntervals.find((iv) => start < iv.end && slotEnd30 > iv.start)?.block || null;

    let status: DaySlotCell['status'];
    if (coveringBooking) {
      status = 'booked';
    } else if (coveringBlock) {
      status = 'blocked';
    } else if (!working) {
      status = 'day_off';
    } else if (!effectivelyOpenInSchedule) {
      status = 'outside';
    } else {
      status = 'free';
    }

    // Доступність для запису клієнта (з урахуванням повної тривалості reqDuration)
    let availableForClient = false;
    if (working && effectivelyOpenInSchedule) {
      const fitsShift = shiftEndMins === null || reqEnd <= shiftEndMins;
      const notPast = !options?.hidePastToday || !isToday || start > nowMins;
      const overlapsBooking = bookedIntervals.some((iv) => start < iv.end && reqEnd > iv.start);
      const overlapsBlock = blockedIntervals.some((iv) => start < iv.end && reqEnd > iv.start);
      availableForClient = fitsShift && notPast && !overlapsBooking && !overlapsBlock;
    }

    return {
      time,
      inTemplate: effectivelyOpenInSchedule,
      status,
      availableForClient,
      booking: coveringBooking,
      block: coveringBlock || (manuallyOpened ? exactBlock : null),
    };
  });

  // Для клієнтської форми показуємо робочі слоти дня (якщо день робочий)
  const availableSlots = working
    ? slots
        .filter((s) => s.inTemplate)
        .map((s) => ({
          time: s.time,
          available: s.availableForClient,
        }))
    : [];

  return {
    barberId: String(barber.id),
    barberName: barber.name,
    barberTitle: barber.title || '',
    date,
    weekday,
    working,
    customShift,
    dayOffReason,
    shiftStart,
    shiftEnd,
    shiftNote: shiftRow?.note || '',
    bookings,
    blockedSlots,
    slots,
    availableSlots,
  };
}

export interface MonthDaySummary {
  date: string;
  day: number;
  weekdayIndex: number;
  working: boolean;
  customShift: boolean;
  bookingsCount: number;
  phoneBookingsCount: number;
  blockedCount: number;
}

/** Зведення по кожному дню місяця для календаря в адмінці, кабінеті майстра та Telegram-боті. */
export async function getBarberMonthSummary(barberId: string, month: string): Promise<MonthDaySummary[]> {
  await ensureSchema();
  const days = daysOfMonth(month);
  const from = days[0];
  const to = days[days.length - 1];

  const [barberRes, settingsRes, shiftsRes, bookingsRes, blockedRes] = await Promise.all([
    pool.query(`SELECT days_off FROM barbers WHERE id::text = $1`, [String(barberId)]),
    pool.query(`SELECT value FROM site_settings WHERE key = 'days_off'`),
    pool.query(
      `SELECT date, is_working FROM work_schedule WHERE barber_id = $1 AND date >= $2 AND date <= $3`,
      [String(barberId), from, to]
    ),
    pool.query(
      `SELECT date,
              COUNT(*) FILTER (WHERE status = 'active')::int AS active_cnt,
              COUNT(*) FILTER (WHERE status = 'active' AND source = 'phone')::int AS phone_cnt
       FROM bookings
       WHERE barberId = $1 AND date >= $2 AND date <= $3
       GROUP BY date`,
      [String(barberId), from, to]
    ),
    pool.query(
      `SELECT date, COUNT(*) FILTER (WHERE kind = 'block')::int AS blocked_cnt
       FROM blocked_slots
       WHERE barber_id = $1 AND date >= $2 AND date <= $3
       GROUP BY date`,
      [String(barberId), from, to]
    ),
  ]);

  const barberDaysOff = String(barberRes.rows[0]?.days_off || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const globalDaysOff = String(settingsRes.rows[0]?.value || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const shiftMap = new Map(shiftsRes.rows.map((r) => [r.date, r]));
  const bookingMap = new Map(bookingsRes.rows.map((r) => [r.date, r]));
  const blockMap = new Map(blockedRes.rows.map((r) => [r.date, Number(r.blocked_cnt) || 0]));

  return days.map((date) => {
    const wdIdx = weekdayIndex(date);
    const weekday = WEEKDAYS_UK[wdIdx];
    const shift = shiftMap.get(date);
    const isGlobalOff = globalDaysOff.includes(date);
    const isRuleOff =
      barberDaysOff.includes(date) ||
      barberDaysOff.some((d) => normDayName(d) === normDayName(weekday));

    const working = shift ? shift.is_working !== false : !isGlobalOff && !isRuleOff;
    const bInfo = bookingMap.get(date);

    return {
      date,
      day: Number(date.slice(8, 10)),
      weekdayIndex: wdIdx,
      working,
      customShift: !!shift,
      bookingsCount: Number(bInfo?.active_cnt) || 0,
      phoneBookingsCount: Number(bInfo?.phone_cnt) || 0,
      blockedCount: blockMap.get(date) || 0,
    };
  });
}

/**
 * Перемикає точкове блокування/відкриття одного слота на конкретну дату.
 * Якщо слот за шаблоном відкритий — блокує його (`kind = 'block'`), повторний виклик знімає блок.
 * Якщо слот поза шаблоном — відкриває його на цю дату (`kind = 'open'`), повторний виклик повертає назад.
 */
export async function toggleDateSlot(params: {
  barberId: string;
  date: string;
  timeSlot: string;
  duration?: number;
  reason?: string;
  author?: string;
}): Promise<{ action: 'blocked' | 'unblocked' | 'opened' | 'closed_extra'; timeSlot: string }> {
  await ensureSchema();
  const timeSlot = normalizeSlotTime(params.timeSlot);
  const barberId = String(params.barberId);

  const existing = await pool.query(
    `SELECT id, kind FROM blocked_slots WHERE barber_id = $1 AND date = $2 AND time_slot = $3`,
    [barberId, params.date, timeSlot]
  );

  if (existing.rows.length > 0) {
    const prevKind = existing.rows[0].kind;
    await pool.query(`DELETE FROM blocked_slots WHERE id = $1`, [existing.rows[0].id]);
    return {
      action: prevKind === 'open' ? 'closed_extra' : 'unblocked',
      timeSlot,
    };
  }

  // Перевіряємо, чи входить слот у базовий графік цього дня
  const day = await getBarberDayState(barberId, params.date, 30);
  const cell = day.slots.find((s) => s.time === timeSlot);
  const shouldOpenExtra = cell && cell.status === 'outside';

  if (shouldOpenExtra) {
    await pool.query(
      `INSERT INTO blocked_slots (barber_id, date, time_slot, duration, kind, reason, author)
       VALUES ($1, $2, $3, $4, 'open', $5, $6)
       ON CONFLICT (barber_id, date, time_slot) DO UPDATE SET kind = 'open', reason = EXCLUDED.reason, author = EXCLUDED.author`,
      [barberId, params.date, timeSlot, params.duration || 30, params.reason || 'Відкрито на цю дату', params.author || 'staff']
    );
    return { action: 'opened', timeSlot };
  }

  await pool.query(
    `INSERT INTO blocked_slots (barber_id, date, time_slot, duration, kind, reason, author)
     VALUES ($1, $2, $3, $4, 'block', $5, $6)
     ON CONFLICT (barber_id, date, time_slot) DO UPDATE SET kind = 'block', duration = EXCLUDED.duration, reason = EXCLUDED.reason, author = EXCLUDED.author`,
    [barberId, params.date, timeSlot, params.duration || 30, params.reason || 'Закрито майстром', params.author || 'staff']
  );
  return { action: 'blocked', timeSlot };
}

/** Перемикає статус робочого дня (робочий / вихідний) лише на одну конкретну дату. */
export async function toggleDateDayOff(params: {
  barberId: string;
  date: string;
  working?: boolean;
  note?: string;
  author?: string;
}): Promise<{ working: boolean }> {
  await ensureSchema();
  const barberId = String(params.barberId);
  let nextWorking: boolean;
  if (typeof params.working === 'boolean') {
    nextWorking = params.working;
  } else {
    const state = await getBarberDayState(barberId, params.date, 30);
    nextWorking = !state.working;
  }

  await pool.query(
    `INSERT INTO work_schedule (barber_id, date, is_working, note, author, updated_at)
     VALUES ($1, $2, $3, $4, $5, CURRENT_TIMESTAMP)
     ON CONFLICT (barber_id, date) DO UPDATE SET
       is_working = EXCLUDED.is_working,
       note = COALESCE(EXCLUDED.note, work_schedule.note),
       author = EXCLUDED.author,
       updated_at = CURRENT_TIMESTAMP`,
    [barberId, params.date, nextWorking, params.note || (nextWorking ? null : 'Вихідний'), params.author || 'staff']
  );

  return { working: nextWorking };
}

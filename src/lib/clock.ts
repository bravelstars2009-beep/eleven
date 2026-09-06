/** Робочий часовий пояс салону. Записи зберігаються як локальний «настінний» час. */
export const SALON_TZ = process.env.SALON_TIMEZONE || 'Europe/Kyiv';

const partsFormatter = new Intl.DateTimeFormat('sv-SE', {
  timeZone: SALON_TZ,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

/** Поточний локальний час салону у вигляді { date: 'YYYY-MM-DD', time: 'HH:MM' }. */
export function salonNow(): { date: string; time: string; minutes: number } {
  // 'sv-SE' форматує як "2026-09-06 14:30"
  const [date, time] = partsFormatter.format(new Date()).split(' ');
  return { date, time, minutes: wallMinutes(date, time) };
}

/** Абсолютні хвилини для порівняння двох «настінних» дат-часів. */
export function wallMinutes(date: string, time: string): number {
  const [y, m, d] = date.split('-').map(Number);
  const [h, min] = String(time || '00:00').split(':').map(Number);
  return Math.floor(Date.UTC(y, (m || 1) - 1, d || 1, h || 0, min || 0) / 60000);
}

/** Скільки хвилин лишилось до візиту (від'ємне — візит у минулому). */
export function minutesUntil(date: string, time: string): number {
  return wallMinutes(date, time) - salonNow().minutes;
}

import pool from './db';
import { toNumber, round2 } from './money';

/**
 * CRM: агрегати по клієнтах рахуються з журналу записів на льоту,
 * щоб цифри ніколи не розходились з реальною історією.
 */

/** Сума чека: ручна фіксація має пріоритет, інакше — число з прайсової строки. */
export const REVENUE_SQL = `COALESCE(b.final_price, NULLIF(substring(b.servicePrice from '[0-9]+'), '')::numeric, 0)`;

export interface ClientRow {
  email: string;
  name: string;
  phone: string | null;
  tags: string[];
  notes: string;
  blacklisted: boolean;
  birthday: string | null;
  visits: number;
  noShows: number;
  cancellations: number;
  upcoming: number;
  noShowRate: number;
  ltv: number;
  avgCheck: number;
  lastVisit: string | null;
  firstVisit: string | null;
  formulas: number;
}

const AGGREGATE_SQL = `
  SELECT
    c.email,
    COALESCE(NULLIF(c.name, ''), MAX(b.customerName)) AS name,
    COALESCE(c.phone, MAX(t.phone)) AS phone,
    c.tags,
    c.notes,
    c.blacklisted,
    c.birthday,
    COUNT(*) FILTER (WHERE b.status = 'completed') AS visits,
    COUNT(*) FILTER (WHERE b.status = 'no_show') AS no_shows,
    COUNT(*) FILTER (WHERE b.status = 'cancelled') AS cancellations,
    COUNT(*) FILTER (WHERE b.status = 'active' AND b.date >= to_char(CURRENT_DATE, 'YYYY-MM-DD')) AS upcoming,
    COALESCE(SUM(${REVENUE_SQL}) FILTER (WHERE b.status = 'completed'), 0) AS ltv,
    MAX(b.date) FILTER (WHERE b.status = 'completed') AS last_visit,
    MIN(b.date) FILTER (WHERE b.status = 'completed') AS first_visit,
    (SELECT COUNT(*) FROM client_formulas f WHERE f.client_email = c.email) AS formulas
  FROM clients c
  LEFT JOIN bookings b ON b.customerEmail = c.email
  LEFT JOIN telegram_links t ON t.email = c.email
  GROUP BY c.email, c.name, c.phone, c.tags, c.notes, c.blacklisted, c.birthday
`;

function mapClient(r: any): ClientRow {
  const visits = Number(r.visits) || 0;
  const noShows = Number(r.no_shows) || 0;
  const ltv = round2(toNumber(r.ltv));
  const attended = visits + noShows;
  return {
    email: r.email,
    name: r.name || r.email,
    phone: r.phone || null,
    tags: String(r.tags || '')
      .split(',')
      .map((t: string) => t.trim())
      .filter(Boolean),
    notes: r.notes || '',
    blacklisted: !!r.blacklisted,
    birthday: r.birthday || null,
    visits,
    noShows,
    cancellations: Number(r.cancellations) || 0,
    upcoming: Number(r.upcoming) || 0,
    noShowRate: attended ? Math.round((noShows / attended) * 100) : 0,
    ltv,
    avgCheck: visits ? round2(ltv / visits) : 0,
    lastVisit: r.last_visit || null,
    firstVisit: r.first_visit || null,
    formulas: Number(r.formulas) || 0,
  };
}

export type ClientSort = 'ltv' | 'visits' | 'recent' | 'risk' | 'name';

export async function listClients(search = '', sort: ClientSort = 'ltv', limit = 200): Promise<ClientRow[]> {
  const { rows } = await pool.query(AGGREGATE_SQL);
  let list = rows.map(mapClient);

  const q = search.trim().toLowerCase();
  if (q) {
    list = list.filter(
      (c) =>
        c.email.toLowerCase().includes(q) ||
        c.name.toLowerCase().includes(q) ||
        (c.phone || '').toLowerCase().includes(q) ||
        c.tags.some((t) => t.toLowerCase().includes(q))
    );
  }

  const sorters: Record<ClientSort, (a: ClientRow, b: ClientRow) => number> = {
    ltv: (a, b) => b.ltv - a.ltv,
    visits: (a, b) => b.visits - a.visits,
    recent: (a, b) => String(b.lastVisit || '').localeCompare(String(a.lastVisit || '')),
    risk: (a, b) => b.noShowRate - a.noShowRate || b.noShows - a.noShows,
    name: (a, b) => a.name.localeCompare(b.name, 'uk'),
  };

  return list.sort(sorters[sort] || sorters.ltv).slice(0, limit);
}

export async function getClient(email: string) {
  const { rows } = await pool.query(`${AGGREGATE_SQL} HAVING c.email = $1`, [email]);
  if (!rows.length) return null;
  const client = mapClient(rows[0]);

  const { rows: history } = await pool.query(
    `SELECT b.id, b.date, b.timeSlot, b.serviceName, b.servicePrice, b.status, b.barberId,
            b.duration, b.admin_note, b.material_cost, b.payout_amount,
            ${REVENUE_SQL} AS revenue,
            br.name AS barber_name,
            r.rating, r.comment
     FROM bookings b
     LEFT JOIN barbers br ON br.id::text = b.barberId
     LEFT JOIN reviews r ON r.booking_id = b.id
     WHERE b.customerEmail = $1
     ORDER BY b.date DESC, b.timeSlot DESC
     LIMIT 100`,
    [email]
  );

  const { rows: formulas } = await pool.query(
    `SELECT f.*, br.name AS barber_name
     FROM client_formulas f
     LEFT JOIN barbers br ON br.id::text = f.barber_id
     WHERE f.client_email = $1
     ORDER BY f.created_at DESC`,
    [email]
  );

  const { rows: favourites } = await pool.query(
    `SELECT br.name AS barber, COUNT(*) AS n
     FROM bookings b LEFT JOIN barbers br ON br.id::text = b.barberId
     WHERE b.customerEmail = $1 AND b.status = 'completed' AND br.name IS NOT NULL
     GROUP BY br.name ORDER BY n DESC LIMIT 1`,
    [email]
  );

  const { rows: favService } = await pool.query(
    `SELECT b.serviceName AS service, COUNT(*) AS n
     FROM bookings b
     WHERE b.customerEmail = $1 AND b.status = 'completed' AND b.serviceName IS NOT NULL
     GROUP BY b.serviceName ORDER BY n DESC LIMIT 1`,
    [email]
  );

  return {
    ...client,
    favouriteBarber: favourites[0]?.barber || null,
    favouriteService: favService[0]?.service || null,
    history: history.map((h) => ({
      id: h.id,
      date: h.date,
      timeSlot: h.timeslot,
      serviceName: h.servicename,
      servicePrice: h.serviceprice,
      revenue: round2(toNumber(h.revenue)),
      materialCost: round2(toNumber(h.material_cost)),
      payout: round2(toNumber(h.payout_amount)),
      status: h.status,
      barberId: h.barberid,
      barberName: h.barber_name,
      duration: h.duration,
      note: h.admin_note,
      rating: h.rating,
      review: h.comment,
    })),
    formulaList: formulas.map((f) => ({
      id: f.id,
      title: f.title,
      recipe: f.recipe,
      developer: f.developer,
      exposure: f.exposure_min,
      barberName: f.barber_name,
      createdAt: f.created_at,
    })),
  };
}

/** Створює/оновлює картку клієнта — викликається при кожному новому записі. */
export async function upsertClient(email: string, name?: string, phone?: string) {
  if (!email) return;
  await pool.query(
    `INSERT INTO clients (email, name, phone) VALUES ($1, $2, $3)
     ON CONFLICT (email) DO UPDATE
       SET name = COALESCE(NULLIF(clients.name, ''), EXCLUDED.name),
           phone = COALESCE(clients.phone, EXCLUDED.phone),
           updated_at = CURRENT_TIMESTAMP`,
    [email, name || null, phone || null]
  );
}

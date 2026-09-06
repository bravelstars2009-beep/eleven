import pool from './db';
import { round2, toNumber } from './money';
import { salonNow } from './clock';
import { recordTransaction, defaultAccountId } from './finance';
import { REVENUE_SQL } from './crm';

/**
 * Лояльність: депозит клієнта, подарункові сертифікати, абонементи
 * та накопичувальні знижки.
 *
 * Головне правило обліку: гроші заходять у касу в момент ОПЛАТИ —
 * коли клієнт поповнює депозит, купує сертифікат чи абонемент.
 * Списання при візиті касу не чіпає, бо ця гривня вже порахована.
 * Інакше один і той самий платіж потрапив би у виручку двічі.
 */

export type PaymentMethod = 'cash' | 'balance' | 'certificate' | 'abonement';

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Просрочені сертифікати й абонементи закриваються самі, без ручної роботи. */
export async function expireLoyalty(): Promise<void> {
  const today = salonNow().date;
  await pool.query(
    `UPDATE certificates SET status = 'expired'
     WHERE status = 'active' AND expires_date IS NOT NULL AND expires_date < $1`,
    [today]
  );
  await pool.query(
    `UPDATE client_abonements SET status = 'expired'
     WHERE status = 'active' AND expires_date IS NOT NULL AND expires_date < $1`,
    [today]
  );
}

export interface Tier {
  id: number;
  name: string;
  minSpent: number;
  discount: number;
}

export async function listTiers(): Promise<Tier[]> {
  const { rows } = await pool.query(
    `SELECT id, name, min_spent, discount FROM loyalty_tiers WHERE active = true ORDER BY min_spent ASC`
  );
  return rows.map((r) => ({
    id: Number(r.id),
    name: r.name,
    minSpent: round2(toNumber(r.min_spent)),
    discount: round2(toNumber(r.discount)),
  }));
}

/** Скільки клієнт залишив у салоні за весь час — база для накопичувальної знижки. */
export async function clientSpent(email: string): Promise<number> {
  const { rows } = await pool.query(
    `SELECT COALESCE(SUM(${REVENUE_SQL}), 0) AS total
     FROM bookings b WHERE LOWER(b.customerEmail) = LOWER($1) AND b.status = 'completed'`,
    [email]
  );
  return round2(toNumber(rows[0]?.total));
}

/** Рівень, до якого клієнт уже дотягнувся, і скільки лишилось до наступного. */
export async function tierFor(email: string) {
  const [tiers, spent] = await Promise.all([listTiers(), clientSpent(email)]);
  let current: Tier | null = null;
  let next: Tier | null = null;

  for (const t of tiers) {
    if (spent >= t.minSpent) current = t;
    else if (!next) next = t;
  }

  return {
    spent,
    tier: current,
    nextTier: next,
    toNext: next ? round2(next.minSpent - spent) : 0,
    discount: current?.discount ?? 0,
  };
}

/* ─────────── Депозит ─────────── */

export async function clientBalance(email: string): Promise<number> {
  const { rows } = await pool.query(`SELECT balance FROM clients WHERE LOWER(email) = LOWER($1)`, [email]);
  return round2(toNumber(rows[0]?.balance));
}

/**
 * Поповнення особистого рахунку. Гроші реально заходять у касу —
 * тому тут і тільки тут створюється прибуткова операція.
 */
export async function topUpBalance(opts: {
  email: string;
  name?: string | null;
  amount: number;
  accountId?: number | null;
  note?: string | null;
  author?: string | null;
}): Promise<number> {
  const amount = round2(Math.abs(toNumber(opts.amount)));
  if (!amount) throw new Error('Вкажіть суму поповнення');

  const date = salonNow().date;
  const email = opts.email.toLowerCase();

  await pool.query(
    `INSERT INTO clients (email, name) VALUES ($1, $2)
     ON CONFLICT (email) DO UPDATE SET name = COALESCE(clients.name, EXCLUDED.name)`,
    [email, opts.name || null]
  );

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`UPDATE clients SET balance = balance + $1 WHERE email = $2`, [amount, email]);
    await client.query(
      `INSERT INTO client_ledger (client_email, date, amount, reason, note, author)
       VALUES ($1, $2, $3, 'topup', $4, $5)`,
      [email, date, amount, opts.note || null, opts.author || null]
    );
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  const accountId = opts.accountId ? Number(opts.accountId) : await defaultAccountId();
  if (accountId) {
    await recordTransaction({
      accountId,
      direction: 'income',
      amount,
      categoryKey: 'loyalty',
      note: `Поповнення депозиту — ${opts.name || email}`,
      date,
      author: opts.author,
    }).catch((e) => console.error('Deposit income failed:', e));
  }

  return clientBalance(email);
}

/** Списання з депозиту при оплаті візиту. Касу не чіпає — гроші вже в ній. */
export async function spendBalance(opts: {
  email: string;
  amount: number;
  bookingId?: number | null;
  note?: string | null;
  author?: string | null;
}): Promise<number> {
  const amount = round2(Math.abs(toNumber(opts.amount)));
  if (!amount) return 0;
  const email = opts.email.toLowerCase();

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `SELECT balance FROM clients WHERE LOWER(email) = LOWER($1) FOR UPDATE`,
      [email]
    );
    const balance = round2(toNumber(rows[0]?.balance));
    if (!rows.length) throw new Error('Клієнта немає в базі');
    if (balance < amount) throw new Error(`На рахунку лише ${balance} грн`);

    await client.query(`UPDATE clients SET balance = balance - $1 WHERE LOWER(email) = LOWER($2)`, [amount, email]);
    await client.query(
      `INSERT INTO client_ledger (client_email, date, amount, reason, booking_id, note, author)
       VALUES ($1, $2, $3, 'spend', $4, $5, $6)`,
      [email, salonNow().date, -amount, opts.bookingId ?? null, opts.note || null, opts.author || null]
    );
    await client.query('COMMIT');
    return round2(balance - amount);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/** Повернення на депозит — коли візит перевідкривають. */
export async function refundBalance(bookingId: number, author?: string): Promise<boolean> {
  const { rows } = await pool.query(
    `SELECT client_email, amount FROM client_ledger WHERE booking_id = $1 AND reason = 'spend'`,
    [bookingId]
  );
  if (!rows.length) return false;

  for (const row of rows) {
    const amount = Math.abs(toNumber(row.amount));
    await pool.query(`UPDATE clients SET balance = balance + $1 WHERE LOWER(email) = LOWER($2)`, [
      amount,
      row.client_email,
    ]);
    await pool.query(
      `INSERT INTO client_ledger (client_email, date, amount, reason, booking_id, note, author)
       VALUES ($1, $2, $3, 'refund', $4, 'Візит перевідкрито', $5)`,
      [row.client_email, salonNow().date, amount, bookingId, author || null]
    );
  }
  await pool.query(`DELETE FROM client_ledger WHERE booking_id = $1 AND reason = 'spend'`, [bookingId]);
  return true;
}

/* ─────────── Сертифікати ─────────── */

function makeCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 8; i++) code += alphabet[Math.floor(Math.random() * alphabet.length)];
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

export async function sellCertificate(opts: {
  nominal: number;
  soldPrice?: number | null;
  clientEmail?: string | null;
  clientName?: string | null;
  validDays?: number | null;
  accountId?: number | null;
  note?: string | null;
  author?: string | null;
}) {
  const nominal = round2(Math.abs(toNumber(opts.nominal)));
  if (!nominal) throw new Error('Вкажіть номінал сертифіката');

  const soldPrice = opts.soldPrice === undefined || opts.soldPrice === null ? nominal : round2(toNumber(opts.soldPrice));
  const date = salonNow().date;
  const expires = opts.validDays ? addDays(date, Number(opts.validDays)) : null;

  // Код генерується випадково; у разі зіткнення пробуємо ще раз
  let row: any = null;
  for (let attempt = 0; attempt < 5 && !row; attempt++) {
    const { rows } = await pool.query(
      `INSERT INTO certificates
         (code, nominal, balance, sold_price, client_email, client_name, issued_date, expires_date, note, author)
       VALUES ($1, $2, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (code) DO NOTHING
       RETURNING *`,
      [
        makeCode(),
        nominal,
        soldPrice,
        opts.clientEmail?.toLowerCase() || null,
        opts.clientName || null,
        date,
        expires,
        opts.note || null,
        opts.author || null,
      ]
    );
    row = rows[0] || null;
  }
  if (!row) throw new Error('Не вдалося згенерувати код сертифіката');

  if (soldPrice > 0) {
    const accountId = opts.accountId ? Number(opts.accountId) : await defaultAccountId();
    if (accountId) {
      await recordTransaction({
        accountId,
        direction: 'income',
        amount: soldPrice,
        categoryKey: 'loyalty',
        note: `Сертифікат ${row.code} на ${nominal} грн`,
        date,
        author: opts.author,
      }).catch((e) => console.error('Certificate income failed:', e));
    }
  }

  return row;
}

/** Списання з сертифіката. Повертає, скільки реально вдалося покрити. */
export async function redeemCertificate(opts: {
  code: string;
  amount: number;
  bookingId?: number | null;
  author?: string | null;
}): Promise<number> {
  const amount = round2(Math.abs(toNumber(opts.amount)));
  if (!amount) return 0;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `SELECT id, balance, status, expires_date FROM certificates WHERE UPPER(code) = UPPER($1) FOR UPDATE`,
      [opts.code]
    );
    const cert = rows[0];
    if (!cert) throw new Error('Сертифікат не знайдено');
    if (cert.status !== 'active') throw new Error('Сертифікат уже використано або прострочено');
    if (cert.expires_date && cert.expires_date < salonNow().date) {
      throw new Error('Термін дії сертифіката минув');
    }

    const balance = round2(toNumber(cert.balance));
    const used = Math.min(balance, amount);
    if (used <= 0) throw new Error('На сертифікаті не лишилось коштів');

    const left = round2(balance - used);
    await client.query(`UPDATE certificates SET balance = $1, status = $2 WHERE id = $3`, [
      left,
      left <= 0 ? 'used' : 'active',
      cert.id,
    ]);
    await client.query(
      `INSERT INTO certificate_uses (certificate_id, booking_id, amount, author) VALUES ($1, $2, $3, $4)`,
      [cert.id, opts.bookingId ?? null, used, opts.author || null]
    );
    await client.query('COMMIT');
    return used;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/** Повертає на сертифікат рівно ту суму, яку з нього зняли за цей візит. */
export async function refundCertificate(bookingId: number): Promise<boolean> {
  const { rows } = await pool.query(
    `SELECT id, certificate_id, amount FROM certificate_uses WHERE booking_id = $1`,
    [bookingId]
  );
  if (!rows.length) return false;

  for (const use of rows) {
    await pool.query(
      `UPDATE certificates
       SET balance = LEAST(nominal, balance + $1),
           status = CASE WHEN status = 'used' THEN 'active' ELSE status END
       WHERE id = $2`,
      [toNumber(use.amount), use.certificate_id]
    );
  }
  await pool.query(`DELETE FROM certificate_uses WHERE booking_id = $1`, [bookingId]);
  return true;
}

/* ─────────── Абонементи ─────────── */

export async function sellAbonement(opts: {
  planId: number;
  clientEmail: string;
  clientName?: string | null;
  price?: number | null;
  accountId?: number | null;
  author?: string | null;
}) {
  const { rows: plans } = await pool.query(`SELECT * FROM abonement_plans WHERE id = $1`, [opts.planId]);
  const plan = plans[0];
  if (!plan) throw new Error('Абонемент не знайдено');

  const visits = Math.max(1, Number(plan.visits) || 1);
  const price = opts.price === undefined || opts.price === null ? round2(toNumber(plan.price)) : round2(toNumber(opts.price));
  const date = salonNow().date;
  const expires = plan.valid_days ? addDays(date, Number(plan.valid_days)) : null;
  const email = opts.clientEmail.toLowerCase();

  await pool.query(
    `INSERT INTO clients (email, name) VALUES ($1, $2)
     ON CONFLICT (email) DO UPDATE SET name = COALESCE(clients.name, EXCLUDED.name)`,
    [email, opts.clientName || null]
  );

  const { rows } = await pool.query(
    `INSERT INTO client_abonements
       (plan_id, plan_name, service_id, client_email, client_name, visits_total, visits_left,
        price, visit_value, issued_date, expires_date, author)
     VALUES ($1, $2, $3, $4, $5, $6, $6, $7, $8, $9, $10, $11)
     RETURNING *`,
    [
      plan.id,
      plan.name,
      plan.service_id,
      email,
      opts.clientName || null,
      visits,
      price,
      round2(price / visits),
      date,
      expires,
      opts.author || null,
    ]
  );

  if (price > 0) {
    const accountId = opts.accountId ? Number(opts.accountId) : await defaultAccountId();
    if (accountId) {
      await recordTransaction({
        accountId,
        direction: 'income',
        amount: price,
        categoryKey: 'loyalty',
        note: `Абонемент «${plan.name}» — ${opts.clientName || email}`,
        date,
        author: opts.author,
      }).catch((e) => console.error('Abonement income failed:', e));
    }
  }

  return rows[0];
}

/** Списання одного візиту з абонемента. Повертає вартість цього візиту. */
export async function useAbonement(id: number, bookingId?: number | null): Promise<number> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `SELECT visits_left, visit_value, status, expires_date FROM client_abonements WHERE id = $1 FOR UPDATE`,
      [id]
    );
    const abon = rows[0];
    if (!abon) throw new Error('Абонемент не знайдено');
    if (abon.status !== 'active') throw new Error('Абонемент уже вичерпано або прострочено');
    if (abon.expires_date && abon.expires_date < salonNow().date) throw new Error('Термін дії абонемента минув');

    const left = Number(abon.visits_left) - 1;
    await client.query(`UPDATE client_abonements SET visits_left = $1, status = $2 WHERE id = $3`, [
      Math.max(0, left),
      left <= 0 ? 'used' : 'active',
      id,
    ]);
    await client.query('COMMIT');
    return round2(toNumber(abon.visit_value));
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/** Повернення візиту в абонемент, коли візит перевідкривають. */
export async function returnAbonementVisit(id: number): Promise<void> {
  await pool.query(
    `UPDATE client_abonements
     SET visits_left = LEAST(visits_total, visits_left + 1),
         status = CASE WHEN status = 'used' THEN 'active' ELSE status END
     WHERE id = $1`,
    [id]
  );
}

/* ─────────── Зведення по клієнту ─────────── */

export async function clientLoyalty(email: string) {
  const lower = email.toLowerCase();
  const [balance, tier] = await Promise.all([clientBalance(lower), tierFor(lower)]);

  const { rows: certs } = await pool.query(
    `SELECT id, code, nominal, balance, expires_date, status FROM certificates
     WHERE LOWER(client_email) = $1 AND status = 'active' ORDER BY id DESC`,
    [lower]
  );

  const { rows: abons } = await pool.query(
    `SELECT id, plan_name, service_id, visits_total, visits_left, visit_value, expires_date, status
     FROM client_abonements
     WHERE LOWER(client_email) = $1 AND status = 'active' ORDER BY id DESC`,
    [lower]
  );

  const { rows: ledger } = await pool.query(
    `SELECT date, amount, reason, note FROM client_ledger
     WHERE LOWER(client_email) = $1 ORDER BY id DESC LIMIT 30`,
    [lower]
  );

  return {
    balance,
    ...tier,
    certificates: certs.map((c) => ({
      id: Number(c.id),
      code: c.code,
      nominal: round2(toNumber(c.nominal)),
      balance: round2(toNumber(c.balance)),
      expires: c.expires_date,
    })),
    abonements: abons.map((a) => ({
      id: Number(a.id),
      name: a.plan_name,
      serviceId: a.service_id,
      visitsTotal: Number(a.visits_total),
      visitsLeft: Number(a.visits_left),
      visitValue: round2(toNumber(a.visit_value)),
      expires: a.expires_date,
    })),
    ledger: ledger.map((l) => ({
      date: l.date,
      amount: round2(toNumber(l.amount)),
      reason: l.reason,
      note: l.note || '',
    })),
  };
}

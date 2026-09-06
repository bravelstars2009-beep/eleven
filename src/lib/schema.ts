import pool, { dbReady } from './db';

/**
 * Схема бек-офісу: CRM, зарплати, склад (технологічні карти), відгуки, лог сповіщень.
 * Виконується один раз на процес, ідемпотентно (усе через IF NOT EXISTS).
 */

let ready: Promise<void> | null = null;

const DDL = `
  /* ─── Записи: розширення для CRM / зарплат / складу ─── */
  ALTER TABLE bookings ADD COLUMN IF NOT EXISTS final_price NUMERIC(10,2);
  ALTER TABLE bookings ADD COLUMN IF NOT EXISTS material_cost NUMERIC(10,2);
  ALTER TABLE bookings ADD COLUMN IF NOT EXISTS payout_amount NUMERIC(10,2);
  ALTER TABLE bookings ADD COLUMN IF NOT EXISTS payout_rate NUMERIC(5,2);
  ALTER TABLE bookings ADD COLUMN IF NOT EXISTS completed_at TIMESTAMP;
  ALTER TABLE bookings ADD COLUMN IF NOT EXISTS stock_written_off BOOLEAN DEFAULT false;
  ALTER TABLE bookings ADD COLUMN IF NOT EXISTS admin_note TEXT;

  /* ─── Майстри: грейди, ставка, оклад ─── */
  ALTER TABLE barbers ADD COLUMN IF NOT EXISTS grade TEXT DEFAULT 'junior';
  ALTER TABLE barbers ADD COLUMN IF NOT EXISTS commission_rate NUMERIC(5,2) DEFAULT 35;
  ALTER TABLE barbers ADD COLUMN IF NOT EXISTS deduct_materials BOOLEAN DEFAULT true;
  ALTER TABLE barbers ADD COLUMN IF NOT EXISTS telegram_id TEXT;
  /* Фіксований оклад за календарний місяць; за неповний період рахується пропорційно */
  ALTER TABLE barbers ADD COLUMN IF NOT EXISTS fixed_salary NUMERIC(10,2) DEFAULT 0;

  /* ─── Зарплата: премії, штрафи, аванси та виплати ─── */
  CREATE TABLE IF NOT EXISTS payroll_entries (
    id SERIAL PRIMARY KEY,
    barber_id TEXT NOT NULL,
    date TEXT NOT NULL,
    kind TEXT NOT NULL,
    amount NUMERIC(10,2) NOT NULL,
    note TEXT,
    author TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS idx_payroll_entries ON payroll_entries (barber_id, date);

  /* ─── Доступи співробітників ─── */
  CREATE TABLE IF NOT EXISTS staff (
    id SERIAL PRIMARY KEY,
    email TEXT UNIQUE NOT NULL,
    name TEXT,
    role TEXT NOT NULL DEFAULT 'master',
    barber_id TEXT,
    active BOOLEAN DEFAULT true,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS idx_staff_barber ON staff (barber_id);

  /* ─── CRM: картка клієнта ─── */
  CREATE TABLE IF NOT EXISTS clients (
    email TEXT PRIMARY KEY,
    name TEXT,
    phone TEXT,
    notes TEXT DEFAULT '',
    tags TEXT DEFAULT '',
    birthday TEXT,
    blacklisted BOOLEAN DEFAULT false,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );

  /* ─── CRM: формули фарбування / тонування ─── */
  CREATE TABLE IF NOT EXISTS client_formulas (
    id SERIAL PRIMARY KEY,
    client_email TEXT NOT NULL,
    title TEXT NOT NULL,
    recipe TEXT NOT NULL,
    developer TEXT,
    exposure_min INTEGER,
    barber_id TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS idx_formulas_client ON client_formulas (client_email);

  /* ─── Склад: номенклатура ─── */
  CREATE TABLE IF NOT EXISTS inventory_items (
    id SERIAL PRIMARY KEY,
    name TEXT NOT NULL,
    unit TEXT NOT NULL DEFAULT 'шт',
    stock NUMERIC(12,3) NOT NULL DEFAULT 0,
    min_stock NUMERIC(12,3) NOT NULL DEFAULT 0,
    cost_per_unit NUMERIC(10,4) NOT NULL DEFAULT 0,
    supplier TEXT,
    alerted_at TIMESTAMP,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );

  /* ─── Склад: технологічні карти (склад послуги) ─── */
  CREATE TABLE IF NOT EXISTS service_recipes (
    id SERIAL PRIMARY KEY,
    service_id INTEGER NOT NULL,
    item_id INTEGER NOT NULL REFERENCES inventory_items(id) ON DELETE CASCADE,
    qty NUMERIC(12,3) NOT NULL DEFAULT 0
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_recipe_pair ON service_recipes (service_id, item_id);

  /* ─── Склад: рух товару (прихід / списання / інвентаризація) ─── */
  CREATE TABLE IF NOT EXISTS inventory_moves (
    id SERIAL PRIMARY KEY,
    item_id INTEGER NOT NULL REFERENCES inventory_items(id) ON DELETE CASCADE,
    delta NUMERIC(12,3) NOT NULL,
    reason TEXT NOT NULL,
    booking_id INTEGER,
    cost NUMERIC(10,2) DEFAULT 0,
    author TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS idx_moves_item ON inventory_moves (item_id);
  CREATE INDEX IF NOT EXISTS idx_moves_booking ON inventory_moves (booking_id);

  /* ─── Відгуки (автозбір через Telegram) ─── */
  CREATE TABLE IF NOT EXISTS reviews (
    id SERIAL PRIMARY KEY,
    booking_id INTEGER UNIQUE,
    client_email TEXT,
    barber_id TEXT,
    rating INTEGER,
    comment TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );

  /* ─── Лог сповіщень: захист від дублів ─── */
  CREATE TABLE IF NOT EXISTS notification_log (
    id SERIAL PRIMARY KEY,
    booking_id INTEGER,
    kind TEXT NOT NULL,
    target TEXT,
    sent_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_notif_once ON notification_log (booking_id, kind);

  /* ─── Стан діалогу бота (очікування коментаря до відгуку тощо) ─── */
  CREATE TABLE IF NOT EXISTS bot_state (
    telegram_id TEXT PRIMARY KEY,
    state TEXT,
    payload TEXT,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );
`;

export async function ensureSchema(): Promise<void> {
  if (!ready) {
    ready = (async () => {
      await dbReady; // базові таблиці мають існувати до ALTER TABLE нижче
      await pool.query(DDL);
      // Підтягуємо в CRM усіх, хто вже записувався або підтвердив Telegram.
      await pool.query(`
        INSERT INTO clients (email, name, phone)
        SELECT DISTINCT ON (b.customerEmail)
               b.customerEmail,
               b.customerName,
               t.phone
        FROM bookings b
        LEFT JOIN telegram_links t ON t.email = b.customerEmail
        WHERE b.customerEmail IS NOT NULL AND b.customerEmail <> ''
        ORDER BY b.customerEmail, b.id DESC
        ON CONFLICT (email) DO NOTHING;
      `);
    })().catch((err) => {
      ready = null;
      throw err;
    });
  }
  return ready;
}

export default ensureSchema;

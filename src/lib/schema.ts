import fs from 'fs';
import path from 'path';
import pool, { ensureBaseDB } from './db';
import { salonNow } from './clock';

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

  /**
   * Постійні утримання та надбавки: оренда крісла, форма, доплата за стаж.
   * Нараховуються автоматично раз на місяць — грошей із каси не чіпають,
   * тому автоматизувати їх безпечно, на відміну від самої виплати.
   */
  CREATE TABLE IF NOT EXISTS payroll_recurring (
    id SERIAL PRIMARY KEY,
    barber_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    amount NUMERIC(10,2) NOT NULL,
    note TEXT,
    active BOOLEAN DEFAULT true,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS idx_payroll_recurring ON payroll_recurring (barber_id);

  /* ─── Табель: графік роботи по днях ───
     Рядок тут перекриває загальні правила майстра (вихідні дні тижня
     та робочі години), тож відпустку чи підміну видно поіменно. */
  CREATE TABLE IF NOT EXISTS work_schedule (
    id SERIAL PRIMARY KEY,
    barber_id TEXT NOT NULL,
    date TEXT NOT NULL,
    is_working BOOLEAN NOT NULL DEFAULT true,
    start_time TEXT,
    end_time TEXT,
    note TEXT,
    author TEXT,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_schedule_day ON work_schedule (barber_id, date);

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

  /* Роздрібна ціна: собівартість уже є в cost_per_unit, це ціна для клієнта */
  ALTER TABLE inventory_items ADD COLUMN IF NOT EXISTS sale_price NUMERIC(10,2) DEFAULT 0;
  ALTER TABLE inventory_items ADD COLUMN IF NOT EXISTS for_sale BOOLEAN DEFAULT false;

  /* Відсоток майстра з продажу товару — окремий від відсотка за послуги */
  ALTER TABLE barbers ADD COLUMN IF NOT EXISTS goods_commission_rate NUMERIC(5,2) DEFAULT 0;

  /* ─── Продаж товару ─── */
  CREATE TABLE IF NOT EXISTS product_sales (
    id SERIAL PRIMARY KEY,
    date TEXT NOT NULL,
    client_email TEXT,
    client_name TEXT,
    barber_id TEXT,
    account_id INTEGER,
    total NUMERIC(10,2) NOT NULL DEFAULT 0,
    cost NUMERIC(10,2) NOT NULL DEFAULT 0,
    commission NUMERIC(10,2) NOT NULL DEFAULT 0,
    note TEXT,
    author TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS idx_sales_date ON product_sales (date);
  CREATE INDEX IF NOT EXISTS idx_sales_barber ON product_sales (barber_id, date);

  CREATE TABLE IF NOT EXISTS product_sale_items (
    id SERIAL PRIMARY KEY,
    sale_id INTEGER NOT NULL REFERENCES product_sales(id) ON DELETE CASCADE,
    item_id INTEGER,
    name TEXT NOT NULL,
    unit TEXT,
    qty NUMERIC(12,3) NOT NULL,
    price NUMERIC(10,2) NOT NULL,
    cost NUMERIC(10,2) NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS idx_sale_items ON product_sale_items (sale_id);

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

  /* ─── Каса та фінанси ─── */
  CREATE TABLE IF NOT EXISTS cash_accounts (
    id SERIAL PRIMARY KEY,
    name TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'cash',
    balance NUMERIC(12,2) NOT NULL DEFAULT 0,
    is_default BOOLEAN DEFAULT false,
    archived BOOLEAN DEFAULT false,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS finance_categories (
    id SERIAL PRIMARY KEY,
    name TEXT NOT NULL,
    direction TEXT NOT NULL,
    system_key TEXT UNIQUE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS cash_shifts (
    id SERIAL PRIMARY KEY,
    account_id INTEGER NOT NULL REFERENCES cash_accounts(id) ON DELETE CASCADE,
    opened_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    opened_by TEXT,
    opening_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
    closed_at TIMESTAMP,
    closed_by TEXT,
    counted_amount NUMERIC(12,2),
    expected_amount NUMERIC(12,2),
    difference NUMERIC(12,2),
    note TEXT
  );
  /* Одна відкрита зміна на касу — друга просто не створиться */
  CREATE UNIQUE INDEX IF NOT EXISTS idx_shift_one_open
    ON cash_shifts (account_id) WHERE closed_at IS NULL;

  CREATE TABLE IF NOT EXISTS cash_transactions (
    id SERIAL PRIMARY KEY,
    account_id INTEGER NOT NULL REFERENCES cash_accounts(id) ON DELETE CASCADE,
    shift_id INTEGER REFERENCES cash_shifts(id) ON DELETE SET NULL,
    direction TEXT NOT NULL,
    amount NUMERIC(12,2) NOT NULL,
    category_id INTEGER REFERENCES finance_categories(id) ON DELETE SET NULL,
    booking_id INTEGER,
    barber_id TEXT,
    payroll_entry_id INTEGER,
    transfer_to INTEGER,
    date TEXT NOT NULL,
    note TEXT,
    author TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );
  ALTER TABLE cash_transactions ADD COLUMN IF NOT EXISTS payroll_entry_id INTEGER;
  ALTER TABLE cash_transactions ADD COLUMN IF NOT EXISTS sale_id INTEGER;
  CREATE INDEX IF NOT EXISTS idx_tx_payroll ON cash_transactions (payroll_entry_id);
  CREATE INDEX IF NOT EXISTS idx_tx_sale ON cash_transactions (sale_id);
  CREATE INDEX IF NOT EXISTS idx_tx_account_date ON cash_transactions (account_id, date);
  CREATE INDEX IF NOT EXISTS idx_tx_shift ON cash_transactions (shift_id);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_tx_booking_service
    ON cash_transactions (booking_id) WHERE booking_id IS NOT NULL AND direction = 'income';

  /* Куди і чим заплатили за візит */
  ALTER TABLE bookings ADD COLUMN IF NOT EXISTS payment_account_id INTEGER;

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
  /* Разові розсилки без прив'язки до візиту (нагадування про зарплату тощо):
     NULL у Postgres не конфліктує сам із собою, тож потрібен окремий індекс. */
  CREATE UNIQUE INDEX IF NOT EXISTS idx_notif_global
    ON notification_log (kind) WHERE booking_id IS NULL;

  /* ─── Стан діалогу бота (очікування коментаря до відгуку тощо) ─── */
  CREATE TABLE IF NOT EXISTS bot_state (
    telegram_id TEXT PRIMARY KEY,
    state TEXT,
    payload TEXT,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );

  /* ─── Філії ───
     Одна філія створюється автоматично, тож салон з однією точкою навіть
     не помічає, що вона є. Прив'язка — там, де річ фізично існує в одному
     місці: майстер, каса, склад. Візит успадковує філію від майстра. */
  CREATE TABLE IF NOT EXISTS branches (
    id SERIAL PRIMARY KEY,
    name TEXT NOT NULL,
    address TEXT,
    phone TEXT,
    map_lat TEXT,
    map_lng TEXT,
    archived BOOLEAN DEFAULT false,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );

  ALTER TABLE barbers ADD COLUMN IF NOT EXISTS branch_id INTEGER;
  ALTER TABLE cash_accounts ADD COLUMN IF NOT EXISTS branch_id INTEGER;
  ALTER TABLE inventory_items ADD COLUMN IF NOT EXISTS branch_id INTEGER;
  ALTER TABLE bookings ADD COLUMN IF NOT EXISTS branch_id INTEGER;
  ALTER TABLE product_sales ADD COLUMN IF NOT EXISTS branch_id INTEGER;
  CREATE INDEX IF NOT EXISTS idx_bookings_branch ON bookings (branch_id, date);
  CREATE INDEX IF NOT EXISTS idx_barbers_branch ON barbers (branch_id);

  /* Доступ співробітника може бути обмежений однією філією */
  ALTER TABLE staff ADD COLUMN IF NOT EXISTS branch_id INTEGER;

  /* ─── Лояльність ───
     Гроші заходять у касу тоді, коли клієнт платить: поповнює депозит,
     купує сертифікат чи абонемент. Списання при візиті касу вже не чіпає,
     інакше та сама гривня порахувалася б двічі. */

  ALTER TABLE clients ADD COLUMN IF NOT EXISTS balance NUMERIC(10,2) NOT NULL DEFAULT 0;

  /* Рух по особистому рахунку клієнта */
  CREATE TABLE IF NOT EXISTS client_ledger (
    id SERIAL PRIMARY KEY,
    client_email TEXT NOT NULL,
    date TEXT NOT NULL,
    amount NUMERIC(10,2) NOT NULL,
    reason TEXT NOT NULL,
    booking_id INTEGER,
    note TEXT,
    author TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS idx_ledger_client ON client_ledger (client_email, id DESC);

  /* Подарункові сертифікати: номінал витрачається частинами */
  CREATE TABLE IF NOT EXISTS certificates (
    id SERIAL PRIMARY KEY,
    code TEXT NOT NULL UNIQUE,
    nominal NUMERIC(10,2) NOT NULL,
    balance NUMERIC(10,2) NOT NULL,
    sold_price NUMERIC(10,2) NOT NULL DEFAULT 0,
    client_email TEXT,
    client_name TEXT,
    issued_date TEXT NOT NULL,
    expires_date TEXT,
    status TEXT NOT NULL DEFAULT 'active',
    note TEXT,
    author TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );

  /* Списання з сертифіката — щоб перевідкриття візиту повернуло рівно стільки ж */
  CREATE TABLE IF NOT EXISTS certificate_uses (
    id SERIAL PRIMARY KEY,
    certificate_id INTEGER NOT NULL REFERENCES certificates(id) ON DELETE CASCADE,
    booking_id INTEGER,
    amount NUMERIC(10,2) NOT NULL,
    author TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS idx_cert_uses ON certificate_uses (booking_id);

  /* Шаблон абонемента: «5 стрижок за ціною 4» */
  CREATE TABLE IF NOT EXISTS abonement_plans (
    id SERIAL PRIMARY KEY,
    name TEXT NOT NULL,
    service_id INTEGER,
    service_name TEXT,
    visits INTEGER NOT NULL DEFAULT 1,
    price NUMERIC(10,2) NOT NULL DEFAULT 0,
    valid_days INTEGER NOT NULL DEFAULT 180,
    archived BOOLEAN DEFAULT false,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );

  /* Проданий абонемент конкретному клієнту */
  CREATE TABLE IF NOT EXISTS client_abonements (
    id SERIAL PRIMARY KEY,
    plan_id INTEGER REFERENCES abonement_plans(id) ON DELETE SET NULL,
    plan_name TEXT NOT NULL,
    service_id INTEGER,
    client_email TEXT NOT NULL,
    client_name TEXT,
    visits_total INTEGER NOT NULL,
    visits_left INTEGER NOT NULL,
    price NUMERIC(10,2) NOT NULL DEFAULT 0,
    visit_value NUMERIC(10,2) NOT NULL DEFAULT 0,
    issued_date TEXT NOT NULL,
    expires_date TEXT,
    status TEXT NOT NULL DEFAULT 'active',
    author TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS idx_abon_client ON client_abonements (client_email);

  /* Накопичувальна знижка: поріг витрат — і відсоток застосовується сам */
  CREATE TABLE IF NOT EXISTS loyalty_tiers (
    id SERIAL PRIMARY KEY,
    name TEXT NOT NULL,
    min_spent NUMERIC(10,2) NOT NULL DEFAULT 0,
    discount NUMERIC(5,2) NOT NULL DEFAULT 0,
    active BOOLEAN DEFAULT true
  );

  /* Звідки прийшов запис: сайт, віджет на чужому сайті чи адміністратор.
     Телефон зберігаємо прямо в записі — у віджеті Google-акаунта немає. */
  ALTER TABLE bookings ADD COLUMN IF NOT EXISTS source TEXT DEFAULT 'site';
  ALTER TABLE bookings ADD COLUMN IF NOT EXISTS guest_phone TEXT;
  CREATE INDEX IF NOT EXISTS idx_bookings_source ON bookings (source);

  /* Чим оплачено візит — щоб звіт бачив різницю між готівкою і абонементом */
  ALTER TABLE bookings ADD COLUMN IF NOT EXISTS payment_method TEXT;
  ALTER TABLE bookings ADD COLUMN IF NOT EXISTS payment_ref INTEGER;
  ALTER TABLE bookings ADD COLUMN IF NOT EXISTS discount NUMERIC(10,2) NOT NULL DEFAULT 0;

  /* ─── Персональне блокування / відкриття годин на конкретну дату ───
     Дозволяє закрити 12:30 лише на один день (наприклад, запис по телефону або обід),
     не чіпаючи шаблон для всіх понеділків. kind: 'block' | 'open'. */
  CREATE TABLE IF NOT EXISTS blocked_slots (
    id SERIAL PRIMARY KEY,
    barber_id TEXT NOT NULL,
    date TEXT NOT NULL,
    time_slot TEXT NOT NULL,
    duration INTEGER NOT NULL DEFAULT 30,
    kind TEXT NOT NULL DEFAULT 'block',
    reason TEXT DEFAULT 'Закрито майстром',
    author TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_blocked_slot_unique
    ON blocked_slots (barber_id, date, time_slot);
  CREATE INDEX IF NOT EXISTS idx_blocked_slots_day
    ON blocked_slots (barber_id, date);

  /* ─── Telegram майстрів: прив'язка за номером, @username або 1-клік посиланням ─── */
  ALTER TABLE barbers ADD COLUMN IF NOT EXISTS telegram_phone TEXT;
  ALTER TABLE barbers ADD COLUMN IF NOT EXISTS telegram_username TEXT;
  ALTER TABLE barbers ADD COLUMN IF NOT EXISTS telegram_token TEXT;
  ALTER TABLE telegram_links ADD COLUMN IF NOT EXISTS username TEXT;

  /* ─── Закриті серверні секрети (webhook secret, cron secret) — НІКОЛИ не віддаються в API ─── */
  CREATE TABLE IF NOT EXISTS server_secrets (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );

  /* ─── Тимчасові чернетки бронювань (живуть 15 хв, видаляються автоматично — жодного сміття в БД) ─── */
  CREATE TABLE IF NOT EXISTS pending_bookings (
    token TEXT PRIMARY KEY,
    barber_id TEXT NOT NULL,
    date TEXT NOT NULL,
    time_slot TEXT NOT NULL,
    service_id INTEGER,
    service_name TEXT,
    service_price TEXT,
    duration INTEGER NOT NULL DEFAULT 60,
    ip_address TEXT,
    status TEXT NOT NULL DEFAULT 'pending',
    telegram_id TEXT,
    customer_email TEXT,
    customer_name TEXT,
    customer_phone TEXT,
    booking_id INTEGER,
    error_message TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    expires_at TIMESTAMP NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_pending_bookings_exp ON pending_bookings (expires_at);
  CREATE INDEX IF NOT EXISTS idx_pending_bookings_tg ON pending_bookings (telegram_id);

  /* ─── Одноразові токени швидкого входу через Telegram (живуть 10 хв) ─── */
  CREATE TABLE IF NOT EXISTS telegram_auth_tokens (
    token TEXT PRIMARY KEY,
    ip_address TEXT,
    status TEXT NOT NULL DEFAULT 'pending',
    telegram_id TEXT,
    customer_email TEXT,
    customer_name TEXT,
    customer_phone TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    expires_at TIMESTAMP NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_tg_auth_exp ON telegram_auth_tokens (expires_at);

  /* ─── ШІ-асистент: чати, історія повідомлень та підтвердження небезпечних дій ─── */
  CREATE TABLE IF NOT EXISTS ai_conversations (
    id SERIAL PRIMARY KEY,
    owner_key TEXT NOT NULL,
    channel TEXT NOT NULL DEFAULT 'web',
    title TEXT NOT NULL DEFAULT 'Новий чат',
    actor_email TEXT,
    actor_role TEXT,
    barber_id TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS idx_ai_conv_owner ON ai_conversations (owner_key, updated_at DESC);

  CREATE TABLE IF NOT EXISTS ai_messages (
    id SERIAL PRIMARY KEY,
    conversation_id INTEGER NOT NULL REFERENCES ai_conversations(id) ON DELETE CASCADE,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    actions_json TEXT,
    pending_action_json TEXT,
    model TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS idx_ai_msg_conv ON ai_messages (conversation_id, id ASC);

  CREATE TABLE IF NOT EXISTS ai_pending_confirmations (
    token TEXT PRIMARY KEY,
    owner_key TEXT NOT NULL,
    conversation_id INTEGER REFERENCES ai_conversations(id) ON DELETE CASCADE,
    tool_name TEXT NOT NULL,
    args_json TEXT NOT NULL,
    summary TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    expires_at TIMESTAMP NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_ai_confirm_exp ON ai_pending_confirmations (expires_at);

  /* ─── Аналітика витрат ШІ по кожному співробітнику та пікове навантаження за хвилину ─── */
  CREATE TABLE IF NOT EXISTS ai_usage_events (
    id SERIAL PRIMARY KEY,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    day TEXT NOT NULL,
    month TEXT NOT NULL,
    minute_bucket TEXT NOT NULL,
    actor_key TEXT NOT NULL,
    actor_name TEXT NOT NULL,
    actor_role TEXT,
    channel TEXT NOT NULL DEFAULT 'web',
    kind TEXT NOT NULL DEFAULT 'chat',
    model TEXT NOT NULL,
    input_tokens INTEGER NOT NULL DEFAULT 0,
    cached_tokens INTEGER NOT NULL DEFAULT 0,
    output_tokens INTEGER NOT NULL DEFAULT 0,
    audio_tokens INTEGER NOT NULL DEFAULT 0,
    cost_usd NUMERIC(12,6) NOT NULL DEFAULT 0,
    is_user_turn BOOLEAN NOT NULL DEFAULT false,
    is_dev BOOLEAN NOT NULL DEFAULT false
  );
  CREATE INDEX IF NOT EXISTS idx_ai_usage_month ON ai_usage_events (month, is_dev);
  CREATE INDEX IF NOT EXISTS idx_ai_usage_day ON ai_usage_events (day, is_dev);
  CREATE INDEX IF NOT EXISTS idx_ai_usage_minute ON ai_usage_events (month, is_dev, minute_bucket);
`;

export async function ensureSchema(): Promise<void> {
  if (!ready) {
    ready = (async () => {
      await ensureBaseDB(); // базові таблиці мають існувати до ALTER TABLE нижче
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

      // Базові статті доходів і витрат — щоб каса працювала одразу після встановлення
      await pool.query(`
        INSERT INTO finance_categories (name, direction, system_key) VALUES
          ('Послуги', 'income', 'service'),
          ('Продаж товару', 'income', 'goods'),
          ('Абонементи, сертифікати, депозит', 'income', 'loyalty'),
          ('Інший дохід', 'income', 'other_income'),
          ('Зарплата', 'expense', 'salary'),
          ('Закупівля витратників', 'expense', 'supplies'),
          ('Оренда', 'expense', 'rent'),
          ('Інкасація', 'expense', 'collection'),
          ('Інші витрати', 'expense', 'other_expense')
        ON CONFLICT (system_key) DO NOTHING;
      `);

      // Дві каси за замовчуванням: готівка і термінал
      const { rows: accounts } = await pool.query(`SELECT count(*)::int AS n FROM cash_accounts`);
      if (accounts[0].n === 0) {
        await pool.query(`
          INSERT INTO cash_accounts (name, kind, is_default) VALUES
            ('Готівка', 'cash', true),
            ('Термінал', 'card', false);
        `);
      }

      /* Перша філія створюється сама, і все наявне прив'язується до неї.
         Салон з однією точкою навіть не помітить, що філії існують —
         вибір філій у панелі показується лише з другої. */
      const { rows: branches } = await pool.query(`SELECT count(*)::int AS n FROM branches`);
      if (branches[0].n === 0) {
        const { rows: address } = await pool.query(
          `SELECT value FROM site_settings WHERE key = 'address'`
        );
        await pool.query(`INSERT INTO branches (name, address) VALUES ($1, $2)`, [
          'Головна',
          address[0]?.value || null,
        ]);
      }

      const { rows: first } = await pool.query(
        `SELECT id FROM branches WHERE archived = false ORDER BY id ASC LIMIT 1`
      );
      const branchId = first[0]?.id;
      if (branchId) {
        await pool.query(`UPDATE barbers SET branch_id = $1 WHERE branch_id IS NULL`, [branchId]);
        await pool.query(`UPDATE cash_accounts SET branch_id = $1 WHERE branch_id IS NULL`, [branchId]);
        await pool.query(`UPDATE inventory_items SET branch_id = $1 WHERE branch_id IS NULL`, [branchId]);
        await pool.query(`UPDATE product_sales SET branch_id = $1 WHERE branch_id IS NULL`, [branchId]);
        // Візит належить філії свого майстра; без майстра — першій
        await pool.query(
          `UPDATE bookings b SET branch_id = COALESCE(
             (SELECT br.branch_id FROM barbers br WHERE br.id::text = b.barberId), $1)
           WHERE b.branch_id IS NULL`,
          [branchId]
        );
      }

      /* Персональний токен для швидкої прив'язки майстра в Telegram-боті */
      await pool.query(`
        UPDATE barbers
        SET telegram_token = md5(random()::text || id::text || clock_timestamp()::text)
        WHERE telegram_token IS NULL OR telegram_token = ''
      `);

      /* Автоматична прив'язка telegram_id майстрів із staff -> telegram_links або за телефоном */
      await pool.query(`
        UPDATE barbers br
        SET telegram_id = tl.telegramId,
            telegram_phone = COALESCE(NULLIF(br.telegram_phone, ''), tl.phone)
        FROM staff st
        JOIN telegram_links tl ON lower(tl.email) = lower(st.email)
        WHERE st.barber_id = br.id::text
          AND (br.telegram_id IS NULL OR br.telegram_id = '')
      `).catch(() => {});

      /* Автоприв'язка telegram_id майстрів за збігом номера телефону в telegram_links */
      await pool.query(`
        UPDATE barbers br
        SET telegram_id = tl.telegramId
        FROM telegram_links tl
        WHERE (br.telegram_id IS NULL OR br.telegram_id = '')
          AND length(regexp_replace(COALESCE(br.telegram_phone, ''), '\\D', '', 'g')) >= 9
          AND right(regexp_replace(COALESCE(tl.phone, ''), '\\D', '', 'g'), 9) =
              right(regexp_replace(COALESCE(br.telegram_phone, ''), '\\D', '', 'g'), 9)
      `).catch(() => {});

      /* Одноразова синхронізація прайсу Катерини з Вікторією, якщо у Катерини ще немає персональних послуг */
      await (async () => {
        const { rows: done } = await pool.query(
          `SELECT 1 FROM site_settings WHERE key = 'migration_kateryna_price_v1' LIMIT 1`
        );
        if (done.length > 0) return;

        const { rows: barbers } = await pool.query(`SELECT id, name FROM barbers`);
        const viktoriya = barbers.find((b) => /віктор|виктор/i.test(String(b.name || '')));
        const kateryna = barbers.find((b) => /катерин|екатерин/i.test(String(b.name || '')));
        if (viktoriya && kateryna) {
          const { rows: katSvcs } = await pool.query(
            `SELECT count(*)::int AS n FROM services WHERE barber_id = $1`,
            [String(kateryna.id)]
          );
          if ((katSvcs[0]?.n || 0) === 0) {
            await pool.query(
              `INSERT INTO services (name, price, description, duration, category, barber_id, image_url)
               SELECT name, price, description, duration, category, $1, image_url
               FROM services
               WHERE barber_id = $2
               ORDER BY id ASC`,
              [String(kateryna.id), String(viktoriya.id)]
            );
          }
          await pool.query(
            `INSERT INTO site_settings (key, value) VALUES ('migration_kateryna_price_v1', 'done')
             ON CONFLICT (key) DO NOTHING`
          );
        }
      })().catch((e) => console.error('Kateryna price sync skipped:', e));

      /* Одноразова синхронізація прайсу Еріки з Вікторією + тимчасове фото, якщо фото ще не встановлено */
      await (async () => {
        const { rows: done } = await pool.query(
          `SELECT 1 FROM site_settings WHERE key = 'migration_erika_price_photo_v1' LIMIT 1`
        );
        if (done.length > 0) return;

        const { rows: barbers } = await pool.query(`SELECT id, name, image_base64 FROM barbers`);
        const viktoriya = barbers.find((b) => /віктор|виктор/i.test(String(b.name || '')));
        const erika = barbers.find((b) => /ер[іiи]к|эр[іiи]к/i.test(String(b.name || '')));
        if (!erika) return;

        if (viktoriya) {
          const { rows: vikSvcs } = await pool.query(
            `SELECT name, price, description, duration, category, image_url
             FROM services
             WHERE barber_id = $1
             ORDER BY id ASC`,
            [String(viktoriya.id)]
          );
          const { rows: erikaSvcs } = await pool.query(
            `SELECT name, price, duration FROM services WHERE barber_id = $1 ORDER BY id ASC`,
            [String(erika.id)]
          );

          const same =
            vikSvcs.length > 0 &&
            vikSvcs.length === erikaSvcs.length &&
            vikSvcs.every(
              (s, i) =>
                String(s.name) === String(erikaSvcs[i]?.name) &&
                String(s.price) === String(erikaSvcs[i]?.price) &&
                Number(s.duration) === Number(erikaSvcs[i]?.duration)
            );

          if (vikSvcs.length > 0 && !same) {
            await pool.query(`DELETE FROM services WHERE barber_id = $1`, [String(erika.id)]);
            for (const s of vikSvcs) {
              await pool.query(
                `INSERT INTO services (name, price, description, duration, category, barber_id, image_url)
                 VALUES ($1, $2, $3, $4, $5, $6, $7)`,
                [s.name, s.price, s.description || '', s.duration || 60, s.category || 'haircuts', String(erika.id), s.image_url || null]
              );
            }
          }
        }

        if (!erika.image_base64 || !String(erika.image_base64).trim()) {
          let imgVal = '/images/barber_erika.jpg';
          try {
            const imgPath = path.join(process.cwd(), 'public', 'images', 'barber_erika.jpg');
            const buf = fs.readFileSync(imgPath);
            imgVal = `data:image/jpeg;base64,${buf.toString('base64')}`;
          } catch {
            /* fallback to public path */
          }
          await pool.query(
            `UPDATE barbers SET image_base64 = $1 WHERE id = $2 AND (image_base64 IS NULL OR image_base64 = '')`,
            [imgVal, erika.id]
          );
        }

        await pool.query(
          `INSERT INTO site_settings (key, value) VALUES ('migration_erika_price_photo_v1', 'done')
           ON CONFLICT (key) DO NOTHING`
        );
      })().catch((e) => console.error('Erika price/photo sync skipped:', e));

      /* Одноразовий запуск місячного таймера підписки Eleven AI (1 місяць від поточної дати) */
      await (async () => {
        const { rows: done } = await pool.query(
          `SELECT 1 FROM site_settings WHERE key = 'migration_ai_sub_v1' LIMIT 1`
        );
        if (done.length > 0) return;

        const today = salonNow().date;
        const [y, m, d] = today.split('-').map(Number);
        const totalMonths = y * 12 + (m - 1) + 1;
        const ny = Math.floor(totalMonths / 12);
        const nm = ((totalMonths % 12) + 12) % 12;
        const lastDay = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
        const nd = Math.min(d || 1, lastDay);
        const nextMonthISO = `${ny}-${String(nm + 1).padStart(2, '0')}-${String(nd).padStart(2, '0')}`;

        await pool.query(
          `INSERT INTO site_settings (key, value) VALUES ('ai_subscription_until', $1)
           ON CONFLICT (key) DO NOTHING`,
          [nextMonthISO]
        );
        await pool.query(
          `INSERT INTO site_settings (key, value) VALUES ('ai_subscription_paused', 'false')
           ON CONFLICT (key) DO NOTHING`
        );
        await pool.query(
          `INSERT INTO site_settings (key, value) VALUES ('migration_ai_sub_v1', 'done')
           ON CONFLICT (key) DO NOTHING`
        );
      })().catch((e) => console.error('AI subscription init skipped:', e));

      /* Автооновлення застарілої моделі gemini-2.5-flash-lite -> gemini-3.1-flash-lite */
      await pool
        .query(
          `UPDATE site_settings SET value = 'gemini-3.1-flash-lite'
           WHERE key = 'ai_model' AND lower(value) IN ('gemini-2.5-flash-lite', 'models/gemini-2.5-flash-lite')`
        )
        .catch(() => {});
    })().catch((err) => {
      ready = null;
      throw err;
    });
  }
  return ready;
}

export default ensureSchema;

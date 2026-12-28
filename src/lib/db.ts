import { Pool } from 'pg';

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

// Захист від падіння Node-процесу на Render, якщо Neon закриває неактивне зʼєднання
pool.on('error', (err) => {
  console.error('Unexpected PostgreSQL pool error:', err);
});

let initPromise: Promise<void> | null = null;

// Создаем таблицу бронирований, если она не существует
const initDB = async () => {
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS bookings (
        id SERIAL PRIMARY KEY,
        barberId TEXT NOT NULL,
        date TEXT NOT NULL,
        timeSlot TEXT NOT NULL,
        customerName TEXT NOT NULL,
        customerEmail TEXT NOT NULL,
        ipAddress TEXT,
        status TEXT NOT NULL DEFAULT 'active',
        createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
      ALTER TABLE bookings ADD COLUMN IF NOT EXISTS ipAddress TEXT;
      ALTER TABLE bookings ADD COLUMN IF NOT EXISTS serviceId INTEGER;
      ALTER TABLE bookings ADD COLUMN IF NOT EXISTS serviceName TEXT;
      ALTER TABLE bookings ADD COLUMN IF NOT EXISTS servicePrice TEXT;
      ALTER TABLE bookings ADD COLUMN IF NOT EXISTS duration INTEGER DEFAULT 60;
      ALTER TABLE bookings ADD COLUMN IF NOT EXISTS endTime TEXT;
      
      CREATE TABLE IF NOT EXISTS telegram_links (
        email TEXT PRIMARY KEY,
        telegramId TEXT UNIQUE NOT NULL,
        linkedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
      
      CREATE TABLE IF NOT EXISTS verification_codes (
        code TEXT PRIMARY KEY,
        email TEXT UNIQUE NOT NULL,
        telegramId TEXT,
        createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
      
      ALTER TABLE telegram_links ADD COLUMN IF NOT EXISTS phone TEXT;
      ALTER TABLE verification_codes ADD COLUMN IF NOT EXISTS telegramId TEXT;
      CREATE TABLE IF NOT EXISTS site_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      
      CREATE TABLE IF NOT EXISTS barbers (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL,
        title TEXT NOT NULL,
        image_base64 TEXT
      );
      ALTER TABLE barbers ADD COLUMN IF NOT EXISTS days_off TEXT;
      ALTER TABLE barbers ADD COLUMN IF NOT EXISTS time_slots TEXT;

      CREATE TABLE IF NOT EXISTS user_profiles (
        email TEXT PRIMARY KEY,
        avatar_base64 TEXT
      );

      CREATE TABLE IF NOT EXISTS gallery (
        id SERIAL PRIMARY KEY,
        type TEXT NOT NULL,
        src TEXT NOT NULL,
        title TEXT DEFAULT '',
        subtitle TEXT DEFAULT '',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS push_subscriptions (
        id SERIAL PRIMARY KEY,
        user_id TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'client',
        endpoint TEXT UNIQUE NOT NULL,
        p256dh TEXT NOT NULL,
        auth TEXT NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS services (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL,
        price TEXT NOT NULL,
        description TEXT
      );
      ALTER TABLE services ADD COLUMN IF NOT EXISTS duration INTEGER DEFAULT 60;
      ALTER TABLE services ADD COLUMN IF NOT EXISTS category TEXT DEFAULT 'haircuts';
      ALTER TABLE services ADD COLUMN IF NOT EXISTS barber_id TEXT DEFAULT 'all';
      ALTER TABLE services ADD COLUMN IF NOT EXISTS image_url TEXT;
    `);

    // Перевіримо, чи є послуги. Якщо ні — заповнюємо прайс з фото/послугами ТОП БАРБЕР
    const checkServices = await pool.query(`SELECT count(*) as count FROM services`);
    if (parseInt(checkServices.rows[0].count, 10) === 0) {
      const defaultServices = [
        { name: "PREMIUM: [СТРИЖКА + БОРОДА + УКЛАДКА + SPA]", price: "1500 ГРН", duration: 90, category: "premium", description: "Повний комплекс догляду з королівським розслабленням SPA", barber_id: "all", image_url: "/gallery/gallery_1.jpg" },
        { name: "PREMIUM+ [РОЗШИРЕНИЙ SPA ДОГЛЯД]", price: "1700 ГРН", duration: 120, category: "premium", description: "Максимальний комплекс з преміальною косметикою та масажем", barber_id: "all", image_url: "/gallery/gallery_2.jpg" },
        { name: "КОРОЛІВСЬКЕ ГОЛІННЯ ГОЛОВИ І БОРОДИ", price: "1200 ГРН", duration: 75, category: "premium", description: "Традиційне гоління небезпечною бритвою з гарячими рушниками", barber_id: "all", image_url: "/gallery/gallery_3.jpg" },
        { name: "SPA ДЛЯ ОБЛИЧЧЯ", price: "600-700 ГРН", duration: 30, category: "premium", description: "Очищення, скрабування, чорна маска та зволоження шкіри обличчя", barber_id: "all", image_url: "/gallery/gallery_4.jpg" },

        { name: "СТРИЖКА [НОЖНИЦІ + МАШИНКА]", price: "700 ГРН", duration: 45, category: "haircuts", description: "Класична або сучасна чоловіча стрижка з миттям та укладкою", barber_id: "all", image_url: "/gallery/gallery_5.jpg" },
        { name: "СТРИЖКА [ПІД МАШИНКУ | ОДНА НАСАДКА]", price: "500 ГРН", duration: 30, category: "haircuts", description: "Швидка та акуратна стрижка під одну насадку машинки", barber_id: "all", image_url: "/gallery/gallery_6.jpg" },
        { name: "СТРИЖКА [НОЖНИЦІ]", price: "800 ГРН", duration: 60, category: "haircuts", description: "Повна стрижка виключно ножицями для складної текстури волосся", barber_id: "all", image_url: "/gallery/gallery_1.jpg" },
        { name: "СТРИЖКА + БОРОДА [ТРИМЕР + ШЕЙВЕР]", price: "1000 ГРН", duration: 60, category: "haircuts", description: "Комплекс: стильна стрижка та оформлення бороди тримером і шейвером", barber_id: "all", image_url: "/gallery/gallery_2.jpg" },
        { name: "СТРИЖКА + БОРОДА + КОРОЛІВСЬКЕ ГОЛІННЯ", price: "1200 ГРН", duration: 75, category: "haircuts", description: "Стрижка та традиційне гоління бороди з розпарюванням", barber_id: "all", image_url: "/gallery/gallery_3.jpg" },
        { name: "СТРИЖКА [ТАТО + СИН]", price: "1100 ГРН", duration: 90, category: "haircuts", description: "Спільний візит батька і сина (до 12 років) за спеціальною ціною", barber_id: "all", image_url: "/gallery/gallery_4.jpg" },

        { name: "МОДЕЛЮВАННЯ БОРОДИ", price: "400 ГРН", duration: 30, category: "beard", description: "Надання форми бороді та вусам, контур та догляд олійками", barber_id: "all", image_url: "/gallery/gallery_5.jpg" },
        { name: "КАМУФЛЯЖ БОРОДИ", price: "550-650 ГРН", duration: 30, category: "beard", description: "Тонування сивини або надання бороді густішого й рівномірного кольору", barber_id: "all", image_url: "/gallery/gallery_6.jpg" },
        { name: "КАМУФЛЯЖ ГОЛОВИ", price: "600-700 ГРН", duration: 45, category: "beard", description: "Природне тонування волосся на голові без ефекту пофарбованості", barber_id: "all", image_url: "/gallery/gallery_1.jpg" },
        { name: "ГОЛІННЯ ШЕЙВЕРОМ", price: "450 ГРН", duration: 30, category: "beard", description: "Гладке гоління професійним шейвером для ідеального результату", barber_id: "all", image_url: "/gallery/gallery_2.jpg" },
        { name: "КОРОЛІВСЬКЕ ГОЛІННЯ ГОЛОВИ", price: "700 ГРН", duration: 45, category: "beard", description: "Традиційне гоління голови небезпечною бритвою з гарячим компресом", barber_id: "all", image_url: "/gallery/gallery_3.jpg" },

        { name: "ДИТЯЧА СТРИЖКА", price: "600 ГРН", duration: 45, category: "additional", description: "Стрижка для хлопчиків до 12 років від досвідчених майстрів", barber_id: "all", image_url: "/gallery/gallery_4.jpg" },
        { name: "ОКАНТОВКА | КОРЕКЦІЯ", price: "250 ГРН", duration: 20, category: "additional", description: "Оновлення контурів стрижки, шиї та скронь", barber_id: "all", image_url: "/gallery/gallery_5.jpg" },
        { name: "WAX | ДЕПІЛЯЦІЯ [ВУСА, ШИЯ, ВУХА]", price: "200-250 ГРН", duration: 15, category: "additional", description: "Видалення небажаного волосся гарячим воском для чистоти ліній", barber_id: "all", image_url: "/gallery/gallery_6.jpg" }
      ];

      for (const s of defaultServices) {
        await pool.query(
          `INSERT INTO services (name, price, duration, category, description, barber_id, image_url) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [s.name, s.price, s.duration, s.category, s.description, s.barber_id, s.image_url]
        );
      }
      console.log('Seeded default services successfully');
    }

    console.log('Database initialized successfully');
  } catch (err) {
    initPromise = null;
    console.error('Database Init Error:', err);
    throw err;
  }
};

export function ensureBaseDB(): Promise<void> {
  if (!initPromise) {
    initPromise = initDB();
  }
  return initPromise;
}

// Базові таблиці створюються один раз на процес. Розширена схема бек-офісу
// (src/lib/schema.ts) чекає на завершення цієї ініціалізації.
export const dbReady = process.env.DATABASE_URL ? ensureBaseDB().catch(() => {}) : Promise.resolve();

export default pool;

const { Pool } = require('pg');

const pool = new Pool({
  connectionString: 'postgresql://neondb_owner:npg_OEXY3pBDNRv0@ep-bitter-rain-asbup85v.c-4.eu-central-1.aws.neon.tech/neondb?sslmode=require'
});

async function run() {
  try {
    console.log('Ensuring table schema and columns exist...');
    await pool.query(`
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

    console.log('Clearing old sample services...');
    await pool.query('DELETE FROM services;');

    const services = [
      // 🏆 ПРЕМІУМ ТА КОМПЛЕКСИ
      {
        name: "PREMIUM: [СТРИЖКА + БОРОДА + УКЛАДКА + SPA]",
        price: "1500 ГРН (Топ: 1500 / Майстер: 1300)",
        duration: 90,
        category: "premium",
        description: "Королівський комплекс: стрижка, моделювання бороди, гарячий рушник, професійна укладка та розслаблюючий SPA догляд",
        barber_id: "all",
        image_url: "/gallery/gallery_1.jpg"
      },
      {
        name: "PREMIUM+ [РОЗШИРЕНИЙ SPA ДОГЛЯД]",
        price: "1700 ГРН (Топ: 1700 / Майстер: 1500)",
        duration: 120,
        category: "premium",
        description: "Максимальний комплекс: стрижка, борода, розширений SPA масаж обличчя з преміальною косметикою",
        barber_id: "all",
        image_url: "/gallery/gallery_2.jpg"
      },
      {
        name: "КОРОЛІВСЬКЕ ГОЛІННЯ ГОЛОВИ І БОРОДИ",
        price: "1200 ГРН (Топ: 1200 / Майстер: 1000)",
        duration: 75,
        category: "premium",
        description: "Традиційне гоління небезпечною бритвою з розпарюванням гарячими рушниками та аромамаслами",
        barber_id: "all",
        image_url: "/gallery/gallery_3.jpg"
      },
      {
        name: "SPA ДЛЯ ОБЛИЧЧЯ",
        price: "600-700 ГРН",
        duration: 30,
        category: "premium",
        description: "Глибоке очищення, скрабування, чорна маска та інтенсивне зволоження шкіри обличчя",
        barber_id: "all",
        image_url: "/gallery/gallery_4.jpg"
      },

      // ✂️ СТРИЖКИ ЧОЛОВІЧІ (Майстер)
      {
        name: "ЧОЛОВІЧА СТРИЖКА [Майстер]",
        price: "600 ГРН",
        duration: 45,
        category: "haircuts",
        description: "Класична або сучасна стрижка з миттям та укладкою.",
        barber_id: "all",
        image_url: "/gallery/gallery_5.jpg"
      },
      {
        name: "ЧОЛОВІЧА СТРИЖКА НОЖИЦЯМИ [Майстер]",
        price: "650 ГРН",
        duration: 60,
        category: "haircuts",
        description: "Повністю ножична техніка.",
        barber_id: "all",
        image_url: "/gallery/gallery_1.jpg"
      },
      {
        name: "СТРИЖКА ПІД ОДНУ НАСАДКУ [Майстер]",
        price: "500 ГРН",
        duration: 30,
        category: "haircuts",
        description: "Швидка та точна стрижка машиною.",
        barber_id: "all",
        image_url: "/gallery/gallery_6.jpg"
      },
      {
        name: "ЧОЛОВІЧА СТРИЖКА + БОРОДА [Майстер]",
        price: "800 ГРН",
        duration: 60,
        category: "haircuts",
        description: "Комплексний догляд за зачіскою та бородою.",
        barber_id: "all",
        image_url: "/gallery/gallery_2.jpg"
      },

      // ✂️ СТРИЖКИ ЧОЛОВІЧІ (Топ/Барбер)
      {
        name: "ЧОЛОВІЧА СТРИЖКА [Топ-Барбер]",
        price: "700 ГРН",
        duration: 45,
        category: "haircuts",
        description: "Класична або сучасна стрижка з миттям та укладкою від топ-майстра.",
        barber_id: "all",
        image_url: "/gallery/gallery_5.jpg"
      },
      {
        name: "ЧОЛОВІЧА СТРИЖКА НОЖИЦЯМИ [Топ-Барбер]",
        price: "800 ГРН",
        duration: 60,
        category: "haircuts",
        description: "Повністю ножична техніка від топ-майстра.",
        barber_id: "all",
        image_url: "/gallery/gallery_1.jpg"
      },
      {
        name: "ЧОЛОВІЧА СТРИЖКА + БОРОДА [Топ-Барбер]",
        price: "1000 ГРН",
        duration: 60,
        category: "haircuts",
        description: "Комплексний догляд за зачіскою та бородою від топ-майстра.",
        barber_id: "all",
        image_url: "/gallery/gallery_2.jpg"
      },
      {
        name: "СТРИЖКА + БОРОДА + КОРОЛІВСЬКЕ ГОЛІННЯ",
        price: "1200 ГРН",
        duration: 75,
        category: "haircuts",
        description: "Стрижка та традиційне гоління з розпарюванням",
        barber_id: "all",
        image_url: "/gallery/gallery_3.jpg"
      },
      {
        name: "СТРИЖКА [ТАТО + СИН]",
        price: "1100 ГРН",
        duration: 90,
        category: "haircuts",
        description: "Спільний візит та стиль для батька і сина.",
        barber_id: "all",
        image_url: "/gallery/gallery_4.jpg"
      },

      // 🧔 БОРОДА + ГОЛІННЯ
      {
        name: "МОДЕЛЮВАННЯ БОРОДИ",
        price: "400 ГРН",
        duration: 30,
        category: "beard",
        description: "Форма, контур та догляд преміальною олією.",
        barber_id: "all",
        image_url: "/gallery/gallery_5.jpg"
      },
      {
        name: "КАМУФЛЯЖ БОРОДИ",
        price: "550-650 ГРН",
        duration: 30,
        category: "beard",
        description: "Тонування сивини або надання бороді густішого, рівномірного та природного відтінку",
        barber_id: "all",
        image_url: "/gallery/gallery_6.jpg"
      },
      {
        name: "КАМУФЛЯЖ ГОЛОВИ",
        price: "600-700 ГРН",
        duration: 45,
        category: "beard",
        description: "Природне тонування волосся на голові без ефекту пофарбованості",
        barber_id: "all",
        image_url: "/gallery/gallery_1.jpg"
      },
      {
        name: "ГОЛІННЯ ШЕЙВЕРОМ",
        price: "450 ГРН",
        duration: 30,
        category: "beard",
        description: "Бездоганно гладке гоління професійним шейвером без подразнення",
        barber_id: "all",
        image_url: "/gallery/gallery_2.jpg"
      },
      {
        name: "КОРОЛІВСЬКЕ ГОЛІННЯ ГОЛОВИ",
        price: "700 ГРН",
        duration: 45,
        category: "beard",
        description: "Гоління голови небезпечною бритвою з попереднім розпарюванням та доглядом",
        barber_id: "all",
        image_url: "/gallery/gallery_3.jpg"
      },

      // ⚡ ДОДАТКОВО
      {
        name: "ДИТЯЧА СТРИЖКА [Майстер]",
        price: "500 ГРН",
        duration: 45,
        category: "additional",
        description: "Для юних джентльменів до 12 років.",
        barber_id: "all",
        image_url: "/gallery/gallery_4.jpg"
      },
      {
        name: "ДИТЯЧА СТРИЖКА [Топ-Барбер]",
        price: "600 ГРН",
        duration: 45,
        category: "additional",
        description: "Для юних джентльменів до 12 років від топ-майстра.",
        barber_id: "all",
        image_url: "/gallery/gallery_4.jpg"
      },
      {
        name: "ОКАНТОВКА | КОРЕКЦІЯ",
        price: "250 ГРН",
        duration: 20,
        category: "additional",
        description: "Оновлення чіткого контуру стрижки, лінії скронь та шиї",
        barber_id: "all",
        image_url: "/gallery/gallery_5.jpg"
      },
      {
        name: "WAX | ДЕПІЛЯЦІЯ [ВУСА, ШИЯ, ВУХА]",
        price: "200-250 ГРН",
        duration: 15,
        category: "additional",
        description: "Видалення небажаного волосся гарячим воском для бездоганної чистоти ліній.",
        barber_id: "all",
        image_url: "/gallery/gallery_6.jpg"
      }
    ];

    for (const s of services) {
      await pool.query(
        `INSERT INTO services (name, price, duration, category, description, barber_id, image_url) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [s.name, s.price, s.duration, s.category, s.description, s.barber_id, s.image_url]
      );
    }

    console.log('Successfully seeded 18 authentic Eleven Barbershop services!');
  } catch (err) {
    console.error('Seeding error:', err);
  } finally {
    await pool.end();
  }
}

run();

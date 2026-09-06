/**
 * Наповнює склад типовими витратниками барбершопу і прив'язує
 * технологічні карти до послуг за збігом у назві.
 *
 * Запуск:  node seed-inventory.js
 * Потрібна змінна оточення DATABASE_URL (береться з .env.local або з панелі Render).
 *
 * Скрипт ідемпотентний: повторний запуск не задвоїть позиції й не зіпсує залишки.
 */

const { Pool } = require('pg');

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error('Не задано DATABASE_URL. Приклад: DATABASE_URL="postgres://..." node seed-inventory.js');
  process.exit(1);
}

const pool = new Pool({ connectionString });

// name, unit, стартовий залишок, критичний мінімум, собівартість за одиницю
const ITEMS = [
  ['Лезо для небезпечної бритви', 'шт', 200, 40, 4.5],
  ['Гель для гоління', 'мл', 3000, 500, 0.35],
  ['Крем після гоління', 'г', 1500, 300, 0.9],
  ['Гарячий рушник (одноразовий)', 'шт', 300, 60, 6],
  ['Шампунь', 'мл', 5000, 800, 0.28],
  ['Кондиціонер', 'мл', 3000, 500, 0.32],
  ['Тальк', 'г', 800, 150, 0.5],
  ['Віск для укладки', 'г', 900, 150, 2.4],
  ['Одноразовий комір', 'шт', 500, 100, 1.2],
  ['Барвник для камуфляжу', 'г', 600, 120, 3.8],
  ['Оксид 3%', 'мл', 2000, 400, 0.4],
  ['Віск для депіляції', 'г', 1000, 200, 0.6],
  ['Маска для обличчя', 'мл', 800, 150, 1.6],
];

// Технологічні карти: [ключове слово в назві послуги, [[позиція, кількість], …]]
const RECIPES = [
  ['КОРОЛІВСЬКЕ ГОЛІННЯ ГОЛОВИ І БОРОДИ', [
    ['Лезо для небезпечної бритви', 2],
    ['Гель для гоління', 25],
    ['Крем після гоління', 8],
    ['Гарячий рушник (одноразовий)', 2],
    ['Одноразовий комір', 1],
  ]],
  ['КОРОЛІВСЬКЕ ГОЛІННЯ ГОЛОВИ', [
    ['Лезо для небезпечної бритви', 1],
    ['Гель для гоління', 15],
    ['Крем після гоління', 5],
    ['Гарячий рушник (одноразовий)', 1],
    ['Одноразовий комір', 1],
  ]],
  ['ГОЛІННЯ ШЕЙВЕРОМ', [
    ['Гель для гоління', 10],
    ['Крем після гоління', 4],
    ['Одноразовий комір', 1],
  ]],
  ['СТРИЖКА', [
    ['Шампунь', 15],
    ['Кондиціонер', 10],
    ['Віск для укладки', 4],
    ['Одноразовий комір', 1],
  ]],
  ['КАМУФЛЯЖ', [
    ['Барвник для камуфляжу', 10],
    ['Оксид 3%', 20],
    ['Одноразовий комір', 1],
  ]],
  ['WAX', [['Віск для депіляції', 20]]],
  ['SPA ДЛЯ ОБЛИЧЧЯ', [
    ['Маска для обличчя', 15],
    ['Гарячий рушник (одноразовий)', 1],
    ['Крем після гоління', 5],
  ]],
];

async function run() {
  const tables = await pool.query(`SELECT to_regclass('public.inventory_items') AS t`);
  if (!tables.rows[0].t) {
    console.error(
      'Таблиць складу ще немає. Запустіть застосунок і відкрийте /admin (вкладка «Склад») —\n' +
        'схема створиться автоматично, після чого повторіть цей скрипт.'
    );
    await pool.end();
    process.exit(1);
  }

  const ids = new Map();

  for (const [name, unit, stock, min, cost] of ITEMS) {
    const existing = await pool.query(`SELECT id FROM inventory_items WHERE name = $1`, [name]);
    if (existing.rows.length) {
      ids.set(name, existing.rows[0].id);
      continue;
    }
    const res = await pool.query(
      `INSERT INTO inventory_items (name, unit, stock, min_stock, cost_per_unit)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [name, unit, stock, min, cost]
    );
    ids.set(name, res.rows[0].id);
    await pool.query(
      `INSERT INTO inventory_moves (item_id, delta, reason, author) VALUES ($1, $2, 'initial', 'seed')`,
      [res.rows[0].id, stock]
    );
    console.log(`+ ${name}`);
  }

  let linked = 0;
  for (const [keyword, lines] of RECIPES) {
    const services = await pool.query(`SELECT id, name FROM services WHERE name ILIKE $1`, [`%${keyword}%`]);

    for (const service of services.rows) {
      // Точніший збіг уже міг створити карту — не перезаписуємо її
      const has = await pool.query(`SELECT 1 FROM service_recipes WHERE service_id = $1 LIMIT 1`, [service.id]);
      if (has.rows.length) continue;

      for (const [itemName, qty] of lines) {
        const itemId = ids.get(itemName);
        if (!itemId) continue;
        await pool.query(
          `INSERT INTO service_recipes (service_id, item_id, qty) VALUES ($1, $2, $3)
           ON CONFLICT (service_id, item_id) DO UPDATE SET qty = EXCLUDED.qty`,
          [service.id, itemId, qty]
        );
      }
      linked += 1;
      console.log(`  техкарта -> ${service.name}`);
    }
  }

  console.log(`\nГотово. Позицій на складі: ${ids.size}. Створено техкарт: ${linked}.`);
  await pool.end();
}

run().catch(async (err) => {
  console.error(err);
  await pool.end();
  process.exit(1);
});

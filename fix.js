const { Pool } = require('pg');
const pool = new Pool({ connectionString: 'postgresql://neondb_owner:npg_OEXY3pBDNRv0@ep-bitter-rain-asbup85v.c-4.eu-central-1.aws.neon.tech/neondb?sslmode=require' });
async function fix() {
  await pool.query("UPDATE services SET name = REPLACE(name, ' [Топ-Барбер]', ''), barber_id = '2' WHERE name LIKE '%[Топ-Барбер]%'");
  await pool.query("UPDATE services SET name = REPLACE(name, ' [Майстер]', ''), barber_id = '7' WHERE name LIKE '%[Майстер]%'");
  console.log('Fixed services!');
  pool.end();
}
fix();

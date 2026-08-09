const { Pool } = require('pg');
const pool = new Pool({
  connectionString: 'postgresql://neondb_owner:npg_OEXY3pBDNRv0@ep-bitter-rain-asbup85v.c-4.eu-central-1.aws.neon.tech/neondb?sslmode=require'
});

async function run() {
  try {
    await pool.query(`ALTER TABLE barbers ADD COLUMN IF NOT EXISTS days_off TEXT DEFAULT '';`);
    console.log('Migration successful');
  } catch (err) {
    console.error(err);
  } finally {
    await pool.end();
  }
}
run();

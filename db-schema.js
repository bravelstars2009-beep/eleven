const { Pool } = require('pg');
const pool = new Pool({ connectionString: 'postgresql://neondb_owner:npg_OEXY3pBDNRv0@ep-bitter-rain-asbup85v.c-4.eu-central-1.aws.neon.tech/neondb?sslmode=require' });
pool.query("SELECT column_name FROM information_schema.columns WHERE table_name='telegram_links'").then(res => { 
  console.log('telegram_links:', res.rows.map(r => r.column_name)); 
  return pool.query("SELECT column_name FROM information_schema.columns WHERE table_name='bookings'");
}).then(res => {
  console.log('bookings:', res.rows.map(r => r.column_name));
  pool.end(); 
});

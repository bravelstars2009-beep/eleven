const { Pool } = require('pg');
const pool = new Pool({ connectionString: 'postgresql://neondb_owner:npg_OEXY3pBDNRv0@ep-bitter-rain-asbup85v.c-4.eu-central-1.aws.neon.tech/neondb?sslmode=require' });
pool.query("UPDATE services SET duration = CEIL(CAST(duration AS numeric) / 30) * 30 WHERE CAST(duration AS numeric) % 30 != 0")
  .then(res => { console.log('Updated rows:', res.rowCount); pool.end(); })
  .catch(e => { console.error(e); pool.end(); });

const { Pool } = require('pg');
const pool = new Pool({ connectionString: 'postgresql://neondb_owner:npg_OEXY3pBDNRv0@ep-bitter-rain-asbup85v.c-4.eu-central-1.aws.neon.tech/neondb?sslmode=require' });
pool.query('SELECT id, name, title FROM barbers').then(res => { console.log(res.rows); pool.end(); }).catch(e => console.error(e));

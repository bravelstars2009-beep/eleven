const { Pool } = require('pg');

const pool = new Pool({
  connectionString: 'postgresql://neondb_owner:npg_OEXY3pBDNRv0@ep-bitter-rain-asbup85v.c-4.eu-central-1.aws.neon.tech/neondb?sslmode=require'
});

async function run() {
  try {
    console.log('Creating push_subscriptions table...');
    await pool.query(`
      CREATE TABLE IF NOT EXISTS push_subscriptions (
        id SERIAL PRIMARY KEY,
        user_id TEXT,
        role TEXT DEFAULT 'client',
        endpoint TEXT UNIQUE NOT NULL,
        p256dh TEXT NOT NULL,
        auth TEXT NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    
    console.log('Adding notification settings to site_settings...');
    // Setting default to false so all admins get it, can be toggled to true if only liliya
    await pool.query(`
      INSERT INTO site_settings (key, value) 
      VALUES ('admin_notify_only_liliya', 'false')
      ON CONFLICT (key) DO NOTHING;
    `);

    // Ensure users have notifications_enabled
    console.log('Updating users table if exists...');
    await pool.query(`
      ALTER TABLE users ADD COLUMN IF NOT EXISTS push_enabled BOOLEAN DEFAULT true;
    `).catch(e => console.log("Users table might not exist or err:", e.message));

    console.log('Done!');
  } catch (e) {
    console.error(e);
  } finally {
    pool.end();
  }
}
run();

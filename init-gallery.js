const { Pool } = require('pg');
const pool = new Pool({ connectionString: 'postgresql://neondb_owner:npg_OEXY3pBDNRv0@ep-bitter-rain-asbup85v.c-4.eu-central-1.aws.neon.tech/neondb?sslmode=require' });

async function run() {
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS gallery (
        id SERIAL PRIMARY KEY,
        type VARCHAR(50) NOT NULL DEFAULT 'image',
        src TEXT NOT NULL,
        title VARCHAR(255) DEFAULT '',
        subtitle VARCHAR(255) DEFAULT '',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    
    // Insert initial hardcoded items so the gallery isn't empty
    const check = await pool.query('SELECT count(*) FROM gallery');
    if (parseInt(check.rows[0].count) === 0) {
      await pool.query(`
        INSERT INTO gallery (type, src, title, subtitle) VALUES
        ('image', '/gallery/gallery_1.jpg', 'Преміальна косметика', 'Професійний догляд для чоловіків'),
        ('image', '/gallery/gallery_2.jpg', 'Чоловічі шампуні та стайлінг', 'Тільки брендові засоби'),
        ('video', '/gallery/gallery_video_1.mp4', 'Атмосфера Eleven Reels', 'Дивитись відео зі звуком'),
        ('image', '/gallery/gallery_3.jpg', 'Робоче місце майстра', 'Комфорт та естетика в кожній деталі'),
        ('image', '/gallery/gallery_4.jpg', 'Комфорт у кріслі Eleven', 'Релакс та відпочинок у салоні'),
        ('video', '/gallery/gallery_video_2.mp4', 'Майстерність у деталях', 'Дивитись процес роботи'),
        ('image', '/gallery/gallery_5.jpg', 'Наш барбершоп Eleven', 'Стильний фасад та вивіска'),
        ('image', '/gallery/gallery_6.jpg', 'Інтер''єр Eleven', 'Ваш чоловічий клуб');
      `);
    }

    // Insert hero settings if they don't exist
    await pool.query(`
      INSERT INTO site_settings (key, value)
      VALUES 
        ('hero_title', 'Твій стиль.<br/><em>Твої правила.</em>'),
        ('hero_description', 'Не ховайся від світу. Дивись йому прямо в очі. Запишись онлайн за 1 хвилину.')
      ON CONFLICT (key) DO NOTHING;
    `);

    console.log('Done creating table and inserting data');
  } catch(e) {
    console.error(e);
  } finally {
    pool.end();
  }
}
run();

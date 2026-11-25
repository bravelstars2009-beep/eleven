import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth/next';
import crypto from 'crypto';
import db from '@/lib/db';

export const dynamic = 'force-dynamic';

export async function GET() {
  const session = await getServerSession();
  const email = session?.user?.email;

  if (!email) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    // Очищаємо прострочені коди верифікації старше 2 годин
    await db
      .query(`DELETE FROM verification_codes WHERE createdAt < NOW() - INTERVAL '2 hours'`)
      .catch(() => {});

    // Перевіряємо, чи вже привʼязаний цей email
    const linkRes = await db.query(`SELECT telegramId FROM telegram_links WHERE lower(email) = lower($1)`, [email]);
    if (linkRes.rows.length > 0) {
      return NextResponse.json({ isVerified: true });
    }

    // Якщо ні — повертаємо активний або генеруємо криптостійкий токен (128 біт)
    const codeRes = await db.query(`SELECT code FROM verification_codes WHERE lower(email) = lower($1)`, [email]);
    let code = '';

    if (codeRes.rows.length > 0) {
      code = codeRes.rows[0].code;
    } else {
      code = crypto.randomBytes(16).toString('hex');
      await db.query(
        `INSERT INTO verification_codes (code, email) VALUES ($1, $2)
         ON CONFLICT (email) DO UPDATE SET code = EXCLUDED.code, createdAt = CURRENT_TIMESTAMP`,
        [code, email]
      );
    }

    return NextResponse.json({ isVerified: false, code });
  } catch (error) {
    console.error('Status Error:', error);
    return NextResponse.json({ error: 'Internal error' }, { status: 500 });
  }
}

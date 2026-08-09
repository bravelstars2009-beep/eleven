import { NextResponse } from 'next/server';
import db from '@/lib/db';
import crypto from 'crypto';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const email = searchParams.get('email');

  if (!email) {
    return NextResponse.json({ error: 'Missing email' }, { status: 400 });
  }

  try {
    // Проверяем, привязан ли уже этот email
    const linkRes = await db.query(`SELECT telegramId FROM telegram_links WHERE email = $1`, [email]);
    if (linkRes.rows.length > 0) {
      return NextResponse.json({ isVerified: true });
    }

    // Если нет, проверяем, есть ли уже сгенерированный код
    const codeRes = await db.query(`SELECT code FROM verification_codes WHERE email = $1`, [email]);
    let code = '';
    
    if (codeRes.rows.length > 0) {
      code = codeRes.rows[0].code;
    } else {
      // Генерируем новый 6-значный код
      code = Math.floor(100000 + Math.random() * 900000).toString();
      await db.query(`INSERT INTO verification_codes (code, email) VALUES ($1, $2)`, [code, email]);
    }

    return NextResponse.json({ isVerified: false, code });
  } catch (error) {
    console.error('Status Error:', error);
    return NextResponse.json({ error: 'Internal error' }, { status: 500 });
  }
}

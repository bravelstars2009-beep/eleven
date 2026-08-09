import { NextResponse } from 'next/server';
import db from '@/lib/db';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    await db.query('DELETE FROM telegram_links');
    return NextResponse.json({ ok: true, message: 'All Telegram links cleared for testing.' });
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: 'Internal error' }, { status: 500 });
  }
}

import { NextResponse } from 'next/server';
import db from '@/lib/db';
import { requireAdmin } from '@/lib/auth';

export const dynamic = 'force-dynamic';

/**
 * Скидання всіх Telegram-привʼязок. Розриває верифікацію для КОЖНОГО клієнта,
 * тому доступно лише адміністратору і лише через POST.
 */
export async function POST() {
  if (!(await requireAdmin())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const res = await db.query('DELETE FROM telegram_links');
    return NextResponse.json({ ok: true, cleared: res.rowCount });
  } catch (error) {
    console.error('Clear error:', error);
    return NextResponse.json({ error: 'Internal error' }, { status: 500 });
  }
}

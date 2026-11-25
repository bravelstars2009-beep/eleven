import { NextResponse } from 'next/server';
import db from '@/lib/db';
import { ensureSchema } from '@/lib/schema';
import { notifyBookingCancelled } from '@/lib/notifications';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    await ensureSchema();
    const body = await request.json();
    const { id, customerEmail } = body;

    if (!id || !customerEmail) {
      return NextResponse.json({ error: 'Missing id or email' }, { status: 400 });
    }

    const result = await db.query(
      `UPDATE bookings
       SET status = 'cancelled'
       WHERE id = $1 AND customerEmail = $2 AND status = 'active'
       RETURNING id`,
      [id, customerEmail]
    );

    if (result.rowCount === 0) {
      return NextResponse.json({ error: 'Активний запис не знайдено' }, { status: 404 });
    }

    // Повідомляємо майстра та адміністрацію, що слот звільнився
    notifyBookingCancelled(Number(result.rows[0].id)).catch((e) =>
      console.error('TG cancel notify failed:', e)
    );

    return NextResponse.json({ success: true, message: 'Запис скасовано' });
  } catch (error) {
    console.error('Cancel Error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

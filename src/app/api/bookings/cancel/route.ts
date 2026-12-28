import { NextResponse } from 'next/server';
import db from '@/lib/db';
import { ensureSchema } from '@/lib/schema';
import { notifyBookingCancelled } from '@/lib/notifications';
import { getCurrentClient } from '@/lib/client-session';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    const client = await getCurrentClient();
    if (!client) {
      return NextResponse.json({ error: 'Необхідно увійти в акаунт' }, { status: 401 });
    }
    const customerEmail = client.email;

    await ensureSchema();
    const body = await request.json();
    const id = Number(body?.id);

    if (!id || !Number.isInteger(id)) {
      return NextResponse.json({ error: 'Некоректний номер запису' }, { status: 400 });
    }

    // Скасовувати можна виключно власний активний запис поточної сесії
    const result = await db.query(
      `UPDATE bookings
       SET status = 'cancelled'
       WHERE id = $1 AND lower(customerEmail) = lower($2) AND status = 'active'
       RETURNING id`,
      [id, customerEmail]
    );

    if (result.rowCount === 0) {
      return NextResponse.json({ error: 'Активний запис не знайдено' }, { status: 404 });
    }

    await notifyBookingCancelled(Number(result.rows[0].id), { cancelledBy: 'Клієнт' }).catch((e) =>
      console.error('TG cancel notify failed:', e)
    );

    return NextResponse.json({ success: true, message: 'Запис скасовано' });
  } catch (error) {
    console.error('Cancel Error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

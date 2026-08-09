import { NextResponse } from 'next/server';
import db from '@/lib/db';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { id, customerEmail } = body;

    if (!id || !customerEmail) {
      return NextResponse.json({ error: 'Missing id or email' }, { status: 400 });
    }

    const result = await db.query(`
      UPDATE bookings 
      SET status = 'cancelled' 
      WHERE id = $1 AND customerEmail = $2 AND status = 'active'
    `, [id, customerEmail]);
    
    if (result.rowCount === 0) {
      return NextResponse.json({ error: 'Активная запись не найдена' }, { status: 404 });
    }

    return NextResponse.json({ success: true, message: 'Запись отменена' });
  } catch (error) {
    console.error('Cancel Error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

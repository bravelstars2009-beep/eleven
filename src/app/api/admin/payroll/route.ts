import { NextRequest, NextResponse } from 'next/server';
import pool from '@/lib/db';
import { ensureSchema } from '@/lib/schema';
import { requirePerm } from '@/lib/auth';
import { computePayroll, monthBounds, ENTRY_KINDS } from '@/lib/payroll';
import { toNumber } from '@/lib/money';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  if (!(await requirePerm('payroll.view.all'))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    await ensureSchema();
    const { searchParams } = new URL(req.url);
    const bounds = monthBounds();

    const result = await computePayroll({
      from: searchParams.get('from') || bounds.from,
      to: searchParams.get('to') || bounds.to,
      barberId: searchParams.get('barberId'),
    });

    return NextResponse.json(result);
  } catch (err) {
    console.error('Payroll GET error:', err);
    return NextResponse.json({ error: 'Не вдалося порахувати зарплату' }, { status: 500 });
  }
}

/** Премія, штраф, аванс або остаточна виплата. */
export async function POST(req: NextRequest) {
  const staff = await requirePerm('payroll.manage');
  if (!staff) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    await ensureSchema();
    const { barberId, date, kind, amount, note } = await req.json();

    if (!barberId || !date || !ENTRY_KINDS.includes(kind)) {
      return NextResponse.json({ error: 'Вкажіть майстра, дату та тип операції' }, { status: 400 });
    }
    const value = Math.abs(toNumber(amount));
    if (!value) return NextResponse.json({ error: 'Сума має бути більшою за нуль' }, { status: 400 });

    await pool.query(
      `INSERT INTO payroll_entries (barber_id, date, kind, amount, note, author)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [String(barberId), date, kind, value, note || null, staff.email]
    );

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error('Payroll POST error:', err);
    return NextResponse.json({ error: 'Не вдалося зберегти операцію' }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  if (!(await requirePerm('payroll.manage'))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    await ensureSchema();
    const id = new URL(req.url).searchParams.get('id');
    if (!id) return NextResponse.json({ error: 'Не вказано id' }, { status: 400 });
    await pool.query(`DELETE FROM payroll_entries WHERE id = $1`, [id]);
    return NextResponse.json({ success: true });
  } catch (err) {
    console.error('Payroll DELETE error:', err);
    return NextResponse.json({ error: 'Не вдалося видалити операцію' }, { status: 500 });
  }
}

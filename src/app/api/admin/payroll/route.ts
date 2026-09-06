import { NextRequest, NextResponse } from 'next/server';
import pool from '@/lib/db';
import { ensureSchema } from '@/lib/schema';
import { requirePerm } from '@/lib/auth';
import { computePayroll, monthBounds, ENTRY_KINDS } from '@/lib/payroll';
import { toNumber } from '@/lib/money';
import { recordTransaction, removePayrollExpense, defaultAccountId } from '@/lib/finance';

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
    const { barberId, date, kind, amount, note, accountId } = await req.json();

    if (!barberId || !date || !ENTRY_KINDS.includes(kind)) {
      return NextResponse.json({ error: 'Вкажіть майстра, дату та тип операції' }, { status: 400 });
    }
    const value = Math.abs(toNumber(amount));
    if (!value) return NextResponse.json({ error: 'Сума має бути більшою за нуль' }, { status: 400 });

    const { rows } = await pool.query(
      `INSERT INTO payroll_entries (barber_id, date, kind, amount, note, author)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [String(barberId), date, kind, value, note || null, staff.email]
    );
    const entryId = Number(rows[0].id);

    // Аванс і виплата — це реальні гроші з каси. Премія та штраф лише
    // змінюють нарахування і в касі не відображаються.
    let cashAccountId: number | null = null;
    if (kind === 'advance' || kind === 'payout') {
      cashAccountId = accountId ? Number(accountId) : await defaultAccountId();
      if (cashAccountId) {
        await recordTransaction({
          accountId: cashAccountId,
          direction: 'expense',
          amount: value,
          categoryKey: 'salary',
          barberId: String(barberId),
          payrollEntryId: entryId,
          note: note || (kind === 'advance' ? 'Аванс' : 'Виплата зарплати'),
          date,
          author: staff.email,
        }).catch((e) => console.error('Cash payout failed:', e));
      }
    }

    return NextResponse.json({ success: true, id: entryId, cashAccountId });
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
    // Разом із операцією прибираємо і рух по касі, щоб залишок не розʼїхався
    await removePayrollExpense(Number(id)).catch((e) => console.error('Cash revert failed:', e));
    await pool.query(`DELETE FROM payroll_entries WHERE id = $1`, [id]);
    return NextResponse.json({ success: true });
  } catch (err) {
    console.error('Payroll DELETE error:', err);
    return NextResponse.json({ error: 'Не вдалося видалити операцію' }, { status: 500 });
  }
}

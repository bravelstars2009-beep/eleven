import { NextRequest, NextResponse } from 'next/server';
import pool from '@/lib/db';
import { ensureSchema } from '@/lib/schema';
import { requirePerm } from '@/lib/auth';
import { computePayroll, monthBounds, ENTRY_KINDS } from '@/lib/payroll';
import { toNumber, round2 } from '@/lib/money';
import { recordTransaction, removePayrollExpense, defaultAccountId } from '@/lib/finance';
import { resolveBranch } from '@/lib/branches';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const staff = await requirePerm('payroll.view.all');
  if (!staff) {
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
      branchId: resolveBranch(searchParams.get('branchId'), staff.branchId),
    });

    const { rows: recurring } = await pool.query(
      `SELECT r.*, br.name AS barber_name
       FROM payroll_recurring r
       LEFT JOIN barbers br ON br.id::text = r.barber_id
       WHERE r.active = true
       ORDER BY r.barber_id ASC, r.id ASC`
    );

    return NextResponse.json({
      ...result,
      recurring: recurring.map((r) => ({
        id: Number(r.id),
        barberId: String(r.barber_id),
        barberName: r.barber_name,
        kind: r.kind,
        amount: round2(toNumber(r.amount)),
        note: r.note || '',
      })),
    });
  } catch (err) {
    console.error('Payroll GET error:', err);
    return NextResponse.json({ error: 'Не вдалося порахувати зарплату' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const staff = await requirePerm('payroll.manage');
  if (!staff) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    await ensureSchema();
    const body = await req.json();

    /* ─── Постійне утримання або надбавка ─── */
    if (body.action === 'recurring') {
      const { barberId, kind, amount, note } = body;
      if (!barberId || (kind !== 'bonus' && kind !== 'fine') || !toNumber(amount)) {
        return NextResponse.json({ error: 'Вкажіть майстра, тип і суму' }, { status: 400 });
      }
      await pool.query(
        `INSERT INTO payroll_recurring (barber_id, kind, amount, note) VALUES ($1, $2, $3, $4)`,
        [String(barberId), kind, Math.abs(toNumber(amount)), note || null]
      );
      return NextResponse.json({ success: true });
    }

    /* ─── Виплата одразу кільком майстрам ───
       Гроші рухаються лише тут і лише після підтвердження людиною. */
    if (body.action === 'bulk_payout') {
      const { payouts, accountId, date, note } = body;
      if (!Array.isArray(payouts) || payouts.length === 0) {
        return NextResponse.json({ error: 'Немає кого виплачувати' }, { status: 400 });
      }

      const account = accountId ? Number(accountId) : await defaultAccountId();
      const day = date || new Date().toISOString().slice(0, 10);
      const done: any[] = [];

      for (const p of payouts) {
        const value = round2(Math.abs(toNumber(p.amount)));
        if (!p.barberId || value <= 0) continue;

        const { rows } = await pool.query(
          `INSERT INTO payroll_entries (barber_id, date, kind, amount, note, author)
           VALUES ($1, $2, 'payout', $3, $4, $5) RETURNING id`,
          [String(p.barberId), day, value, note || 'Розрахунок за період', staff.email]
        );
        const entryId = Number(rows[0].id);

        if (account) {
          await recordTransaction({
            accountId: account,
            direction: 'expense',
            amount: value,
            categoryKey: 'salary',
            barberId: String(p.barberId),
            payrollEntryId: entryId,
            note: note || 'Виплата зарплати',
            date: day,
            author: staff.email,
          }).catch((e) => console.error('Cash payout failed:', e));
        }

        done.push({ barberId: p.barberId, amount: value, entryId });
      }

      const total = round2(done.reduce((s, d) => s + d.amount, 0));
      return NextResponse.json({ success: true, paid: done.length, total, accountId: account });
    }

    /* ─── Одинична операція ─── */
    const { barberId, date, kind, amount, note, accountId } = body;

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

    // Аванс і виплата — реальні гроші з каси. Премія та штраф лише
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
    const { searchParams } = new URL(req.url);
    const recurringId = searchParams.get('recurringId');

    if (recurringId) {
      await pool.query(`UPDATE payroll_recurring SET active = false WHERE id = $1`, [recurringId]);
      return NextResponse.json({ success: true });
    }

    const id = searchParams.get('id');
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

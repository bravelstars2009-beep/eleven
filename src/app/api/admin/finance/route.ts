import { NextRequest, NextResponse } from 'next/server';
import pool from '@/lib/db';
import { ensureSchema } from '@/lib/schema';
import { requirePerm } from '@/lib/auth';
import {
  recordTransaction,
  deleteTransaction,
  transfer,
  openShift,
  closeShift,
  financeSummary,
} from '@/lib/finance';
import { toNumber, round2 } from '@/lib/money';
import { monthBounds } from '@/lib/payroll';
import { resolveBranch } from '@/lib/branches';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const staff = await requirePerm('finance.view');
  if (!staff) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    await ensureSchema();
    const { searchParams } = new URL(req.url);
    const bounds = monthBounds();
    const from = searchParams.get('from') || bounds.from;
    const to = searchParams.get('to') || bounds.to;
    const accountFilter = searchParams.get('accountId');
    const branchId = resolveBranch(searchParams.get('branchId'), staff.branchId);

    const summary = await financeSummary(from, to, branchId);

    const params: any[] = [from, to];
    let accountClause = '';
    if (accountFilter && accountFilter !== 'all') {
      params.push(accountFilter);
      accountClause = ' AND t.account_id = $3';
    }
    // Каса належить філії, тож операції фільтруємо через рахунок
    if (branchId) {
      accountClause += ` AND a.branch_id = ${branchId}`;
    }

    const { rows: transactions } = await pool.query(
      `SELECT t.*, c.name AS category_name, c.direction AS category_direction,
              a.name AS account_name, br.name AS barber_name
       FROM cash_transactions t
       LEFT JOIN finance_categories c ON c.id = t.category_id
       LEFT JOIN cash_accounts a ON a.id = t.account_id
       LEFT JOIN barbers br ON br.id::text = t.barber_id
       WHERE t.date >= $1 AND t.date <= $2${accountClause}
       ORDER BY t.date DESC, t.id DESC
       LIMIT 300`,
      params
    );

    const { rows: categories } = await pool.query(
      `SELECT id, name, direction, system_key FROM finance_categories ORDER BY direction ASC, name ASC`
    );

    const { rows: shifts } = await pool.query(
      `SELECT s.*, a.name AS account_name
       FROM cash_shifts s LEFT JOIN cash_accounts a ON a.id = s.account_id
       ORDER BY s.id DESC LIMIT 40`
    );

    return NextResponse.json({
      from,
      to,
      ...summary,
      categories: categories.map((c) => ({
        id: Number(c.id),
        name: c.name,
        direction: c.direction,
        systemKey: c.system_key,
      })),
      transactions: transactions.map((t) => ({
        id: Number(t.id),
        accountId: Number(t.account_id),
        accountName: t.account_name,
        shiftId: t.shift_id ? Number(t.shift_id) : null,
        direction: t.direction,
        amount: round2(toNumber(t.amount)),
        categoryName: t.category_name || 'Без статті',
        bookingId: t.booking_id,
        barberName: t.barber_name,
        date: t.date,
        note: t.note || '',
        author: t.author || '',
      })),
      shifts: shifts.map((s) => ({
        id: Number(s.id),
        accountId: Number(s.account_id),
        accountName: s.account_name,
        openedAt: s.opened_at,
        openedBy: s.opened_by,
        openingAmount: round2(toNumber(s.opening_amount)),
        closedAt: s.closed_at,
        closedBy: s.closed_by,
        countedAmount: s.counted_amount === null ? null : round2(toNumber(s.counted_amount)),
        expectedAmount: s.expected_amount === null ? null : round2(toNumber(s.expected_amount)),
        difference: s.difference === null ? null : round2(toNumber(s.difference)),
        note: s.note || '',
      })),
    });
  } catch (err) {
    console.error('Finance GET error:', err);
    return NextResponse.json({ error: 'Не вдалося завантажити касу' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const staff = await requirePerm('finance.manage');
  if (!staff) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    await ensureSchema();
    const body = await req.json();
    const author = staff.email;

    switch (body.action) {
      case 'transaction': {
        const { accountId, direction, amount, categoryId, note, date, barberId } = body;
        if (!accountId || (direction !== 'income' && direction !== 'expense') || !toNumber(amount)) {
          return NextResponse.json({ error: 'Вкажіть касу, напрям і суму' }, { status: 400 });
        }
        const id = await recordTransaction({
          accountId: Number(accountId),
          direction,
          amount: toNumber(amount),
          categoryId: categoryId ? Number(categoryId) : null,
          barberId: barberId || null,
          note,
          date,
          author,
        });
        return NextResponse.json({ success: true, id });
      }

      case 'transfer': {
        const { fromId, toId, amount, note } = body;
        if (!fromId || !toId || !toNumber(amount)) {
          return NextResponse.json({ error: 'Вкажіть звідки, куди і скільки' }, { status: 400 });
        }
        if (Number(fromId) === Number(toId)) {
          return NextResponse.json({ error: 'Рахунки мають бути різні' }, { status: 400 });
        }
        await transfer(Number(fromId), Number(toId), toNumber(amount), author, note);
        return NextResponse.json({ success: true });
      }

      case 'open_shift': {
        const { accountId, openingAmount } = body;
        if (!accountId) return NextResponse.json({ error: 'Не вказано касу' }, { status: 400 });
        const id = await openShift(Number(accountId), toNumber(openingAmount), author);
        if (!id) {
          return NextResponse.json({ error: 'По цій касі вже є відкрита зміна' }, { status: 409 });
        }
        return NextResponse.json({ success: true, id });
      }

      case 'close_shift': {
        const { shiftId, countedAmount, note } = body;
        if (!shiftId) return NextResponse.json({ error: 'Не вказано зміну' }, { status: 400 });
        const result = await closeShift(Number(shiftId), toNumber(countedAmount), author, note);
        if (!result) return NextResponse.json({ error: 'Зміну вже закрито' }, { status: 409 });
        return NextResponse.json({ success: true, ...result });
      }

      case 'account': {
        const { id, name, kind, isDefault, archived } = body;
        if (!name || !String(name).trim()) {
          return NextResponse.json({ error: 'Вкажіть назву рахунку' }, { status: 400 });
        }
        if (id) {
          await pool.query(
            `UPDATE cash_accounts SET name = $1, kind = $2, archived = $3 WHERE id = $4`,
            [name, kind || 'cash', !!archived, id]
          );
        } else {
          await pool.query(`INSERT INTO cash_accounts (name, kind) VALUES ($1, $2)`, [name, kind || 'cash']);
        }
        if (isDefault && id) {
          await pool.query(`UPDATE cash_accounts SET is_default = (id = $1)`, [id]);
        }
        return NextResponse.json({ success: true });
      }

      case 'category': {
        const { name, direction } = body;
        if (!name || (direction !== 'income' && direction !== 'expense')) {
          return NextResponse.json({ error: 'Вкажіть назву та напрям статті' }, { status: 400 });
        }
        await pool.query(`INSERT INTO finance_categories (name, direction) VALUES ($1, $2)`, [name, direction]);
        return NextResponse.json({ success: true });
      }

      default:
        return NextResponse.json({ error: 'Невідома дія' }, { status: 400 });
    }
  } catch (err) {
    console.error('Finance POST error:', err);
    return NextResponse.json({ error: 'Не вдалося виконати операцію' }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  if (!(await requirePerm('finance.manage'))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    await ensureSchema();
    const { searchParams } = new URL(req.url);
    const id = searchParams.get('id');
    const categoryId = searchParams.get('categoryId');

    if (categoryId) {
      // Системні статті прибирати не можна — на них зав'язані авто-операції
      const { rows } = await pool.query(`SELECT system_key FROM finance_categories WHERE id = $1`, [categoryId]);
      if (rows[0]?.system_key) {
        return NextResponse.json({ error: 'Системну статтю видалити не можна' }, { status: 400 });
      }
      await pool.query(`DELETE FROM finance_categories WHERE id = $1`, [categoryId]);
      return NextResponse.json({ success: true });
    }

    if (!id) return NextResponse.json({ error: 'Не вказано id' }, { status: 400 });
    const ok = await deleteTransaction(Number(id));
    if (!ok) return NextResponse.json({ error: 'Операцію не знайдено' }, { status: 404 });
    return NextResponse.json({ success: true });
  } catch (err) {
    console.error('Finance DELETE error:', err);
    return NextResponse.json({ error: 'Не вдалося видалити' }, { status: 500 });
  }
}

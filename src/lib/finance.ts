import pool from './db';
import { round2, toNumber } from './money';
import { salonNow } from './clock';

/**
 * Каса та фінанси: рахунки, зміни, операції, інкасація.
 *
 * Правило: залишок рахунку змінюється ТІЛЬКИ разом зі створенням операції,
 * в одній транзакції. Тому баланс завжди дорівнює сумі рухів і не «пливе».
 */

export type Direction = 'income' | 'expense';

export interface TransactionInput {
  accountId: number;
  direction: Direction;
  amount: number;
  categoryKey?: string | null;
  categoryId?: number | null;
  bookingId?: number | null;
  barberId?: string | null;
  payrollEntryId?: number | null;
  saleId?: number | null;
  transferTo?: number | null;
  note?: string | null;
  author?: string | null;
  date?: string;
}

async function categoryIdFor(client: any, input: TransactionInput): Promise<number | null> {
  if (input.categoryId) return Number(input.categoryId);
  if (!input.categoryKey) return null;
  const { rows } = await client.query(`SELECT id FROM finance_categories WHERE system_key = $1`, [input.categoryKey]);
  return rows[0]?.id ?? null;
}

/** Відкрита зміна по касі, якщо вона є — операції прив'язуються саме до неї. */
async function openShiftId(client: any, accountId: number): Promise<number | null> {
  const { rows } = await client.query(
    `SELECT id FROM cash_shifts WHERE account_id = $1 AND closed_at IS NULL LIMIT 1`,
    [accountId]
  );
  return rows[0]?.id ?? null;
}

export async function recordTransaction(input: TransactionInput): Promise<number | null> {
  const amount = round2(Math.abs(toNumber(input.amount)));
  if (!amount) return null;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const categoryId = await categoryIdFor(client, input);
    const shiftId = await openShiftId(client, input.accountId);
    const date = input.date || salonNow().date;
    const delta = input.direction === 'income' ? amount : -amount;

    const { rows } = await client.query(
      `INSERT INTO cash_transactions
         (account_id, shift_id, direction, amount, category_id, booking_id, barber_id,
          payroll_entry_id, sale_id, transfer_to, date, note, author)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
       ON CONFLICT DO NOTHING
       RETURNING id`,
      [
        input.accountId,
        shiftId,
        input.direction,
        amount,
        categoryId,
        input.bookingId ?? null,
        input.barberId ?? null,
        input.payrollEntryId ?? null,
        input.saleId ?? null,
        input.transferTo ?? null,
        date,
        input.note ?? null,
        input.author ?? null,
      ]
    );

    // Унікальний індекс міг відсікти повторну оплату того самого візиту
    if (!rows.length) {
      await client.query('ROLLBACK');
      return null;
    }

    await client.query(`UPDATE cash_accounts SET balance = balance + $1 WHERE id = $2`, [delta, input.accountId]);

    await client.query('COMMIT');
    return Number(rows[0].id);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/** Видалення операції з поверненням балансу. */
export async function deleteTransaction(id: number): Promise<boolean> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `SELECT account_id, direction, amount, transfer_to FROM cash_transactions WHERE id = $1 FOR UPDATE`,
      [id]
    );
    const tx = rows[0];
    if (!tx) {
      await client.query('ROLLBACK');
      return false;
    }

    const delta = tx.direction === 'income' ? -toNumber(tx.amount) : toNumber(tx.amount);
    await client.query(`UPDATE cash_accounts SET balance = balance + $1 WHERE id = $2`, [delta, tx.account_id]);
    await client.query(`DELETE FROM cash_transactions WHERE id = $1`, [id]);

    await client.query('COMMIT');
    return true;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/** Прибирає виплату з каси разом із видаленням зарплатної операції. */
export async function removePayrollExpense(entryId: number): Promise<boolean> {
  const { rows } = await pool.query(`SELECT id FROM cash_transactions WHERE payroll_entry_id = $1`, [entryId]);
  if (!rows.length) return false;
  for (const row of rows) await deleteTransaction(Number(row.id));
  return true;
}

/** Прибирає з каси гроші за продаж товару — при скасуванні продажу. */
export async function removeSaleIncome(saleId: number): Promise<boolean> {
  const { rows } = await pool.query(`SELECT id FROM cash_transactions WHERE sale_id = $1`, [saleId]);
  if (!rows.length) return false;
  for (const row of rows) await deleteTransaction(Number(row.id));
  return true;
}

/** Прибирає оплату візиту з каси — коли візит знову відкривають або видаляють. */
export async function removeBookingIncome(bookingId: number): Promise<boolean> {
  const { rows } = await pool.query(
    `SELECT id FROM cash_transactions WHERE booking_id = $1 AND direction = 'income'`,
    [bookingId]
  );
  if (!rows.length) return false;
  await deleteTransaction(Number(rows[0].id));
  return true;
}

/** Інкасація або переказ між рахунками: витрата з одного, дохід на інший. */
export async function transfer(fromId: number, toId: number, amount: number, author?: string, note?: string) {
  const value = round2(Math.abs(toNumber(amount)));
  if (!value || fromId === toId) return false;

  await recordTransaction({
    accountId: fromId,
    direction: 'expense',
    amount: value,
    categoryKey: 'collection',
    transferTo: toId,
    note: note || 'Інкасація',
    author,
  });
  await recordTransaction({
    accountId: toId,
    direction: 'income',
    amount: value,
    categoryKey: 'other_income',
    note: note || 'Інкасація',
    author,
  });
  return true;
}

export async function openShift(accountId: number, openingAmount: number, author?: string) {
  const { rows } = await pool.query(
    `INSERT INTO cash_shifts (account_id, opening_amount, opened_by)
     VALUES ($1, $2, $3)
     ON CONFLICT DO NOTHING
     RETURNING id`,
    [accountId, round2(toNumber(openingAmount)), author || null]
  );
  return rows[0]?.id ?? null;
}

export interface ShiftClosing {
  expected: number;
  counted: number;
  difference: number;
}

/**
 * Закриття зміни. Очікувана сума = залишок на початок + рухи за зміну.
 * Різниця з фактично порахованою фіксується — це і є «недостача/надлишок».
 */
export async function closeShift(
  shiftId: number,
  countedAmount: number,
  author?: string,
  note?: string
): Promise<ShiftClosing | null> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const { rows } = await client.query(
      `SELECT id, opening_amount, closed_at FROM cash_shifts WHERE id = $1 FOR UPDATE`,
      [shiftId]
    );
    const shift = rows[0];
    if (!shift || shift.closed_at) {
      await client.query('ROLLBACK');
      return null;
    }

    const { rows: sums } = await client.query(
      `SELECT
         COALESCE(SUM(amount) FILTER (WHERE direction = 'income'), 0) AS income,
         COALESCE(SUM(amount) FILTER (WHERE direction = 'expense'), 0) AS expense
       FROM cash_transactions WHERE shift_id = $1`,
      [shiftId]
    );

    const expected = round2(
      toNumber(shift.opening_amount) + toNumber(sums[0].income) - toNumber(sums[0].expense)
    );
    const counted = round2(toNumber(countedAmount));
    const difference = round2(counted - expected);

    await client.query(
      `UPDATE cash_shifts
       SET closed_at = CURRENT_TIMESTAMP, closed_by = $1, counted_amount = $2,
           expected_amount = $3, difference = $4, note = $5
       WHERE id = $6`,
      [author || null, counted, expected, difference, note || null, shiftId]
    );

    await client.query('COMMIT');
    return { expected, counted, difference };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/** Рахунок за замовчуванням — куди падає оплата, якщо касир не обрав інший. */
export async function defaultAccountId(): Promise<number | null> {
  const { rows } = await pool.query(
    `SELECT id FROM cash_accounts WHERE archived = false ORDER BY is_default DESC, id ASC LIMIT 1`
  );
  return rows[0]?.id ?? null;
}

export async function financeSummary(from: string, to: string, branchId?: number | null) {
  // Ціле число з resolveBranch — підставляти в текст запиту безпечно
  const accountFilter = branchId ? ` AND a.branch_id = ${branchId}` : '';
  const txFilter = branchId
    ? ` AND t.account_id IN (SELECT id FROM cash_accounts WHERE branch_id = ${branchId})`
    : '';

  const { rows: accounts } = await pool.query(
    `SELECT a.*,
            (SELECT s.id FROM cash_shifts s WHERE s.account_id = a.id AND s.closed_at IS NULL LIMIT 1) AS open_shift_id,
            (SELECT s.opening_amount FROM cash_shifts s WHERE s.account_id = a.id AND s.closed_at IS NULL LIMIT 1) AS open_shift_amount,
            (SELECT s.opened_at FROM cash_shifts s WHERE s.account_id = a.id AND s.closed_at IS NULL LIMIT 1) AS open_shift_at
     FROM cash_accounts a
     WHERE a.archived = false${accountFilter}
     ORDER BY a.is_default DESC, a.id ASC`
  );

  const { rows: byCategory } = await pool.query(
    `SELECT c.name, c.direction, c.system_key, COALESCE(SUM(t.amount), 0) AS total, COUNT(t.id) AS n
     FROM cash_transactions t
     LEFT JOIN finance_categories c ON c.id = t.category_id
     WHERE t.date >= $1 AND t.date <= $2${txFilter}
     GROUP BY c.name, c.direction, c.system_key
     ORDER BY total DESC`,
    [from, to]
  );

  const { rows: totals } = await pool.query(
    `SELECT
       COALESCE(SUM(t.amount) FILTER (WHERE t.direction = 'income'), 0) AS income,
       COALESCE(SUM(t.amount) FILTER (WHERE t.direction = 'expense'), 0) AS expense
     FROM cash_transactions t WHERE t.date >= $1 AND t.date <= $2${txFilter}`,
    [from, to]
  );

  const income = round2(toNumber(totals[0]?.income));
  const expense = round2(toNumber(totals[0]?.expense));

  return {
    accounts: accounts.map((a) => ({
      id: Number(a.id),
      name: a.name,
      kind: a.kind,
      balance: round2(toNumber(a.balance)),
      isDefault: !!a.is_default,
      openShiftId: a.open_shift_id ? Number(a.open_shift_id) : null,
      openShiftAmount: a.open_shift_amount === null ? null : round2(toNumber(a.open_shift_amount)),
      openShiftAt: a.open_shift_at || null,
    })),
    byCategory: byCategory.map((c) => ({
      name: c.name || 'Без статті',
      direction: c.direction || 'income',
      systemKey: c.system_key,
      total: round2(toNumber(c.total)),
      count: Number(c.n) || 0,
    })),
    totals: { income, expense, profit: round2(income - expense) },
  };
}

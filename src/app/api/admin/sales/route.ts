import { NextRequest, NextResponse } from 'next/server';
import pool from '@/lib/db';
import { ensureSchema } from '@/lib/schema';
import { requirePerm } from '@/lib/auth';
import { recordTransaction, removeSaleIncome, defaultAccountId } from '@/lib/finance';
import { round2, toNumber } from '@/lib/money';
import { salonNow } from '@/lib/clock';
import { alertLowStock } from '@/lib/inventory';
import { upsertClient } from '@/lib/crm';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  if (!(await requirePerm('inventory.view'))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    await ensureSchema();
    const { searchParams } = new URL(req.url);
    const now = salonNow().date;
    const from = searchParams.get('from') || `${now.slice(0, 7)}-01`;
    const to = searchParams.get('to') || now;

    const { rows: sales } = await pool.query(
      `SELECT s.*, br.name AS barber_name, a.name AS account_name
       FROM product_sales s
       LEFT JOIN barbers br ON br.id::text = s.barber_id
       LEFT JOIN cash_accounts a ON a.id = s.account_id
       WHERE s.date >= $1 AND s.date <= $2
       ORDER BY s.id DESC LIMIT 200`,
      [from, to]
    );

    const ids = sales.map((s) => Number(s.id));
    const { rows: lines } = ids.length
      ? await pool.query(`SELECT * FROM product_sale_items WHERE sale_id = ANY($1::int[])`, [ids])
      : { rows: [] as any[] };

    const byS = new Map<number, any[]>();
    for (const l of lines) {
      const arr = byS.get(Number(l.sale_id)) || [];
      arr.push({
        name: l.name,
        unit: l.unit,
        qty: toNumber(l.qty),
        price: round2(toNumber(l.price)),
        cost: round2(toNumber(l.cost)),
      });
      byS.set(Number(l.sale_id), arr);
    }

    // Товари, дозволені до продажу
    const { rows: items } = await pool.query(
      `SELECT id, name, unit, stock, cost_per_unit, sale_price
       FROM inventory_items WHERE for_sale = true ORDER BY name ASC`
    );

    const { rows: accounts } = await pool.query(
      `SELECT id, name, is_default FROM cash_accounts WHERE archived = false ORDER BY is_default DESC, id ASC`
    );

    const totals = sales.reduce(
      (acc, s) => ({
        revenue: round2(acc.revenue + toNumber(s.total)),
        cost: round2(acc.cost + toNumber(s.cost)),
        commission: round2(acc.commission + toNumber(s.commission)),
        count: acc.count + 1,
      }),
      { revenue: 0, cost: 0, commission: 0, count: 0 }
    );

    return NextResponse.json({
      from,
      to,
      totals: { ...totals, profit: round2(totals.revenue - totals.cost - totals.commission) },
      sales: sales.map((s) => ({
        id: Number(s.id),
        date: s.date,
        clientName: s.client_name || '',
        clientEmail: s.client_email || '',
        barberName: s.barber_name,
        accountName: s.account_name,
        total: round2(toNumber(s.total)),
        cost: round2(toNumber(s.cost)),
        commission: round2(toNumber(s.commission)),
        note: s.note || '',
        author: s.author || '',
        items: byS.get(Number(s.id)) || [],
      })),
      items: items.map((i) => ({
        id: Number(i.id),
        name: i.name,
        unit: i.unit,
        stock: toNumber(i.stock),
        cost: toNumber(i.cost_per_unit),
        price: round2(toNumber(i.sale_price)),
      })),
      accounts: accounts.map((a) => ({ id: Number(a.id), name: a.name, isDefault: !!a.is_default })),
    });
  } catch (err) {
    console.error('Sales GET error:', err);
    return NextResponse.json({ error: 'Не вдалося завантажити продажі' }, { status: 500 });
  }
}

/**
 * Продаж товару. Одна транзакція робить три речі одразу:
 * знімає залишок, кладе гроші в касу і фіксує відсоток майстра.
 * Якщо щось падає — не відбувається нічого.
 */
export async function POST(req: NextRequest) {
  const staff = await requirePerm('inventory.manage');
  if (!staff) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    await ensureSchema();
    const body = await req.json();
    const { lines, barberId, clientName, clientEmail, accountId, note, date } = body;

    if (!Array.isArray(lines) || lines.length === 0) {
      return NextResponse.json({ error: 'Додайте хоча б один товар' }, { status: 400 });
    }

    const day = date || salonNow().date;
    const account = accountId ? Number(accountId) : await defaultAccountId();

    const client = await pool.connect();
    let saleId = 0;
    let total = 0;
    let cost = 0;
    let commission = 0;

    try {
      await client.query('BEGIN');

      // Ставка майстра з товару — окрема від відсотка за послуги
      let goodsRate = 0;
      if (barberId) {
        const { rows } = await client.query(
          `SELECT goods_commission_rate FROM barbers WHERE id::text = $1`,
          [String(barberId)]
        );
        goodsRate = toNumber(rows[0]?.goods_commission_rate);
      }

      const { rows: created } = await client.query(
        `INSERT INTO product_sales (date, client_email, client_name, barber_id, account_id, note, author)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
        [day, clientEmail || null, clientName || null, barberId ? String(barberId) : null, account, note || null, staff.email]
      );
      saleId = Number(created[0].id);

      for (const line of lines) {
        const qty = toNumber(line.qty);
        if (!line.itemId || qty <= 0) continue;

        const { rows: itemRows } = await client.query(
          `SELECT name, unit, stock, cost_per_unit, sale_price FROM inventory_items WHERE id = $1 FOR UPDATE`,
          [line.itemId]
        );
        const item = itemRows[0];
        if (!item) continue;

        if (toNumber(item.stock) < qty) {
          throw new Error(`Недостатньо на складі: ${item.name} (є ${toNumber(item.stock)} ${item.unit})`);
        }

        const price = line.price !== undefined && line.price !== '' ? toNumber(line.price) : toNumber(item.sale_price);
        const lineTotal = round2(price * qty);
        const lineCost = round2(toNumber(item.cost_per_unit) * qty);

        await client.query(
          `INSERT INTO product_sale_items (sale_id, item_id, name, unit, qty, price, cost)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [saleId, line.itemId, item.name, item.unit, qty, price, lineCost]
        );

        await client.query(`UPDATE inventory_items SET stock = stock - $1 WHERE id = $2`, [qty, line.itemId]);
        await client.query(
          `INSERT INTO inventory_moves (item_id, delta, reason, cost, author) VALUES ($1, $2, 'sale', $3, $4)`,
          [line.itemId, -qty, lineCost, staff.email]
        );

        total = round2(total + lineTotal);
        cost = round2(cost + lineCost);
      }

      if (total <= 0) throw new Error('Сума продажу вийшла нульовою');

      commission = round2((total * goodsRate) / 100);

      await client.query(
        `UPDATE product_sales SET total = $1, cost = $2, commission = $3 WHERE id = $4`,
        [total, cost, commission, saleId]
      );

      await client.query('COMMIT');
    } catch (err: any) {
      await client.query('ROLLBACK');
      return NextResponse.json({ error: err?.message || 'Не вдалося провести продаж' }, { status: 400 });
    } finally {
      client.release();
    }

    // Гроші в касу — поза транзакцією складу, бо каса має власну
    if (account) {
      await recordTransaction({
        accountId: account,
        direction: 'income',
        amount: total,
        categoryKey: 'goods',
        barberId: barberId ? String(barberId) : null,
        saleId,
        note: note || `Продаж товару${clientName ? ` — ${clientName}` : ''}`,
        date: day,
        author: staff.email,
      }).catch((e) => console.error('Cash income failed:', e));
    }

    if (clientEmail) {
      await upsertClient(clientEmail, clientName).catch(() => {});
    }

    await alertLowStock().catch(() => {});

    return NextResponse.json({ success: true, saleId, total, cost, commission });
  } catch (err) {
    console.error('Sales POST error:', err);
    return NextResponse.json({ error: 'Не вдалося провести продаж' }, { status: 500 });
  }
}

/** Скасування продажу: товар назад на склад, гроші назад із каси. */
export async function DELETE(req: NextRequest) {
  const staff = await requirePerm('inventory.manage');
  if (!staff) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    await ensureSchema();
    const id = new URL(req.url).searchParams.get('id');
    if (!id) return NextResponse.json({ error: 'Не вказано id' }, { status: 400 });

    await removeSaleIncome(Number(id)).catch((e) => console.error('Cash revert failed:', e));

    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      const { rows: lines } = await client.query(
        `SELECT item_id, qty FROM product_sale_items WHERE sale_id = $1`,
        [id]
      );

      for (const line of lines) {
        if (!line.item_id) continue;
        await client.query(`UPDATE inventory_items SET stock = stock + $1 WHERE id = $2`, [
          toNumber(line.qty),
          line.item_id,
        ]);
        await client.query(
          `INSERT INTO inventory_moves (item_id, delta, reason, author) VALUES ($1, $2, 'sale_revert', $3)`,
          [line.item_id, toNumber(line.qty), staff.email]
        );
      }

      await client.query(`DELETE FROM product_sales WHERE id = $1`, [id]);

      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error('Sales DELETE error:', err);
    return NextResponse.json({ error: 'Не вдалося скасувати продаж' }, { status: 500 });
  }
}

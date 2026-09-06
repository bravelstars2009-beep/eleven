import pool from './db';
import { round2, toNumber, formatUAH } from './money';
import { notifyStaff, escapeHtml } from './telegram';

/**
 * Склад: технологічні карти, авто-списання при завершенні візиту,
 * повернення на склад при скасуванні та алерти про критичний залишок.
 */

export interface RecipeLine {
  item_id: number;
  name: string;
  unit: string;
  qty: number;
  cost_per_unit: number;
  stock: number;
}

/** Технологічна карта послуги: що і скільки витрачається. */
export async function getRecipe(serviceId: number | string): Promise<RecipeLine[]> {
  const { rows } = await pool.query(
    `SELECT r.item_id, r.qty, i.name, i.unit, i.cost_per_unit, i.stock
     FROM service_recipes r
     JOIN inventory_items i ON i.id = r.item_id
     WHERE r.service_id = $1
     ORDER BY i.name ASC`,
    [serviceId]
  );
  return rows.map((r) => ({
    item_id: Number(r.item_id),
    name: r.name,
    unit: r.unit,
    qty: toNumber(r.qty),
    cost_per_unit: toNumber(r.cost_per_unit),
    stock: toNumber(r.stock),
  }));
}

/** Собівартість витратників на послугу за її техкартою. */
export async function recipeCost(serviceId: number | string): Promise<number> {
  const lines = await getRecipe(serviceId);
  return round2(lines.reduce((sum, l) => sum + l.qty * l.cost_per_unit, 0));
}

export interface WriteOffResult {
  materialCost: number;
  lines: { name: string; qty: number; unit: string; cost: number }[];
  skipped: boolean;
}

/**
 * Списує витратники за техкартою послуги. Ідемпотентно — повторний виклик
 * для того ж запису нічого не змінює (прапорець bookings.stock_written_off).
 * overrides дозволяє скоригувати фактичну витрату, як в Altegio.
 */
export async function writeOffBooking(
  bookingId: number,
  overrides?: Record<number, number>,
  author?: string
): Promise<WriteOffResult> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const { rows: bookingRows } = await client.query(
      `SELECT id, serviceId, stock_written_off FROM bookings WHERE id = $1 FOR UPDATE`,
      [bookingId]
    );
    const booking = bookingRows[0];
    if (!booking || booking.stock_written_off) {
      await client.query('ROLLBACK');
      return { materialCost: 0, lines: [], skipped: true };
    }

    const serviceId = booking.serviceid;
    const lines: WriteOffResult['lines'] = [];
    let materialCost = 0;

    if (serviceId) {
      const { rows: recipe } = await client.query(
        `SELECT r.item_id, r.qty, i.name, i.unit, i.cost_per_unit
         FROM service_recipes r
         JOIN inventory_items i ON i.id = r.item_id
         WHERE r.service_id = $1`,
        [serviceId]
      );

      for (const line of recipe) {
        const itemId = Number(line.item_id);
        const qty = overrides && itemId in overrides ? Math.max(0, toNumber(overrides[itemId])) : toNumber(line.qty);
        if (qty <= 0) continue;

        const cost = round2(qty * toNumber(line.cost_per_unit));
        materialCost += cost;

        await client.query(`UPDATE inventory_items SET stock = stock - $1 WHERE id = $2`, [qty, itemId]);
        await client.query(
          `INSERT INTO inventory_moves (item_id, delta, reason, booking_id, cost, author)
           VALUES ($1, $2, 'service', $3, $4, $5)`,
          [itemId, -qty, bookingId, cost, author || null]
        );

        lines.push({ name: line.name, qty, unit: line.unit, cost });
      }
    }

    materialCost = round2(materialCost);
    await client.query(`UPDATE bookings SET stock_written_off = true, material_cost = $1 WHERE id = $2`, [
      materialCost,
      bookingId,
    ]);

    await client.query('COMMIT');
    return { materialCost, lines, skipped: false };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/** Повертає списане на склад — коли завершений візит повертають у роботу або скасовують. */
export async function revertWriteOff(bookingId: number, author?: string): Promise<boolean> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const { rows } = await client.query(
      `SELECT stock_written_off FROM bookings WHERE id = $1 FOR UPDATE`,
      [bookingId]
    );
    if (!rows[0]?.stock_written_off) {
      await client.query('ROLLBACK');
      return false;
    }

    const { rows: moves } = await client.query(
      `SELECT item_id, delta FROM inventory_moves WHERE booking_id = $1 AND reason = 'service'`,
      [bookingId]
    );

    for (const move of moves) {
      await client.query(`UPDATE inventory_items SET stock = stock - $1 WHERE id = $2`, [
        toNumber(move.delta),
        move.item_id,
      ]);
      await client.query(
        `INSERT INTO inventory_moves (item_id, delta, reason, booking_id, cost, author)
         VALUES ($1, $2, 'revert', $3, 0, $4)`,
        [move.item_id, -toNumber(move.delta), bookingId, author || null]
      );
    }

    await client.query(
      `DELETE FROM inventory_moves WHERE booking_id = $1 AND reason = 'service'`,
      [bookingId]
    );
    await client.query(
      `UPDATE bookings SET stock_written_off = false, material_cost = 0 WHERE id = $1`,
      [bookingId]
    );

    await client.query('COMMIT');
    return true;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/** Оприбуткування / коригування залишку вручну. */
export async function adjustStock(itemId: number, delta: number, reason: string, author?: string) {
  const amount = toNumber(delta);
  if (!amount) return;
  await pool.query(`UPDATE inventory_items SET stock = stock + $1 WHERE id = $2`, [amount, itemId]);
  await pool.query(
    `INSERT INTO inventory_moves (item_id, delta, reason, cost, author) VALUES ($1, $2, $3, 0, $4)`,
    [itemId, amount, reason, author || null]
  );
  if (amount > 0) {
    await pool.query(`UPDATE inventory_items SET alerted_at = NULL WHERE id = $1 AND stock > min_stock`, [itemId]);
  }
}

export interface LowStockItem {
  id: number;
  name: string;
  unit: string;
  stock: number;
  min_stock: number;
}

export async function lowStockItems(): Promise<LowStockItem[]> {
  const { rows } = await pool.query(
    `SELECT id, name, unit, stock, min_stock FROM inventory_items
     WHERE stock <= min_stock AND min_stock > 0
     ORDER BY (stock - min_stock) ASC`
  );
  return rows.map((r) => ({
    id: Number(r.id),
    name: r.name,
    unit: r.unit,
    stock: toNumber(r.stock),
    min_stock: toNumber(r.min_stock),
  }));
}

/**
 * Надсилає адміністраторам «Пора замовляти». Повторний алерт по тій самій позиції
 * не раніше ніж через 24 години (поле alerted_at).
 */
export async function alertLowStock(): Promise<number> {
  const { rows } = await pool.query(
    `SELECT id, name, unit, stock, min_stock FROM inventory_items
     WHERE stock <= min_stock AND min_stock > 0
       AND (alerted_at IS NULL OR alerted_at < CURRENT_TIMESTAMP - INTERVAL '24 hours')
     ORDER BY name ASC`
  );
  if (!rows.length) return 0;

  const list = rows
    .map((r) => `• ${escapeHtml(r.name)} — залишок ${toNumber(r.stock)} ${escapeHtml(r.unit)} (мінімум ${toNumber(r.min_stock)})`)
    .join('\n');

  await notifyStaff(`<b>Склад: пора замовляти</b>\n\n${list}`);
  await pool.query(`UPDATE inventory_items SET alerted_at = CURRENT_TIMESTAMP WHERE id = ANY($1::int[])`, [
    rows.map((r) => Number(r.id)),
  ]);
  return rows.length;
}

/** Загальна вартість складу — для дашборду. */
export async function stockValue(): Promise<string> {
  const { rows } = await pool.query(`SELECT COALESCE(SUM(stock * cost_per_unit), 0) AS total FROM inventory_items`);
  return formatUAH(rows[0]?.total);
}

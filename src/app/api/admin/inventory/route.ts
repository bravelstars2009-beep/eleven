import { NextRequest, NextResponse } from 'next/server';
import pool from '@/lib/db';
import { ensureSchema } from '@/lib/schema';
import { requirePerm } from '@/lib/auth';
import { adjustStock, lowStockItems, alertLowStock } from '@/lib/inventory';
import { toNumber, round2 } from '@/lib/money';
import { resolveBranch } from '@/lib/branches';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const staff = await requirePerm('inventory.view');
  if (!staff) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    await ensureSchema();
    const { searchParams } = new URL(req.url);
    // Банка воску фізично лежить в одній точці, тож склад завжди по філії
    const branchId = resolveBranch(searchParams.get('branchId'), staff.branchId);
    const bf = branchId ? ` WHERE i.branch_id = ${branchId}` : '';

    const { rows: items } = await pool.query(
      `SELECT i.*,
              (SELECT COUNT(*) FROM service_recipes r WHERE r.item_id = i.id) AS used_in
       FROM inventory_items i${bf} ORDER BY i.name ASC`
    );

    const { rows: moves } = await pool.query(
      `SELECT m.*, i.name AS item_name, i.unit
       FROM inventory_moves m
       JOIN inventory_items i ON i.id = m.item_id
       ORDER BY m.id DESC LIMIT ${searchParams.get('moves') === 'all' ? 300 : 60}`
    );

    const totalValue = items.reduce((sum, i) => sum + toNumber(i.stock) * toNumber(i.cost_per_unit), 0);

    return NextResponse.json({
      items: items.map((i) => ({
        id: Number(i.id),
        name: i.name,
        unit: i.unit,
        stock: toNumber(i.stock),
        min_stock: toNumber(i.min_stock),
        cost_per_unit: toNumber(i.cost_per_unit),
        supplier: i.supplier || '',
        sale_price: round2(toNumber(i.sale_price)),
        for_sale: !!i.for_sale,
        usedIn: Number(i.used_in) || 0,
        low: toNumber(i.stock) <= toNumber(i.min_stock) && toNumber(i.min_stock) > 0,
        value: round2(toNumber(i.stock) * toNumber(i.cost_per_unit)),
      })),
      moves: moves.map((m) => ({
        id: Number(m.id),
        itemName: m.item_name,
        unit: m.unit,
        delta: toNumber(m.delta),
        reason: m.reason,
        bookingId: m.booking_id,
        cost: toNumber(m.cost),
        author: m.author,
        createdAt: m.created_at,
      })),
      lowStock: await lowStockItems(),
      totalValue: round2(totalValue),
    });
  } catch (err) {
    console.error('Inventory GET error:', err);
    return NextResponse.json({ error: 'Не вдалося завантажити склад' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const admin = await requirePerm('inventory.manage');
  if (!admin) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    await ensureSchema();
    const body = await req.json();

    // Оприбуткування / коригування залишку
    if (body.action === 'adjust') {
      const { itemId, delta, reason } = body;
      if (!itemId || !toNumber(delta)) {
        return NextResponse.json({ error: 'Вкажіть позицію та кількість' }, { status: 400 });
      }
      await adjustStock(Number(itemId), toNumber(delta), reason || (toNumber(delta) > 0 ? 'arrival' : 'manual'), admin.email);
      return NextResponse.json({ success: true });
    }

    if (body.action === 'alert') {
      const sent = await alertLowStock();
      return NextResponse.json({ success: true, alerted: sent });
    }

    const { id, name, unit, stock, min_stock, cost_per_unit, supplier, sale_price, for_sale } = body;
    if (!name || !String(name).trim()) {
      return NextResponse.json({ error: 'Вкажіть назву позиції' }, { status: 400 });
    }

    if (id) {
      await pool.query(
        `UPDATE inventory_items SET name = $1, unit = $2, min_stock = $3, cost_per_unit = $4, supplier = $5,
                sale_price = $6, for_sale = $7
         WHERE id = $8`,
        [name, unit || 'шт', toNumber(min_stock), toNumber(cost_per_unit), supplier || null,
         toNumber(sale_price), !!for_sale, id]
      );
      return NextResponse.json({ success: true, id });
    }

    const { rows } = await pool.query(
      `INSERT INTO inventory_items (name, unit, stock, min_stock, cost_per_unit, supplier, sale_price, for_sale, branch_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8,
               COALESCE($9, (SELECT id FROM branches WHERE archived = false ORDER BY id ASC LIMIT 1)))
       RETURNING id`,
      [name, unit || 'шт', toNumber(stock), toNumber(min_stock), toNumber(cost_per_unit), supplier || null,
       toNumber(sale_price), !!for_sale, body.branchId ? Number(body.branchId) : admin.branchId]
    );

    const newId = rows[0].id;
    if (toNumber(stock) > 0) {
      await pool.query(
        `INSERT INTO inventory_moves (item_id, delta, reason, author) VALUES ($1, $2, 'initial', $3)`,
        [newId, toNumber(stock), admin.email]
      );
    }

    return NextResponse.json({ success: true, id: newId });
  } catch (err) {
    console.error('Inventory POST error:', err);
    return NextResponse.json({ error: 'Не вдалося зберегти позицію' }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  if (!(await requirePerm('inventory.manage'))) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    await ensureSchema();
    const id = new URL(req.url).searchParams.get('id');
    if (!id) return NextResponse.json({ error: 'Не вказано id' }, { status: 400 });
    await pool.query(`DELETE FROM inventory_items WHERE id = $1`, [id]);
    return NextResponse.json({ success: true });
  } catch (err) {
    console.error('Inventory DELETE error:', err);
    return NextResponse.json({ error: 'Не вдалося видалити позицію' }, { status: 500 });
  }
}

import { NextRequest, NextResponse } from 'next/server';
import pool from '@/lib/db';
import { ensureSchema } from '@/lib/schema';
import { requirePerm } from '@/lib/auth';
import { toNumber, round2 } from '@/lib/money';

export const dynamic = 'force-dynamic';

/**
 * Технологічні карти: до кожної послуги прив'язаний перелік витратників
 * із точною кількістю. Саме за ними відбувається авто-списання.
 */

export async function GET(req: NextRequest) {
  if (!(await requirePerm('inventory.view'))) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    await ensureSchema();
    const serviceId = new URL(req.url).searchParams.get('serviceId');

    const params: any[] = [];
    let where = '';
    if (serviceId) {
      params.push(serviceId);
      where = ' WHERE r.service_id = $1';
    }

    const { rows } = await pool.query(
      `SELECT r.id, r.service_id, r.item_id, r.qty,
              i.name, i.unit, i.cost_per_unit, i.stock,
              s.name AS service_name
       FROM service_recipes r
       JOIN inventory_items i ON i.id = r.item_id
       LEFT JOIN services s ON s.id = r.service_id${where}
       ORDER BY r.service_id ASC, i.name ASC`,
      params
    );

    // Групуємо в карти по послугах разом із собівартістю
    const cards = new Map<number, any>();
    for (const r of rows) {
      const sid = Number(r.service_id);
      const card = cards.get(sid) || { serviceId: sid, serviceName: r.service_name, lines: [], cost: 0 };
      const lineCost = round2(toNumber(r.qty) * toNumber(r.cost_per_unit));
      card.lines.push({
        id: Number(r.id),
        itemId: Number(r.item_id),
        name: r.name,
        unit: r.unit,
        qty: toNumber(r.qty),
        costPerUnit: toNumber(r.cost_per_unit),
        stock: toNumber(r.stock),
        cost: lineCost,
      });
      card.cost = round2(card.cost + lineCost);
      cards.set(sid, card);
    }

    return NextResponse.json({ cards: [...cards.values()] });
  } catch (err) {
    console.error('Recipes GET error:', err);
    return NextResponse.json({ error: 'Не вдалося завантажити техкарти' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  if (!(await requirePerm('inventory.manage'))) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    await ensureSchema();
    const { serviceId, lines } = await req.json();
    if (!serviceId) return NextResponse.json({ error: 'Не вказано послугу' }, { status: 400 });

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`DELETE FROM service_recipes WHERE service_id = $1`, [serviceId]);

      for (const line of Array.isArray(lines) ? lines : []) {
        const qty = toNumber(line.qty);
        if (!line.itemId || qty <= 0) continue;
        await client.query(
          `INSERT INTO service_recipes (service_id, item_id, qty) VALUES ($1, $2, $3)
           ON CONFLICT (service_id, item_id) DO UPDATE SET qty = EXCLUDED.qty`,
          [serviceId, line.itemId, qty]
        );
      }

      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error('Recipes POST error:', err);
    return NextResponse.json({ error: 'Не вдалося зберегти техкарту' }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  if (!(await requirePerm('inventory.manage'))) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    await ensureSchema();
    const serviceId = new URL(req.url).searchParams.get('serviceId');
    if (!serviceId) return NextResponse.json({ error: 'Не вказано послугу' }, { status: 400 });
    await pool.query(`DELETE FROM service_recipes WHERE service_id = $1`, [serviceId]);
    return NextResponse.json({ success: true });
  } catch (err) {
    console.error('Recipes DELETE error:', err);
    return NextResponse.json({ error: 'Не вдалося видалити техкарту' }, { status: 500 });
  }
}

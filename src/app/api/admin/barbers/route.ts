import { NextRequest, NextResponse } from 'next/server';
import pool from '@/lib/db';
import { ensureSchema } from '@/lib/schema';
import { requirePerm } from '@/lib/auth';
import { gradeRate, toNumber } from '@/lib/money';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    await pool.query(`ALTER TABLE barbers ADD COLUMN IF NOT EXISTS time_slots TEXT`).catch(() => {});
    await ensureSchema();

    const result = await pool.query(`SELECT * FROM barbers ORDER BY id ASC`);
    return NextResponse.json({
      barbers: result.rows.map((b) => ({
        ...b,
        grade: b.grade || 'junior',
        commission_rate: toNumber(b.commission_rate, 35),
        deduct_materials: b.deduct_materials !== false,
        fixed_salary: toNumber(b.fixed_salary),
        goods_commission_rate: toNumber(b.goods_commission_rate),
        branch_id: b.branch_id ? Number(b.branch_id) : null,
      })),
    });
  } catch (error) {
    console.error('Barbers GET error:', error);
    return NextResponse.json({ error: 'Failed to fetch barbers' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  if (!(await requirePerm('catalog.manage'))) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    await ensureSchema();
    const body = await req.json();
    const { id, name, title, image_base64, days_off, time_slots, grade, telegram_id } = body;

    // Ставка або задана вручну, або береться з грейду
    const rate =
      body.commission_rate === undefined || body.commission_rate === null || body.commission_rate === ''
        ? gradeRate(grade)
        : toNumber(body.commission_rate, gradeRate(grade));
    const deduct = body.deduct_materials !== false;
    const salary = Math.max(0, toNumber(body.fixed_salary));
    const goodsRate = Math.max(0, Math.min(100, toNumber(body.goods_commission_rate)));
    // Без явного вибору майстер потрапляє в першу філію
    const { rows: firstBranch } = await pool.query(
      `SELECT id FROM branches WHERE archived = false ORDER BY id ASC LIMIT 1`
    );
    const branch = body.branch_id ? Number(body.branch_id) : firstBranch[0]?.id ?? null;

    if (id) {
      if (image_base64) {
        await pool.query(
          `UPDATE barbers SET name = $1, title = $2, image_base64 = $3, days_off = $4, time_slots = $5,
                              grade = $6, commission_rate = $7, deduct_materials = $8, telegram_id = $9,
                              fixed_salary = $10, goods_commission_rate = $11, branch_id = $12
           WHERE id = $13`,
          [name, title, image_base64, days_off || '', time_slots || '', grade || 'junior', rate, deduct, telegram_id || null, salary, goodsRate, branch, id]
        );
      } else {
        await pool.query(
          `UPDATE barbers SET name = $1, title = $2, days_off = $3, time_slots = $4,
                              grade = $5, commission_rate = $6, deduct_materials = $7, telegram_id = $8,
                              fixed_salary = $9, goods_commission_rate = $10, branch_id = $11
           WHERE id = $12`,
          [name, title, days_off || '', time_slots || '', grade || 'junior', rate, deduct, telegram_id || null, salary, goodsRate, branch, id]
        );
      }
    } else {
      await pool.query(
        `INSERT INTO barbers (name, title, image_base64, days_off, time_slots, grade, commission_rate, deduct_materials, telegram_id, fixed_salary, goods_commission_rate, branch_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [name, title, image_base64 || null, days_off || '', time_slots || '', grade || 'junior', rate, deduct, telegram_id || null, salary, goodsRate, branch]
      );
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Barbers POST error:', error);
    return NextResponse.json({ error: 'Failed to save barber' }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  if (!(await requirePerm('catalog.manage'))) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    const id = new URL(req.url).searchParams.get('id');
    if (id) await pool.query(`DELETE FROM barbers WHERE id = $1`, [id]);
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Barbers DELETE error:', error);
    return NextResponse.json({ error: 'Failed to delete barber' }, { status: 500 });
  }
}

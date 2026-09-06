import { NextRequest, NextResponse } from 'next/server';
import pool from '@/lib/db';
import { ensureSchema } from '@/lib/schema';
import { currentStaff, requirePerm } from '@/lib/auth';
import { listBranches } from '@/lib/branches';
import { round2, toNumber } from '@/lib/money';
import { REVENUE_SQL } from '@/lib/crm';
import { salonNow } from '@/lib/clock';

export const dynamic = 'force-dynamic';

/**
 * Філії. Список доступний будь-якому співробітнику — перемикач у панелі
 * має чимось наповнитись. Редагування — лише тим, хто керує каталогом.
 */
export async function GET(req: NextRequest) {
  const staff = await currentStaff();
  if (!staff) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    await ensureSchema();
    const branches = await listBranches();

    // Співробітник, прив'язаний до філії, бачить лише її
    const visible = staff.branchId ? branches.filter((b) => b.id === staff.branchId) : branches;

    const today = salonNow().date;
    const monthStart = `${today.slice(0, 7)}-01`;

    const { rows: stats } = await pool.query(
      `SELECT b.branch_id,
              COUNT(*) FILTER (WHERE b.status = 'completed') AS visits,
              COALESCE(SUM(${REVENUE_SQL}) FILTER (WHERE b.status = 'completed'), 0) AS revenue
       FROM bookings b WHERE b.date >= $1 AND b.date <= $2
       GROUP BY b.branch_id`,
      [monthStart, today]
    );

    const { rows: staffCounts } = await pool.query(
      `SELECT branch_id, COUNT(*)::int AS n FROM barbers GROUP BY branch_id`
    );

    const statMap = new Map(stats.map((s) => [Number(s.branch_id), s]));
    const staffMap = new Map(staffCounts.map((s) => [Number(s.branch_id), Number(s.n)]));

    return NextResponse.json({
      branches: visible.map((b) => ({
        ...b,
        visits: Number(statMap.get(b.id)?.visits) || 0,
        revenue: round2(toNumber(statMap.get(b.id)?.revenue)),
        barbers: staffMap.get(b.id) || 0,
      })),
      /** Перемикач у панелі показуємо лише з другої філії */
      multi: branches.length > 1,
      lockedTo: staff.branchId,
    });
  } catch (err) {
    console.error('Branches GET error:', err);
    return NextResponse.json({ error: 'Не вдалося завантажити філії' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  if (!(await requirePerm('catalog.manage'))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    await ensureSchema();
    const { id, name, address, phone, mapLat, mapLng } = await req.json();
    if (!name?.trim()) return NextResponse.json({ error: 'Вкажіть назву філії' }, { status: 400 });

    if (id) {
      await pool.query(
        `UPDATE branches SET name = $1, address = $2, phone = $3, map_lat = $4, map_lng = $5 WHERE id = $6`,
        [name.trim(), address || null, phone || null, mapLat || null, mapLng || null, id]
      );
      return NextResponse.json({ success: true, id });
    }

    const { rows } = await pool.query(
      `INSERT INTO branches (name, address, phone, map_lat, map_lng) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [name.trim(), address || null, phone || null, mapLat || null, mapLng || null]
    );
    return NextResponse.json({ success: true, id: rows[0].id });
  } catch (err) {
    console.error('Branches POST error:', err);
    return NextResponse.json({ error: 'Не вдалося зберегти філію' }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  if (!(await requirePerm('catalog.manage'))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    await ensureSchema();
    const id = new URL(req.url).searchParams.get('id');
    if (!id) return NextResponse.json({ error: 'Не вказано id' }, { status: 400 });

    const { rows } = await pool.query(`SELECT count(*)::int AS n FROM branches WHERE archived = false`);
    if (rows[0].n <= 1) {
      return NextResponse.json({ error: 'Це остання філія — без неї система не працює' }, { status: 400 });
    }

    // Не видаляємо: до філії прив'язані візити, каси й склад за минулі місяці
    await pool.query(`UPDATE branches SET archived = true WHERE id = $1`, [id]);
    return NextResponse.json({ success: true });
  } catch (err) {
    console.error('Branches DELETE error:', err);
    return NextResponse.json({ error: 'Не вдалося прибрати філію' }, { status: 500 });
  }
}

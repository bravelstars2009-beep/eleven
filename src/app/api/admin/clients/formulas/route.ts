import { NextRequest, NextResponse } from 'next/server';
import pool from '@/lib/db';
import { ensureSchema } from '@/lib/schema';
import { requirePerm } from '@/lib/auth';

export const dynamic = 'force-dynamic';

/** Формули фарбування/тонування: точні грами та номери барвників у картці клієнта. */

export async function GET(req: NextRequest) {
  if (!(await requirePerm('clients.view'))) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    await ensureSchema();
    const email = new URL(req.url).searchParams.get('email');
    if (!email) return NextResponse.json({ error: 'Не вказано email' }, { status: 400 });

    const { rows } = await pool.query(
      `SELECT f.*, br.name AS barber_name
       FROM client_formulas f
       LEFT JOIN barbers br ON br.id::text = f.barber_id
       WHERE f.client_email = $1
       ORDER BY f.created_at DESC`,
      [email]
    );
    return NextResponse.json({ formulas: rows });
  } catch (err) {
    console.error('Formulas GET error:', err);
    return NextResponse.json({ error: 'Не вдалося завантажити формули' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  if (!(await requirePerm('clients.edit'))) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    await ensureSchema();
    const { id, client_email, title, recipe, developer, exposure_min, barber_id } = await req.json();

    if (!client_email || !title || !recipe) {
      return NextResponse.json({ error: 'Потрібні клієнт, назва та склад формули' }, { status: 400 });
    }

    if (id) {
      await pool.query(
        `UPDATE client_formulas SET title = $1, recipe = $2, developer = $3, exposure_min = $4, barber_id = $5
         WHERE id = $6`,
        [title, recipe, developer || null, exposure_min || null, barber_id || null, id]
      );
    } else {
      await pool.query(
        `INSERT INTO client_formulas (client_email, title, recipe, developer, exposure_min, barber_id)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [client_email, title, recipe, developer || null, exposure_min || null, barber_id || null]
      );
    }

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error('Formulas POST error:', err);
    return NextResponse.json({ error: 'Не вдалося зберегти формулу' }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  if (!(await requirePerm('clients.edit'))) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    await ensureSchema();
    const id = new URL(req.url).searchParams.get('id');
    if (!id) return NextResponse.json({ error: 'Не вказано id' }, { status: 400 });
    await pool.query(`DELETE FROM client_formulas WHERE id = $1`, [id]);
    return NextResponse.json({ success: true });
  } catch (err) {
    console.error('Formulas DELETE error:', err);
    return NextResponse.json({ error: 'Не вдалося видалити формулу' }, { status: 500 });
  }
}

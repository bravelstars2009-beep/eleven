import { NextRequest, NextResponse } from 'next/server';
import pool from '@/lib/db';
import { ensureSchema } from '@/lib/schema';
import { requirePerm, ADMIN_EMAILS } from '@/lib/auth';
import { isRole, roleLabel } from '@/lib/roles';

export const dynamic = 'force-dynamic';

export async function GET() {
  if (!(await requirePerm('staff.manage'))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    await ensureSchema();
    const { rows } = await pool.query(
      `SELECT s.*, br.name AS barber_name, br.title AS barber_title
       FROM staff s
       LEFT JOIN barbers br ON br.id::text = s.barber_id
       ORDER BY s.role ASC, s.email ASC`
    );

    return NextResponse.json({
      staff: rows.map((r) => ({
        id: Number(r.id),
        email: r.email,
        name: r.name || '',
        role: r.role,
        roleLabel: roleLabel(r.role),
        barberId: r.barber_id ? String(r.barber_id) : '',
        barberName: r.barber_name || null,
        active: r.active !== false,
      })),
      // Власники з налаштувань сервера — їх не можна змінити з інтерфейсу
      envOwners: ADMIN_EMAILS,
    });
  } catch (err) {
    console.error('Staff GET error:', err);
    return NextResponse.json({ error: 'Не вдалося завантажити доступи' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const me = await requirePerm('staff.manage');
  if (!me) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    await ensureSchema();
    const { email, name, role, barberId, active } = await req.json();

    const cleanEmail = String(email || '').trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      return NextResponse.json({ error: 'Вкажіть коректну пошту Google-акаунта' }, { status: 400 });
    }
    if (!isRole(role)) {
      return NextResponse.json({ error: 'Невідома роль' }, { status: 400 });
    }
    if (role === 'master' && !barberId) {
      return NextResponse.json({ error: 'Для ролі «Майстер» оберіть, кому з майстрів належить акаунт' }, { status: 400 });
    }
    if (ADMIN_EMAILS.includes(cleanEmail)) {
      return NextResponse.json(
        { error: 'Ця пошта задана власником у налаштуваннях сервера — її роль змінити не можна' },
        { status: 400 }
      );
    }

    await pool.query(
      `INSERT INTO staff (email, name, role, barber_id, active)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (email) DO UPDATE
         SET name = EXCLUDED.name,
             role = EXCLUDED.role,
             barber_id = EXCLUDED.barber_id,
             active = EXCLUDED.active`,
      [cleanEmail, name || null, role, role === 'master' ? String(barberId) : null, active !== false]
    );

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error('Staff POST error:', err);
    return NextResponse.json({ error: 'Не вдалося зберегти доступ' }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  const me = await requirePerm('staff.manage');
  if (!me) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    await ensureSchema();
    const id = new URL(req.url).searchParams.get('id');
    if (!id) return NextResponse.json({ error: 'Не вказано id' }, { status: 400 });

    const { rows } = await pool.query(`SELECT email FROM staff WHERE id = $1`, [id]);
    if (rows[0] && rows[0].email.toLowerCase() === me.email.toLowerCase()) {
      return NextResponse.json({ error: 'Не можна забрати доступ у самого себе' }, { status: 400 });
    }

    await pool.query(`DELETE FROM staff WHERE id = $1`, [id]);
    return NextResponse.json({ success: true });
  } catch (err) {
    console.error('Staff DELETE error:', err);
    return NextResponse.json({ error: 'Не вдалося видалити доступ' }, { status: 500 });
  }
}

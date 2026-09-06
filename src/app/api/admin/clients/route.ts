import { NextRequest, NextResponse } from 'next/server';
import pool from '@/lib/db';
import { ensureSchema } from '@/lib/schema';
import { requirePerm } from '@/lib/auth';
import { listClients, getClient, type ClientSort } from '@/lib/crm';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  if (!(await requirePerm('clients.view'))) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    await ensureSchema();
    const { searchParams } = new URL(req.url);
    const email = searchParams.get('email');

    if (email) {
      const client = await getClient(email);
      if (!client) return NextResponse.json({ error: 'Клієнта не знайдено' }, { status: 404 });
      return NextResponse.json({ client });
    }

    const clients = await listClients(
      searchParams.get('search') || '',
      (searchParams.get('sort') as ClientSort) || 'ltv'
    );

    const totals = clients.reduce(
      (acc, c) => ({
        ltv: acc.ltv + c.ltv,
        visits: acc.visits + c.visits,
        noShows: acc.noShows + c.noShows,
      }),
      { ltv: 0, visits: 0, noShows: 0 }
    );

    return NextResponse.json({ clients, totals });
  } catch (err) {
    console.error('Clients GET error:', err);
    return NextResponse.json({ error: 'Не вдалося завантажити клієнтів' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  if (!(await requirePerm('clients.edit'))) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    await ensureSchema();
    const { email, name, phone, notes, tags, birthday, blacklisted } = await req.json();
    if (!email) return NextResponse.json({ error: 'Не вказано email' }, { status: 400 });

    const tagString = Array.isArray(tags)
      ? tags.map((t: string) => String(t).trim()).filter(Boolean).join(', ')
      : String(tags ?? '');

    await pool.query(
      `INSERT INTO clients (email, name, phone, notes, tags, birthday, blacklisted, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, CURRENT_TIMESTAMP)
       ON CONFLICT (email) DO UPDATE SET
         name = EXCLUDED.name,
         phone = EXCLUDED.phone,
         notes = EXCLUDED.notes,
         tags = EXCLUDED.tags,
         birthday = EXCLUDED.birthday,
         blacklisted = EXCLUDED.blacklisted,
         updated_at = CURRENT_TIMESTAMP`,
      [email, name || null, phone || null, notes || '', tagString, birthday || null, !!blacklisted]
    );

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error('Clients POST error:', err);
    return NextResponse.json({ error: 'Не вдалося зберегти картку' }, { status: 500 });
  }
}

import { NextRequest, NextResponse } from 'next/server';
import pool from '@/lib/db';
import { requirePerm } from '@/lib/auth';

export const dynamic = 'force-dynamic';

const DEFAULTS: Record<string, string> = {
  phone: 'tel:+380000000000',
  email: 'hello@eleven.ua',
  address: 'Україна, Валенберга 12',
  time_slots: '10:00, 11:00, 12:00, 13:00, 14:00, 15:00, 16:00, 17:00, 18:00, 19:00',
  days_off: '',
  hero_title: 'Твій стиль.<br/><em>Твої правила.</em>',
  hero_description: 'Не ховайся від світу. Дивись йому прямо в очі. Запишись онлайн за 1 хвилину.',
  admin_push_filter: 'all',
  admin_notify_only_liliya: 'false',
  map_lat: '',
  map_lng: '',
  map_url: '',
  payroll_reminder_day: '',
  festive_theme: 'new_year',
};

/** Ключі, які дозволено писати з адмінки. */
const WRITABLE = Object.keys(DEFAULTS);

export async function GET() {
  try {
    const result = await pool.query(`SELECT key, value FROM site_settings`);
    const settings: Record<string, string> = { ...DEFAULTS };
    for (const row of result.rows) {
      if (WRITABLE.includes(row.key)) {
        settings[row.key] = row.value;
      }
    }
    return NextResponse.json(settings);
  } catch (error) {
    console.error('Settings GET error:', error);
    return NextResponse.json({ error: 'Failed to fetch settings' }, { status: 500 });
  }
}

/** Дозволяє в hero_title лише переноси <br/> та акценти <em>...</em>, вирізаючи будь-які інші теги. */
function sanitizeHeroTitle(raw: string): string {
  return String(raw || '')
    .replace(/<br\s*\/?>/gi, '{{BR}}')
    .replace(/<em>/gi, '{{EM}}')
    .replace(/<\/em>/gi, '{{/EM}}')
    .replace(/<[^>]*>/g, '')
    .replace(/\{\{BR\}\}/g, '<br/>')
    .replace(/\{\{EM\}\}/g, '<em>')
    .replace(/\{\{\/EM\}\}/g, '</em>')
    .slice(0, 300);
}

export async function POST(req: NextRequest) {
  if (!(await requirePerm('settings.manage'))) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    const body = await req.json();

    const entries = Object.entries(body)
      .filter(([key]) => WRITABLE.includes(key))
      .map(([key, value]) => {
        if (typeof value === 'boolean') return [key, value ? 'true' : 'false'] as const;
        const str = value === null || value === undefined ? DEFAULTS[key] ?? '' : String(value);
        if (key === 'hero_title') return [key, sanitizeHeroTitle(str)] as const;
        return [key, str] as const;
      });

    if (!entries.length) return NextResponse.json({ error: 'Немає що зберігати' }, { status: 400 });

    for (const [key, value] of entries) {
      await pool.query(
        `INSERT INTO site_settings (key, value) VALUES ($1, $2)
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
        [key, value]
      );
    }

    return NextResponse.json({ success: true, saved: entries.length });
  } catch (error) {
    console.error('Settings POST error:', error);
    return NextResponse.json({ error: 'Failed to update settings' }, { status: 500 });
  }
}

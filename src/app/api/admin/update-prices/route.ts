import { NextResponse } from 'next/server';
import pool from '@/lib/db';
export const dynamic = 'force-dynamic';

export async function GET() {
  const updates = [
    { nameMatch: '%НОЖНИЦІ + МАШИНКА%', text: 'Молодший-Барбер: 600 ГРН' },
    { nameMatch: '%ПІД МАШИНКУ | ОДНА НАСАДКА%', text: 'Молодший-Барбер: 400 ГРН' },
    { nameMatch: '%НОЖНИЦІ]%', text: 'Молодший-Барбер: 650 ГРН' },
    { nameMatch: '%ТРИМЕР + ШЕЙВЕР%', text: 'Молодший-Барбер: 800 ГРН' },
    { nameMatch: '%ТАТО + СИН%', text: 'Молодший-Барбер: 1000 ГРН' },
    { nameMatch: '%МОДЕЛЮВАННЯ БОРОДИ%', text: 'Молодший-Барбер: 300 ГРН' },
    { nameMatch: 'ДИТЯЧА СТРИЖКА', text: 'Молодший-Барбер: 500 ГРН' },
    { nameMatch: '%WAX%', text: 'Молодший-Барбер: 100 ГРН' }
  ];

  try {
    for (const u of updates) {
      await pool.query(
        UPDATE services SET description = description || ' | ' ||  WHERE name LIKE  AND description NOT LIKE ,
        [u.text, u.nameMatch, '%' + u.text + '%']
      );
    }
    return NextResponse.json({ success: true });
  } catch (err: any) {
    return NextResponse.json({ error: err.message });
  }
}

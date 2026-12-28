import { NextRequest, NextResponse } from 'next/server';
import pool from '@/lib/db';
import { ensureSchema } from '@/lib/schema';
import { requirePerm } from '@/lib/auth';
import { setServerSecret } from '@/lib/secrets';
import { getAiConfigSummary, testAiConnection } from '@/lib/ai/provider';

export const dynamic = 'force-dynamic';

/** Повертає статус конфігурації ШІ (НІКОЛИ не повертає самі API-ключі). */
export async function GET() {
  if (!(await requirePerm('settings.manage'))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    await ensureSchema();
    const summary = await getAiConfigSummary();
    return NextResponse.json(summary);
  } catch (err) {
    console.error('AI config GET error:', err);
    return NextResponse.json({ error: 'Не вдалося завантажити налаштування ШІ' }, { status: 500 });
  }
}

/** Зберігає провайдер, модель і write-only API-ключі в server_secrets або перевіряє підключення. */
export async function POST(req: NextRequest) {
  if (!(await requirePerm('settings.manage'))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    await ensureSchema();
    const body = await req.json();

    if (body?.action === 'test') {
      const result = await testAiConnection();
      return NextResponse.json(result, { status: result.ok ? 200 : 400 });
    }

    const provider = ['auto', 'gemini', 'openai'].includes(String(body?.provider))
      ? String(body.provider)
      : 'auto';
    const model = String(body?.model || '').trim().slice(0, 100);
    const baseUrl = String(body?.baseUrl || '').trim().slice(0, 250);

    const pairs: [string, string][] = [
      ['ai_provider', provider],
      ['ai_model', model],
      ['ai_base_url', baseUrl],
    ];
    for (const [k, v] of pairs) {
      await pool.query(
        `INSERT INTO site_settings (key, value) VALUES ($1, $2)
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
        [k, v]
      );
    }

    if (body?.clearGeminiKey) {
      await setServerSecret('gemini_api_key', null);
    } else if (typeof body?.geminiApiKey === 'string' && body.geminiApiKey.trim()) {
      await setServerSecret('gemini_api_key', body.geminiApiKey.trim());
    }

    if (body?.clearOpenaiKey) {
      await setServerSecret('openai_api_key', null);
    } else if (typeof body?.openaiApiKey === 'string' && body.openaiApiKey.trim()) {
      await setServerSecret('openai_api_key', body.openaiApiKey.trim());
    }

    const summary = await getAiConfigSummary();
    return NextResponse.json({ ok: true, ...summary });
  } catch (err) {
    console.error('AI config POST error:', err);
    return NextResponse.json({ error: 'Не вдалося зберегти налаштування ШІ' }, { status: 500 });
  }
}

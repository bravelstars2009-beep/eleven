import { NextRequest, NextResponse } from 'next/server';
import pool from '@/lib/db';
import { ensureSchema } from '@/lib/schema';
import { requirePerm } from '@/lib/auth';
import { setServerSecret } from '@/lib/secrets';
import { getAiConfigSummary, testAiConnection } from '@/lib/ai/provider';
import { getAiSubscriptionStatus, type AiSubscriptionStatus } from '@/lib/ai/subscription';

export const dynamic = 'force-dynamic';

function toPublicSummary(
  summary: Awaited<ReturnType<typeof getAiConfigSummary>>,
  subscription: AiSubscriptionStatus
) {
  const engineMode =
    summary.preferredProvider === 'gemini'
      ? 'primary'
      : summary.preferredProvider === 'openai'
        ? 'secondary'
        : 'auto';
  return {
    configured: summary.configured,
    engineMode,
    customModel: summary.customModel,
    baseUrl: summary.baseUrl,
    primaryKey: summary.gemini,
    secondaryKey: summary.openai,
    subscription: {
      active: subscription.active,
      expired: subscription.expired,
      paused: subscription.paused,
      unlimited: subscription.unlimited,
      until: subscription.until,
      untilFormatted: subscription.untilFormatted,
      daysLeft: subscription.daysLeft,
      message: subscription.userMessage,
    },
  };
}

/** Повертає статус конфігурації ШІ (НІКОЛИ не повертає самі API-ключі). */
export async function GET() {
  if (!(await requirePerm('settings.manage'))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    await ensureSchema();
    const [summary, subscription] = await Promise.all([
      getAiConfigSummary(),
      getAiSubscriptionStatus({ notifyDev: false }),
    ]);
    return NextResponse.json(toPublicSummary(summary, subscription));
  } catch (err) {
    console.error('AI config GET error:', err);
    return NextResponse.json({ error: 'Не вдалося завантажити налаштування ШІ' }, { status: 500 });
  }
}

/** Зберігає параметри рушія і write-only API-ключі в server_secrets або перевіряє підключення. */
export async function POST(req: NextRequest) {
  if (!(await requirePerm('settings.manage'))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    await ensureSchema();
    const body = await req.json();

    if (body?.action === 'test') {
      const result = await testAiConnection();
      return NextResponse.json(
        result.ok ? { ok: true, reply: result.reply } : { ok: false, error: result.error },
        { status: result.ok ? 200 : 400 }
      );
    }

    const rawMode = String(body?.engineMode || body?.provider || 'auto');
    const provider =
      rawMode === 'primary' || rawMode === 'gemini'
        ? 'gemini'
        : rawMode === 'secondary' || rawMode === 'openai'
          ? 'openai'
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

    const primarySecret =
      typeof body?.primaryApiKey === 'string' && body.primaryApiKey.trim()
        ? body.primaryApiKey.trim()
        : typeof body?.geminiApiKey === 'string' && body.geminiApiKey.trim()
          ? body.geminiApiKey.trim()
          : '';
    const secondarySecret =
      typeof body?.secondaryApiKey === 'string' && body.secondaryApiKey.trim()
        ? body.secondaryApiKey.trim()
        : typeof body?.openaiApiKey === 'string' && body.openaiApiKey.trim()
          ? body.openaiApiKey.trim()
          : '';

    if (body?.clearPrimaryKey || body?.clearGeminiKey) {
      await setServerSecret('gemini_api_key', null);
    } else if (primarySecret) {
      await setServerSecret('gemini_api_key', primarySecret);
    }

    if (body?.clearSecondaryKey || body?.clearOpenaiKey) {
      await setServerSecret('openai_api_key', null);
    } else if (secondarySecret) {
      await setServerSecret('openai_api_key', secondarySecret);
    }

    const [summary, subscription] = await Promise.all([
      getAiConfigSummary(),
      getAiSubscriptionStatus({ notifyDev: false }),
    ]);
    return NextResponse.json({ ok: true, ...toPublicSummary(summary, subscription) });
  } catch (err) {
    console.error('AI config POST error:', err);
    return NextResponse.json({ error: 'Не вдалося зберегти налаштування ШІ' }, { status: 500 });
  }
}

import { NextRequest, NextResponse } from 'next/server';
import pool from '@/lib/db';
import { ensureSchema } from '@/lib/schema';
import { currentStaff } from '@/lib/auth';
import { roleLabel } from '@/lib/roles';
import { isDeveloperActor } from '@/lib/telegram';
import { AI_GENERIC_ERROR, AiReportedError, notifyDevAiError, transcribeAudio } from '@/lib/ai/provider';
import { AiSubscriptionExpiredError, assertAiSubscriptionActive } from '@/lib/ai/subscription';

export const dynamic = 'force-dynamic';

const MAX_AUDIO_BYTES = 6 * 1024 * 1024; // 6 МБ (~3+ хвилини голосового запису)

/** Приймає аудіозапис з браузера та повертає розпізнаний текст для Eleven AI. */
export async function POST(req: NextRequest) {
  const staff = await currentStaff();
  if (!staff) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const isDev = await isDeveloperActor({
    telegramChatId: staff.telegramId,
    email: staff.email,
  });

  const actorKey = staff.barberId
    ? `barber:${staff.barberId}`
    : `email:${staff.email.toLowerCase()}`;

  const debug = {
    channel: 'Веб-чат (голос)',
    actorKey,
    actorName: staff.name || staff.email,
    actorRole: roleLabel(staff.role),
    isDev,
  };

  try {
    await ensureSchema();
    await assertAiSubscriptionActive();

    const contentType = req.headers.get('content-type') || '';
    let audioBuffer: Buffer | null = null;
    let mimeType = 'audio/webm';

    if (contentType.includes('multipart/form-data')) {
      const formData = await req.formData();
      const file = formData.get('audio');
      if (!file || typeof file === 'string') {
        return NextResponse.json({ error: 'Аудіозапис не отримано.' }, { status: 400 });
      }
      if (file.size === 0) {
        return NextResponse.json({ error: 'Порожній аудіозапис.' }, { status: 400 });
      }
      if (file.size > MAX_AUDIO_BYTES) {
        return NextResponse.json({ error: 'Голосове повідомлення занадто довге (макс. 6 МБ).' }, { status: 400 });
      }
      audioBuffer = Buffer.from(await file.arrayBuffer());
      mimeType = file.type || 'audio/webm';
    } else {
      const body = (await req.json().catch(() => null)) as { audioBase64?: string; mimeType?: string } | null;
      if (!body?.audioBase64) {
        return NextResponse.json({ error: 'Аудіозапис не отримано.' }, { status: 400 });
      }
      audioBuffer = Buffer.from(String(body.audioBase64), 'base64');
      if (audioBuffer.length === 0 || audioBuffer.length > MAX_AUDIO_BYTES) {
        return NextResponse.json({ error: 'Неприпустимий розмір аудіозапису.' }, { status: 400 });
      }
      mimeType = String(body.mimeType || 'audio/webm');
    }

    const { rows: barbers } = await pool
      .query<{ id: number; name: string }>(`SELECT id, name FROM barbers ORDER BY id ASC`)
      .catch(() => ({ rows: [] as { id: number; name: string }[] }));

    if (staff.barberId) {
      const own = barbers.find((b) => String(b.id) === String(staff.barberId));
      if (own?.name) debug.actorName = own.name;
    }

    const text = await transcribeAudio({
      audioBuffer,
      mimeType,
      barberNames: barbers.map((b) => b.name).filter(Boolean),
      debug,
    });

    if (!text) {
      return NextResponse.json(
        { error: 'Мовлення не розпізнано — спробуйте сказати трохи голосніше.' },
        { status: 422 }
      );
    }

    return NextResponse.json({ ok: true, text });
  } catch (err: unknown) {
    if (err instanceof AiSubscriptionExpiredError) {
      return NextResponse.json({ error: err.message, subscriptionExpired: true }, { status: 402 });
    }
    console.error('AI transcribe error:', err);
    if (!(err instanceof AiReportedError)) {
      void notifyDevAiError({
        reason: 'Помилка розпізнавання голосу (веб)',
        details: err instanceof Error ? err.message : String(err),
        context: 'voice',
        debug,
      });
    }
    return NextResponse.json({ error: AI_GENERIC_ERROR }, { status: 500 });
  }
}

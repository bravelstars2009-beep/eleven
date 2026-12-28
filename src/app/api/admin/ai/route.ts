import { NextRequest, NextResponse } from 'next/server';
import pool from '@/lib/db';
import { ensureSchema } from '@/lib/schema';
import { currentStaff, type StaffContext } from '@/lib/auth';
import { roleLabel } from '@/lib/roles';
import {
  deleteConversation,
  getConversationMessages,
  listConversations,
  resolvePendingConfirmation,
  runAiTurn,
} from '@/lib/ai/agent';
import { AI_GENERIC_ERROR, AiReportedError, getAiConfigSummary, notifyDevAiError } from '@/lib/ai/provider';
import { AiSubscriptionExpiredError, getAiSubscriptionStatus } from '@/lib/ai/subscription';
import type { AiActorContext } from '@/lib/ai/tools';

export const dynamic = 'force-dynamic';

/** Знаходить усі owner_key поточного співробітника (веб + привʼязаний Telegram), щоб історія була спільною. */
async function resolveStaffKeys(staff: StaffContext): Promise<{
  primaryKey: string;
  allKeys: string[];
  telegramId: string | null;
}> {
  const primaryKey = `staff:${staff.email.toLowerCase()}`;
  const keys = new Set<string>([primaryKey]);
  let tgId: string | null = staff.telegramId ? String(staff.telegramId).trim() : null;

  if (!tgId) {
    const { rows } = await pool
      .query<{ telegramid: string }>(`SELECT telegramId FROM telegram_links WHERE lower(email) = lower($1) LIMIT 1`, [
        staff.email,
      ])
      .catch(() => ({ rows: [] as { telegramid: string }[] }));
    if (rows[0]?.telegramid) tgId = String(rows[0].telegramid);
  }

  if (!tgId && staff.barberId) {
    const { rows } = await pool
      .query<{ telegram_id: string }>(`SELECT telegram_id FROM barbers WHERE id::text = $1 LIMIT 1`, [staff.barberId])
      .catch(() => ({ rows: [] as { telegram_id: string }[] }));
    if (rows[0]?.telegram_id) tgId = String(rows[0].telegram_id);
  }

  if (tgId) keys.add(`tg:${tgId}`);
  return { primaryKey, allKeys: [...keys], telegramId: tgId };
}

function buildActor(staff: StaffContext, ownerKey: string, telegramId: string | null): AiActorContext {
  return {
    ownerKey,
    email: staff.email,
    name: staff.name || staff.email,
    role: staff.role,
    barberId: staff.barberId,
    branchId: staff.branchId,
    channel: 'web',
    telegramChatId: telegramId,
  };
}

export async function GET(req: NextRequest) {
  const staff = await currentStaff();
  if (!staff) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    await ensureSchema();
    const { allKeys } = await resolveStaffKeys(staff);
    const sp = new URL(req.url).searchParams;
    const requestedId = sp.get('conversationId') ? Number(sp.get('conversationId')) : null;

    const [config, subscription, conversations] = await Promise.all([
      getAiConfigSummary(),
      getAiSubscriptionStatus({ notifyDev: true }),
      listConversations(allKeys),
    ]);

    const activeConversationId =
      requestedId && conversations.some((c) => c.id === requestedId)
        ? requestedId
        : conversations[0]?.id ?? null;

    const messages = activeConversationId
      ? await getConversationMessages(activeConversationId, allKeys)
      : [];

    return NextResponse.json({
      config: {
        configured: config.configured,
        engineName: 'Eleven AI',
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
      },
      actor: {
        role: staff.role,
        roleLabel: roleLabel(staff.role),
        barberId: staff.barberId,
        name: staff.name || staff.email,
      },
      conversations,
      activeConversationId,
      messages: messages.map((m) => ({ ...m, model: null })),
    });
  } catch (err) {
    console.error('AI GET error:', err);
    if (!(err instanceof AiReportedError)) {
      void notifyDevAiError({
        reason: 'Помилка завантаження чату (GET /api/admin/ai)',
        details: err instanceof Error ? err.message : String(err),
        context: 'chat',
        debug: { channel: 'Веб-чат', actorName: staff.name || staff.email, actorRole: roleLabel(staff.role) },
      });
    }
    return NextResponse.json({ error: AI_GENERIC_ERROR }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const staff = await currentStaff();
  if (!staff) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    await ensureSchema();
    const body = await req.json();
    const message = String(body?.message || '').trim();
    const requestedConvId = body?.conversationId ? Number(body.conversationId) : null;

    if (!message) {
      return NextResponse.json({ error: 'Введіть повідомлення' }, { status: 400 });
    }

    const { primaryKey, allKeys, telegramId } = await resolveStaffKeys(staff);

    // Якщо користувач пише в існуючий чат (напр., продовжує свій Telegram-чат) — зберігаємо його owner_key
    let effectiveOwnerKey = primaryKey;
    let validConvId: number | null = null;
    if (requestedConvId) {
      const { rows } = await pool.query(
        `SELECT id, owner_key FROM ai_conversations WHERE id = $1 AND owner_key = ANY($2::text[]) LIMIT 1`,
        [requestedConvId, allKeys]
      );
      if (rows[0]) {
        validConvId = Number(rows[0].id);
        effectiveOwnerKey = String(rows[0].owner_key);
      }
    }

    const actor = buildActor(staff, effectiveOwnerKey, telegramId);
    const result = await runAiTurn({
      actor,
      message,
      conversationId: validConvId,
    });

    const conversations = await listConversations(allKeys);

    return NextResponse.json({
      ok: true,
      conversationId: result.conversationId,
      userMessageId: result.userMessageId,
      assistantMessage: {
        id: result.assistantMessageId,
        role: 'assistant',
        content: result.reply,
        actions: result.actions,
        pendingConfirmation: result.pendingConfirmation,
        model: null,
        createdAt: new Date().toISOString(),
      },
      mutated: result.mutated,
      conversations,
    });
  } catch (err: unknown) {
    if (err instanceof AiSubscriptionExpiredError) {
      return NextResponse.json({ error: err.message, subscriptionExpired: true }, { status: 402 });
    }
    console.error('AI POST error:', err);
    if (!(err instanceof AiReportedError)) {
      void notifyDevAiError({
        reason: 'Помилка виконання запиту (POST /api/admin/ai)',
        details: err instanceof Error ? err.message : String(err),
        context: 'chat',
        debug: { channel: 'Веб-чат', actorName: staff.name || staff.email, actorRole: roleLabel(staff.role) },
      });
    }
    return NextResponse.json({ error: AI_GENERIC_ERROR }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  const staff = await currentStaff();
  if (!staff) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    await ensureSchema();
    const body = await req.json();
    const token = String(body?.token || '').trim();
    const decision = body?.decision === 'confirm' ? 'confirm' : body?.decision === 'cancel' ? 'cancel' : null;
    if (!token || !decision) {
      return NextResponse.json({ error: 'Некоректний запит підтвердження' }, { status: 400 });
    }

    const { primaryKey, allKeys, telegramId } = await resolveStaffKeys(staff);
    const actor = buildActor(staff, primaryKey, telegramId);
    const res = await resolvePendingConfirmation(token, allKeys, decision, actor);

    const messages = res.conversationId ? await getConversationMessages(res.conversationId, allKeys) : [];
    return NextResponse.json({
      ok: res.ok,
      reply: res.reply,
      actions: res.actions,
      mutated: res.mutated,
      conversationId: res.conversationId,
      messages,
    });
  } catch (err: unknown) {
    if (err instanceof AiSubscriptionExpiredError) {
      return NextResponse.json({ error: err.message, subscriptionExpired: true }, { status: 402 });
    }
    console.error('AI PATCH error:', err);
    if (!(err instanceof AiReportedError)) {
      void notifyDevAiError({
        reason: 'Помилка підтвердження дії (PATCH /api/admin/ai)',
        details: err instanceof Error ? err.message : String(err),
        context: 'chat',
        debug: { channel: 'Веб-чат', actorName: staff.name || staff.email, actorRole: roleLabel(staff.role) },
      });
    }
    return NextResponse.json({ error: AI_GENERIC_ERROR }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  const staff = await currentStaff();
  if (!staff) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    await ensureSchema();
    const id = Number(new URL(req.url).searchParams.get('id'));
    if (!id || !Number.isInteger(id)) {
      return NextResponse.json({ error: 'Вкажіть id чату' }, { status: 400 });
    }

    const { allKeys } = await resolveStaffKeys(staff);
    await deleteConversation(id, allKeys);
    const conversations = await listConversations(allKeys);
    return NextResponse.json({ ok: true, conversations });
  } catch (err) {
    console.error('AI DELETE error:', err);
    return NextResponse.json({ error: AI_GENERIC_ERROR }, { status: 500 });
  }
}

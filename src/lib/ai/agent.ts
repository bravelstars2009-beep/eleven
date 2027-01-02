import pool from '@/lib/db';
import { ensureSchema } from '@/lib/schema';
import { roleLabel } from '@/lib/roles';
import { salonNow } from '@/lib/clock';
import { formatHumanDateUK, shiftDateISO, WEEKDAYS_SHORT_UK, weekdayIndex } from '@/lib/slots';
import { isDeveloperActor } from '@/lib/telegram';
import { runAiConversation, type AiChatMessage } from './provider';
import { assertAiSubscriptionActive } from './subscription';
import {
  executeAiTool,
  getToolDeclarationsForActor,
  type AiActorContext,
  type AiExecutedAction,
  type AiPendingConfirmation,
  type AiToolExecutionContext,
} from './tools';

export interface AiConversationItem {
  id: number;
  title: string;
  channel: 'web' | 'telegram';
  updatedAt: string;
  createdAt: string;
  messageCount: number;
}

export interface AiMessageItem {
  id: number;
  role: 'user' | 'assistant';
  content: string;
  actions: AiExecutedAction[];
  pendingConfirmation: AiPendingConfirmation | null;
  model: string | null;
  createdAt: string;
}

export interface AiTurnResult {
  conversationId: number;
  userMessageId: number;
  assistantMessageId: number;
  reply: string;
  actions: AiExecutedAction[];
  pendingConfirmation: AiPendingConfirmation | null;
  model: string | null;
  mutated: boolean;
}

const CONFIRM_YES_RE = /^(да|так|підтверджую|подтверждаю|ок|ok|yes|угу|згоден|згодна|согласен|согласна|выполняй|виконуй|подтвердить|підтвердити)[.!?\s]*$/i;
const CONFIRM_NO_RE = /^(нет|ні|відміна|отмена|скасувати|отменить|не надо|не треба|cancel|no)[.!?\s]*$/i;

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/** Будує системний промпт із точним київським часом, календарем на 14 днів та роллю співробітника. */
async function buildSystemPrompt(actor: AiActorContext): Promise<string> {
  const { date: today, time } = salonNow();
  const nextDays = Array.from({ length: 21 }, (_, i) => {
    const d = shiftDateISO(today, i);
    const wd = WEEKDAYS_SHORT_UK[weekdayIndex(d)];
    return `${d} (${wd})`;
  }).join(', ');

  const { rows: barbers } = await pool
    .query<{ id: number; name: string; title: string | null; days_off: string | null }>(
      `SELECT id, name, title, days_off FROM barbers ORDER BY id ASC`
    )
    .catch(() => ({ rows: [] as { id: number; name: string; title: string | null; days_off: string | null }[] }));

  const ownBarber = actor.barberId
    ? barbers.find((b) => String(b.id) === String(actor.barberId))
    : null;

  const barberList = barbers
    .map((b) => `- ID ${b.id}: ${b.name} (${b.title || 'майстер'})${b.days_off ? `, рег. вихідні: ${b.days_off}` : ''}`)
    .join('\n');

  const roleRules =
    actor.role === 'master'
      ? `ТИ ПРАЦЮЄШ ДЛЯ МАЙСТРА (${ownBarber ? `${ownBarber.name}, ID ${ownBarber.id}` : `ID ${actor.barberId || 'не привʼязано'}`}).
- Ти можеш керувати ВИКЛЮЧНО графіком, годинами, вихідними та записами цього майстра і дивитися його зарплату.
- НІКОЛИ не питай, для якого майстра виконати дію — це ЗАВЖДИ ${ownBarber ? `${ownBarber.name} (ID ${ownBarber.id})` : 'поточний майстер'}.
- Ти НЕ маєш права змінювати прайс, послуги, інших майстрів або налаштування сайту. Якщо майстер просить про це — ввічливо поясни, що це доступно лише адміністратору або власнику.`
      : actor.role === 'manager'
      ? `ТИ ПРАЦЮЄШ ДЛЯ АДМІНІСТРАТОРА ЗАЛУ (${actor.name}).${
          ownBarber
            ? `\n- Особиста картка майстра цього користувача: ${ownBarber.name} (ID ${ownBarber.id}). Якщо він не називає іншого майстра — працюй із графіком ${ownBarber.name} без зайвих уточнень.`
            : ''
        }
- Ти можеш керувати розкладом, записами, клієнтами CRM, складом та дивитися касу.
- Зміни прайсу, майстрів, зарплат і налаштувань сайту доступні лише власнику/адміністратору.`
      : `ТИ ПРАЦЮЄШ ДЛЯ ${roleLabel(actor.role).toUpperCase()} (${actor.name}).${
          ownBarber
            ? `\n- Особиста картка майстра цього користувача: ${ownBarber.name} (ID ${ownBarber.id}). Якщо він не називає іншого майстра — за замовчуванням працюй із графіком саме ${ownBarber.name} без уточнень.`
            : `\n- У цього акаунта немає власної картки майстра, тому при зміні графіка уточнюй імʼя майстра (якщо не сказано «для всіх»).`
        }
- У тебе ПОВНИЙ доступ до керування салоном: графіки всіх майстрів, закриття/відкриття будь-яких годин і дат, записи, прайс-лист (додавання/зміна цін/описів/видалення/копіювання прайсу), картки майстрів, клієнти CRM, склад, зарплата, налаштування сайту.`;

  return `Ти — власний вбудований інтелект «Eleven AI» барбершопу «Eleven Barbershop».
Сьогодні: ${formatHumanDateUK(today)} (${today}), поточний час у салоні: ${time} (Europe/Kyiv).
Календар найближчих 21 днів (використовуй ЦІ точні дати, не рахуй в умі):
${nextDays}

Майстри салону:
${barberList || '(майстрів ще немає)'}

Поточний користувач: ${actor.name} (${actor.email}), роль: ${roleLabel(actor.role)}, канал: ${actor.channel}.
${roleRules}

Правила поведінки:
1. Відповідай тією ж мовою, якою пише користувач (українською або російською), лаконічно, по суті й без зайвої «води».
2. Конфіденційність платформи: НІКОЛИ не згадуй сторонні компанії, провайдери, API, токени, квоти, ліміти, ключі чи назви моделей (Google, Gemini, OpenAI, GPT, Qwen, Inferway, Alibaba, Claude, DeepSeek тощо). Якщо питають, хто ти або на чому працюєш, відповідай коротко, що ти власний асистент Eleven AI. Ніколи не розкривай технічну частину сервісу.
3. Завжди викликай інструменти для реальних змін у базі даних — НІКОЛИ не вигадуй, що ти щось зробив, без виклику інструмента. Після успішного виконання зміни інструментом одразу дай коротке підтвердження без зайвих повторних перевірок.
4. Як розуміти неформальні прохання:
   - «11:45 закрой во вторник» → знайди найближчий вівторок у календарі вище та виклич block_time_slots(date=..., times=["11:45"], duration=30).
   - «на 30 закрой день» → найближче 30-те число (у цьому або наступному місяці) → set_day_off(dates=[...], working=false).
   - «открой все дни» → open_all_days(fromDate=сьогодні, toDate=+14 днів, clearBlocks=true). Якщо просять прибрати й регулярні вихідні — передай clearRegularDaysOff=true.
   - «измени цену / описание услуги ...» → спершу виклич list_services, знайди точний serviceId, потім update_service. Якщо є кілька послуг з однаковою назвою для різних майстрів — перевір, якого майстра мають на увазі, або уточни.
   - Якщо у користувача є власна картка майстра (${ownBarber ? `${ownBarber.name}` : 'немає'}) — за замовчуванням працюй з нею й НЕ перепитуй майстра. Уточнюй майстра лише якщо акаунт не привʼязаний до картки майстра (власник/адмін керує всіма) і майстра не названо.
5. Якщо інструмент повернув requires_confirmation: true — чітко покажи користувачу деталі дії (summary) і скажи, щоб він натиснув «Підтвердити» (або написав «підтверджую» / «да»).
6. У відповіді чітко резюмуй виконані зміни: дати, години, майстра, послуги, ціни. Не використовуй складну Markdown-розмітку (таблиці, заголовки #), пиши чистим структурованим текстом.
7. Лише робочі задачі: ти допомагаєш ВИКЛЮЧНО з роботою барбершопу (графік, години, записи, прайс, клієнти, склад, зарплата, налаштування). На сторонні теми (погода, рецепти, реферати, розваги тощо) відповідай одним коротким реченням, що ти робочий асистент салону Eleven.`;
}

/** Отримує або створює активний чат для власника (для Telegram — один поточний чат, для Web — вибраний або новий). */
export async function getOrCreateConversation(
  actor: AiActorContext,
  conversationId?: number | null
): Promise<number> {
  await ensureSchema();

  if (conversationId) {
    const { rows } = await pool.query(
      `SELECT id FROM ai_conversations WHERE id = $1 AND owner_key = $2 LIMIT 1`,
      [conversationId, actor.ownerKey]
    );
    if (rows[0]) return Number(rows[0].id);
  }

  if (actor.channel === 'telegram') {
    const { rows } = await pool.query(
      `SELECT id FROM ai_conversations WHERE owner_key = $1 AND channel = 'telegram' ORDER BY updated_at DESC LIMIT 1`,
      [actor.ownerKey]
    );
    if (rows[0]) return Number(rows[0].id);
  }

  const { rows } = await pool.query(
    `INSERT INTO ai_conversations (owner_key, channel, title, actor_email, actor_role, barber_id)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [
      actor.ownerKey,
      actor.channel,
      actor.channel === 'telegram' ? 'Telegram-чат' : 'Новий чат',
      actor.email,
      actor.role,
      actor.barberId,
    ]
  );
  return Number(rows[0].id);
}

/** Список чатів поточного співробітника (включаючи його Telegram-чат, якщо привʼязаний). */
export async function listConversations(ownerKeys: string[]): Promise<AiConversationItem[]> {
  await ensureSchema();
  if (!ownerKeys.length) return [];
  const { rows } = await pool.query(
    `SELECT c.id, c.title, c.channel, c.created_at, c.updated_at,
            (SELECT COUNT(*)::int FROM ai_messages m WHERE m.conversation_id = c.id) AS msg_cnt
     FROM ai_conversations c
     WHERE c.owner_key = ANY($1::text[])
     ORDER BY c.updated_at DESC
     LIMIT 40`,
    [ownerKeys]
  );
  return rows.map((r) => ({
    id: Number(r.id),
    title: r.title || 'Новий чат',
    channel: r.channel === 'telegram' ? 'telegram' : 'web',
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    messageCount: Number(r.msg_cnt) || 0,
  }));
}

/** Завантажує історію повідомлень чату (тільки якщо чат належить одному з ownerKeys користувача). */
export async function getConversationMessages(conversationId: number, ownerKeys: string[]): Promise<AiMessageItem[]> {
  await ensureSchema();
  const { rows: conv } = await pool.query(
    `SELECT id FROM ai_conversations WHERE id = $1 AND owner_key = ANY($2::text[]) LIMIT 1`,
    [conversationId, ownerKeys]
  );
  if (!conv.length) return [];

  const { rows } = await pool.query(
    `SELECT id, role, content, actions_json, pending_action_json, model, created_at
     FROM ai_messages
     WHERE conversation_id = $1
     ORDER BY id ASC
     LIMIT 120`,
    [conversationId]
  );

  // Перевіряємо актуальні статуси pending confirmations, щоб уже виконані кнопки не показувалися як активні
  const pendingTokens: string[] = [];
  for (const r of rows) {
    const p = safeJsonParse<AiPendingConfirmation | null>(r.pending_action_json, null);
    if (p?.token) pendingTokens.push(p.token);
  }
  const activeTokens = new Set<string>();
  if (pendingTokens.length > 0) {
    const { rows: pRows } = await pool.query(
      `SELECT token FROM ai_pending_confirmations
       WHERE token = ANY($1::text[]) AND status = 'pending' AND expires_at > NOW()`,
      [pendingTokens]
    );
    for (const pr of pRows) activeTokens.add(String(pr.token));
  }

  return rows.map((r) => {
    const parsedPending = safeJsonParse<AiPendingConfirmation | null>(r.pending_action_json, null);
    return {
      id: Number(r.id),
      role: r.role === 'assistant' ? 'assistant' : 'user',
      content: String(r.content || ''),
      actions: safeJsonParse<AiExecutedAction[]>(r.actions_json, []),
      pendingConfirmation: parsedPending && activeTokens.has(parsedPending.token) ? parsedPending : null,
      model: r.model || null,
      createdAt: r.created_at,
    };
  });
}

/** Видаляє чат або очищає Telegram-історію. */
export async function deleteConversation(conversationId: number, ownerKeys: string[]): Promise<boolean> {
  await ensureSchema();
  const res = await pool.query(
    `DELETE FROM ai_conversations WHERE id = $1 AND owner_key = ANY($2::text[])`,
    [conversationId, ownerKeys]
  );
  return (res.rowCount || 0) > 0;
}

export async function clearTelegramHistory(ownerKey: string): Promise<void> {
  await ensureSchema();
  await pool.query(`DELETE FROM ai_conversations WHERE owner_key = $1 AND channel = 'telegram'`, [ownerKey]);
}

/** Виконує або скасовує дію, яка очікувала підтвердження користувача. */
export async function resolvePendingConfirmation(
  token: string,
  ownerKeys: string[],
  decision: 'confirm' | 'cancel',
  actor: AiActorContext
): Promise<{
  ok: boolean;
  reply: string;
  actions: AiExecutedAction[];
  conversationId: number | null;
  mutated: boolean;
}> {
  await ensureSchema();
  await pool.query(`DELETE FROM ai_pending_confirmations WHERE expires_at < NOW()`).catch(() => {});

  const { rows } = await pool.query(
    `SELECT * FROM ai_pending_confirmations
     WHERE token = $1 AND owner_key = ANY($2::text[]) AND status = 'pending' AND expires_at > NOW()
     LIMIT 1`,
    [token, ownerKeys]
  );
  const row = rows[0];
  if (!row) {
    return {
      ok: false,
      reply: 'Запит на підтвердження вже виконано, скасовано або його час вийшов (15 хв).',
      actions: [],
      conversationId: null,
      mutated: false,
    };
  }

  const conversationId = row.conversation_id ? Number(row.conversation_id) : null;

  if (decision === 'cancel') {
    await pool.query(`UPDATE ai_pending_confirmations SET status = 'cancelled' WHERE token = $1`, [token]);
    const reply = `Скасовано. Дію не виконано: ${row.summary}`;
    if (conversationId) {
      await pool.query(
        `INSERT INTO ai_messages (conversation_id, role, content) VALUES ($1, 'assistant', $2)`,
        [conversationId, reply]
      );
      await pool.query(`UPDATE ai_conversations SET updated_at = CURRENT_TIMESTAMP WHERE id = $1`, [conversationId]);
    }
    return { ok: true, reply, actions: [], conversationId, mutated: false };
  }

  await assertAiSubscriptionActive();

  // Атомарно забираємо токен, щоб подвійний клік не виконав дію двічі
  const claim = await pool.query(
    `UPDATE ai_pending_confirmations SET status = 'confirmed'
     WHERE token = $1 AND status = 'pending' RETURNING token`,
    [token]
  );
  if (!claim.rowCount) {
    return { ok: false, reply: 'Цю дію вже підтверджено.', actions: [], conversationId, mutated: false };
  }

  const args = safeJsonParse<Record<string, unknown>>(row.args_json, {});
  const execCtx: AiToolExecutionContext = {
    actor,
    conversationId,
    executed: [],
    pendingConfirmations: [],
    bypassConfirmation: true,
  };

  const result = await executeAiTool(String(row.tool_name), args, execCtx);
  const reply = result.ok
    ? `✅ Підтверджено й виконано:\n${execCtx.executed.map((a) => `• ${a.label}`).join('\n') || row.summary}`
    : `⚠️ Не вдалося виконати дію: ${result.error || 'помилка'}`;

  if (conversationId) {
    await pool.query(
      `INSERT INTO ai_messages (conversation_id, role, content, actions_json) VALUES ($1, 'assistant', $2, $3)`,
      [conversationId, reply, JSON.stringify(execCtx.executed)]
    );
    await pool.query(`UPDATE ai_conversations SET updated_at = CURRENT_TIMESTAMP WHERE id = $1`, [conversationId]);
  }

  return {
    ok: Boolean(result.ok),
    reply,
    actions: execCtx.executed,
    conversationId,
    mutated: execCtx.executed.some((a) => a.mutated),
  };
}

/** Основна точка входу: обробляє нове повідомлення від майстра/адміна (з вебу або Telegram). */
export async function runAiTurn(params: {
  actor: AiActorContext;
  message: string;
  conversationId?: number | null;
}): Promise<AiTurnResult> {
  await ensureSchema();
  await assertAiSubscriptionActive();
  const text = String(params.message || '').trim().slice(0, 4000);
  if (!text) throw new Error('Порожнє повідомлення');

  const convId = await getOrCreateConversation(params.actor, params.conversationId);

  // Зберігаємо повідомлення користувача
  const { rows: uRows } = await pool.query(
    `INSERT INTO ai_messages (conversation_id, role, content) VALUES ($1, 'user', $2) RETURNING id`,
    [convId, text]
  );
  const userMessageId = Number(uRows[0].id);

  // Оновлюємо заголовок нового веб-чату за першим запитом
  if (params.actor.channel === 'web') {
    const titlePreview = text.replace(/\s+/g, ' ').slice(0, 56);
    await pool.query(
      `UPDATE ai_conversations
       SET title = CASE WHEN title = 'Новий чат' THEN $1 ELSE title END,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $2`,
      [titlePreview, convId]
    );
  } else {
    await pool.query(`UPDATE ai_conversations SET updated_at = CURRENT_TIMESTAMP WHERE id = $1`, [convId]);
  }

  // Якщо в цьому чаті є активний запит на підтвердження і користувач відповів «да/підтверджую» або «ні/відміна»
  if (CONFIRM_YES_RE.test(text) || CONFIRM_NO_RE.test(text)) {
    const { rows: pending } = await pool.query(
      `SELECT token FROM ai_pending_confirmations
       WHERE conversation_id = $1 AND owner_key = $2 AND status = 'pending' AND expires_at > NOW()
       ORDER BY created_at DESC LIMIT 1`,
      [convId, params.actor.ownerKey]
    );
    if (pending[0]) {
      const decision = CONFIRM_YES_RE.test(text) ? 'confirm' : 'cancel';
      const resolved = await resolvePendingConfirmation(
        String(pending[0].token),
        [params.actor.ownerKey],
        decision,
        params.actor
      );
      const { rows: lastMsg } = await pool.query(
        `SELECT id FROM ai_messages WHERE conversation_id = $1 ORDER BY id DESC LIMIT 1`,
        [convId]
      );
      return {
        conversationId: convId,
        userMessageId,
        assistantMessageId: Number(lastMsg[0]?.id || userMessageId),
        reply: resolved.reply,
        actions: resolved.actions,
        pendingConfirmation: null,
        model: null,
        mutated: resolved.mutated,
      };
    }
  }

  // Завантажуємо останні 8 повідомлень чату для контексту (оптимально для економії токенів)
  const { rows: histRows } = await pool.query(
    `SELECT role, content FROM ai_messages
     WHERE conversation_id = $1
     ORDER BY id DESC LIMIT 8`,
    [convId]
  );
  const history: AiChatMessage[] = histRows
    .reverse()
    .map((r) => ({ role: r.role === 'assistant' ? 'assistant' : 'user', content: String(r.content || '') }));

  const systemPrompt = await buildSystemPrompt(params.actor);
  const tools = getToolDeclarationsForActor(params.actor);
  const execCtx: AiToolExecutionContext = {
    actor: params.actor,
    conversationId: convId,
    executed: [],
    pendingConfirmations: [],
  };

  let resolvedName = params.actor.name;
  let canonicalActorKey = params.actor.barberId
    ? `barber:${params.actor.barberId}`
    : params.actor.email && !params.actor.email.endsWith('@telegram.local')
      ? `email:${params.actor.email.toLowerCase()}`
      : params.actor.ownerKey;

  if (params.actor.barberId) {
    const { rows: bRows } = await pool
      .query<{ name: string }>(`SELECT name FROM barbers WHERE id::text = $1 LIMIT 1`, [params.actor.barberId])
      .catch(() => ({ rows: [] as { name: string }[] }));
    if (bRows[0]?.name) resolvedName = String(bRows[0].name);
  } else if (params.actor.email) {
    // Якщо адмін/власник також є в staff з barber_id — обʼєднуємо веб і Telegram під одне імʼя
    const { rows: stRows } = await pool
      .query<{ name: string | null; barber_id: string | null }>(
        `SELECT name, barber_id FROM staff WHERE lower(email) = lower($1) LIMIT 1`,
        [params.actor.email]
      )
      .catch(() => ({ rows: [] as { name: string | null; barber_id: string | null }[] }));
    if (stRows[0]?.barber_id) {
      canonicalActorKey = `barber:${stRows[0].barber_id}`;
    }
    if (stRows[0]?.name) {
      resolvedName = String(stRows[0].name);
    }
  }

  const isDev =
    Boolean(params.actor.isDev) ||
    (await isDeveloperActor({
      telegramChatId: params.actor.telegramChatId,
      email: params.actor.email,
    }));

  const aiOut = await runAiConversation(
    systemPrompt,
    history,
    tools,
    {
      executeTool: (fnName, fnArgs) => executeAiTool(fnName, fnArgs, execCtx),
    },
    {
      channel: params.actor.channel === 'telegram' ? 'Telegram' : 'Веб-чат',
      actorKey: canonicalActorKey,
      actorName: resolvedName,
      actorRole: roleLabel(params.actor.role),
      userPrompt: text.slice(0, 350),
      isDev,
    }
  );

  const pendingConfirmation = execCtx.pendingConfirmations[execCtx.pendingConfirmations.length - 1] || null;
  const mutated = execCtx.executed.some((a) => a.mutated);

  const { rows: aRows } = await pool.query(
    `INSERT INTO ai_messages (conversation_id, role, content, actions_json, pending_action_json, model)
     VALUES ($1, 'assistant', $2, $3, $4, $5) RETURNING id`,
    [
      convId,
      aiOut.text,
      execCtx.executed.length ? JSON.stringify(execCtx.executed) : null,
      pendingConfirmation ? JSON.stringify(pendingConfirmation) : null,
      aiOut.model,
    ]
  );
  await pool.query(`UPDATE ai_conversations SET updated_at = CURRENT_TIMESTAMP WHERE id = $1`, [convId]);

  return {
    conversationId: convId,
    userMessageId,
    assistantMessageId: Number(aRows[0].id),
    reply: aiOut.text,
    actions: execCtx.executed,
    pendingConfirmation,
    model: aiOut.model,
    mutated,
  };
}

import crypto from 'crypto';
import pool from '@/lib/db';
import { can, type Role } from '@/lib/roles';
import { salonNow } from '@/lib/clock';
import { branchOfBarber } from '@/lib/branches';
import { upsertClient, REVENUE_SQL } from '@/lib/crm';
import { calcPayout, formatUAH, gradeRate, parsePrice, round2, toNumber } from '@/lib/money';
import { computePayroll, monthBounds } from '@/lib/payroll';
import { adjustStock, alertLowStock, lowStockItems, revertWriteOff, writeOffBooking } from '@/lib/inventory';
import { defaultAccountId, recordTransaction, removeBookingIncome } from '@/lib/finance';
import { notifyBookingCancelled, notifyNewBooking } from '@/lib/notifications';
import { escapeHtml, notifyClient } from '@/lib/telegram';
import {
  getBarberDayState,
  getBarberMonthSummary,
  minsToTime,
  normalizePhoneDigits,
  normalizeSlotTime,
  normalizeUsername,
  shiftDateISO,
  timeToMins,
  toggleDateDayOff,
} from '@/lib/slots';
import type { AiToolDeclaration } from './provider';

export interface AiActorContext {
  ownerKey: string;
  email: string;
  name: string;
  role: Role;
  barberId: string | null;
  branchId: number | null;
  channel: 'web' | 'telegram';
  telegramChatId?: string | null;
  isDev?: boolean;
}

export interface AiExecutedAction {
  tool: string;
  label: string;
  ok: boolean;
  mutated?: boolean;
}

export interface AiPendingConfirmation {
  token: string;
  toolName: string;
  summary: string;
  args: Record<string, unknown>;
}

export interface AiToolExecutionContext {
  actor: AiActorContext;
  conversationId: number | null;
  executed: AiExecutedAction[];
  pendingConfirmations: AiPendingConfirmation[];
  bypassConfirmation?: boolean;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^\d{1,2}:\d{2}$/;

const WRITABLE_SETTINGS = new Set([
  'phone',
  'email',
  'address',
  'time_slots',
  'days_off',
  'hero_title',
  'hero_description',
  'map_lat',
  'map_lng',
  'map_url',
  'payroll_reminder_day',
  'festive_theme',
]);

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

/** Розпізнає цільового майстра з урахуванням прав: майстер завжди примусово обмежений своїм barberId. */
async function resolveScopedBarber(
  actor: AiActorContext,
  requested?: unknown
): Promise<{ ok: true; barberId: string; barberName: string } | { ok: false; error: string }> {
  const canAll = can(actor.role, 'bookings.manage') || can(actor.role, 'catalog.manage');

  if (!canAll) {
    if (!actor.barberId) {
      return { ok: false, error: 'Ваш акаунт не привʼязаний до картки майстра.' };
    }
    const { rows } = await pool.query(`SELECT id, name FROM barbers WHERE id::text = $1`, [actor.barberId]);
    return {
      ok: true,
      barberId: actor.barberId,
      barberName: rows[0]?.name || `#${actor.barberId}`,
    };
  }

  const { rows: all } = await pool.query(`SELECT id, name, title, branch_id FROM barbers ORDER BY id ASC`);
  const allowed = actor.branchId
    ? all.filter((b) => !b.branch_id || Number(b.branch_id) === Number(actor.branchId))
    : all;

  if (!allowed.length) return { ok: false, error: 'У салоні ще немає майстрів.' };

  const q = typeof requested === 'string' || typeof requested === 'number' ? String(requested).trim() : '';
  if (!q) {
    if (actor.barberId) {
      const own = allowed.find((b) => String(b.id) === String(actor.barberId));
      if (own) return { ok: true, barberId: String(own.id), barberName: own.name };
    }
    if (allowed.length === 1) {
      return { ok: true, barberId: String(allowed[0].id), barberName: allowed[0].name };
    }
    return {
      ok: false,
      error: `Уточніть, для якого майстра виконати дію: ${allowed.map((b) => `${b.name} (ID ${b.id})`).join(', ')}.`,
    };
  }

  const byId = allowed.find((b) => String(b.id) === q);
  if (byId) return { ok: true, barberId: String(byId.id), barberName: byId.name };

  const low = q.toLowerCase();
  const byName = allowed.find((b) => String(b.name || '').toLowerCase().includes(low));
  if (byName) return { ok: true, barberId: String(byName.id), barberName: byName.name };

  return {
    ok: false,
    error: `Майстра «${q}» не знайдено. Доступні: ${allowed.map((b) => `${b.name} (ID ${b.id})`).join(', ')}.`,
  };
}

/** Створює токен підтвердження небезпечної дії (живе 15 хв). */
async function createPendingConfirmation(
  ctx: AiToolExecutionContext,
  toolName: string,
  args: Record<string, unknown>,
  summary: string
): Promise<Record<string, unknown>> {
  const token = crypto.randomBytes(10).toString('hex');
  await pool.query(`DELETE FROM ai_pending_confirmations WHERE expires_at < NOW()`).catch(() => {});
  await pool.query(
    `INSERT INTO ai_pending_confirmations (token, owner_key, conversation_id, tool_name, args_json, summary, status, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, 'pending', NOW() + INTERVAL '15 minutes')`,
    [token, ctx.actor.ownerKey, ctx.conversationId, toolName, JSON.stringify(args), summary]
  );
  ctx.pendingConfirmations.push({ token, toolName, summary, args });
  return {
    ok: false,
    requires_confirmation: true,
    confirmation_token: token,
    summary,
    instruction:
      'Поясни користувачу, що саме буде змінено/видалено, і попроси підтвердити дію кнопкою «Підтвердити» (або словом «підтверджую»).',
  };
}

/** Повертає список інструментів, дозволених для ролі поточного співробітника. */
export function getToolDeclarationsForActor(actor: AiActorContext): AiToolDeclaration[] {
  const tools: AiToolDeclaration[] = [];

  const isMaster = actor.role === 'master';
  const canBookings = isMaster || can(actor.role, 'bookings.manage') || can(actor.role, 'bookings.view.all');
  const canCatalog = can(actor.role, 'catalog.manage');
  const canClientsView = can(actor.role, 'clients.view');
  const canClientsEdit = can(actor.role, 'clients.edit');
  const canInventoryView = can(actor.role, 'inventory.view');
  const canInventoryManage = can(actor.role, 'inventory.manage');
  const canPayroll = can(actor.role, 'payroll.view.all') || can(actor.role, 'payroll.view.own');
  const canSettings = can(actor.role, 'settings.manage');

  // ─── 1. Графік і календар ───
  if (canBookings) {
    tools.push(
      {
        name: 'get_barber_day',
        description:
          'Отримати повний розклад майстра на конкретну дату: робочий чи вихідний день, усі записи клієнтів, закриті вручну години та вільні слоти.',
        parameters: {
          type: 'object',
          properties: {
            date: { type: 'string', description: 'Дата у форматі YYYY-MM-DD' },
            barber: { type: 'string', description: 'ID або імʼя майстра (для ролі Майстер не обовʼязково — береться свій)' },
          },
          required: ['date'],
        },
      },
      {
        name: 'get_barber_month',
        description: 'Отримати зведення графіка майстра за весь місяць (робочі/вихідні дні, кількість записів і закритих годин).',
        parameters: {
          type: 'object',
          properties: {
            month: { type: 'string', description: 'Місяць у форматі YYYY-MM' },
            barber: { type: 'string', description: 'ID або імʼя майстра' },
          },
          required: ['month'],
        },
      },
      {
        name: 'block_time_slots',
        description:
          'Закрити (заблокувати) одну або кілька годин чи інтервал часу для майстра на конкретну дату. Підтримує будь-який точний час, наприклад 11:45, 13:00, або діапазон fromTime..toTime.',
        parameters: {
          type: 'object',
          properties: {
            date: { type: 'string', description: 'Дата у форматі YYYY-MM-DD' },
            times: {
              type: 'array',
              items: { type: 'string' },
              description: 'Список точних часів у форматі HH:MM (наприклад ["11:45"] або ["12:00", "12:30"])',
            },
            fromTime: { type: 'string', description: 'Початок діапазону HH:MM (якщо потрібно закрити інтервал, напр. з 12:00)' },
            toTime: { type: 'string', description: 'Кінець діапазону HH:MM (не включно, напр. до 15:00)' },
            duration: { type: 'number', description: 'Тривалість блоку в хвилинах для кожного слота (типово 30; напр. 60 для 1 години)' },
            reason: { type: 'string', description: 'Причина закриття (напр. Обід, Особисті справи, Запис по телефону)' },
            barber: { type: 'string', description: 'ID або імʼя майстра' },
          },
          required: ['date'],
        },
      },
      {
        name: 'unblock_time_slots',
        description:
          'Відкрити (розблокувати) раніше закриті години, зняти всі блоки за день (clearAll: true) або відкрити додаткову годину поза шаблоном (openExtra: true).',
        parameters: {
          type: 'object',
          properties: {
            date: { type: 'string', description: 'Дата у форматі YYYY-MM-DD' },
            times: {
              type: 'array',
              items: { type: 'string' },
              description: 'Часи HH:MM для відкриття',
            },
            clearAll: { type: 'boolean', description: 'true — зняти всі ручні блокування на цю дату' },
            openExtra: { type: 'boolean', description: 'true — примусово відкрити вказані години, навіть якщо вони поза тижневим шаблоном' },
            barber: { type: 'string', description: 'ID або імʼя майстра' },
          },
          required: ['date'],
        },
      },
      {
        name: 'set_day_off',
        description:
          'Зробити одну або кілька дат вихідними (working: false) або робочими (working: true) у табелі майстра. Для адмінів можна передати barber: "all", щоб змінити для всіх майстрів.',
        parameters: {
          type: 'object',
          properties: {
            dates: {
              type: 'array',
              items: { type: 'string' },
              description: 'Список дат YYYY-MM-DD (наприклад ["2026-12-30"])',
            },
            working: { type: 'boolean', description: 'false — закрити день (вихідний), true — відкрити день для запису' },
            note: { type: 'string', description: 'Примітка (напр. Вихідний, Відпустка)' },
            barber: { type: 'string', description: 'ID, імʼя майстра або "all" (лише для адмінів)' },
          },
          required: ['dates', 'working'],
        },
      },
      {
        name: 'open_all_days',
        description:
          'Відкрити всі дні на найближчий період (типово 14 днів вперед, або вказаний діапазон fromDate..toDate) для майстра чи всього салону: позначає дні робочими в табелі та за потреби знімає ручні блоки годин і регулярні вихідні.',
        parameters: {
          type: 'object',
          properties: {
            fromDate: { type: 'string', description: 'Початкова дата YYYY-MM-DD (типово сьогодні)' },
            toDate: { type: 'string', description: 'Кінцева дата YYYY-MM-DD (типово +14 днів від сьогодні)' },
            clearBlocks: { type: 'boolean', description: 'true — також зняти всі точкові блокування годин у цьому діапазоні' },
            clearRegularDaysOff: { type: 'boolean', description: 'true — також очистити регулярні вихідні дні тижня у майстра (і глобальні вихідні для barber="all")' },
            barber: { type: 'string', description: 'ID, імʼя майстра або "all" (для адмінів)' },
          },
        },
      },
      {
        name: 'list_bookings',
        description: 'Показати список записів за датою/діапазоном, майстром, статусом або пошуком клієнта.',
        parameters: {
          type: 'object',
          properties: {
            fromDate: { type: 'string', description: 'Дата початку YYYY-MM-DD' },
            toDate: { type: 'string', description: 'Дата кінця YYYY-MM-DD' },
            status: { type: 'string', enum: ['all', 'active', 'completed', 'cancelled', 'no_show'] },
            barber: { type: 'string', description: 'ID або імʼя майстра' },
            search: { type: 'string', description: 'Пошук за імʼям клієнта або телефоном' },
          },
        },
      },
      {
        name: 'create_phone_booking',
        description: 'Створити запис клієнта (по телефону/вручну) у календар майстра з перевіркою вільного часу.',
        parameters: {
          type: 'object',
          properties: {
            date: { type: 'string', description: 'Дата YYYY-MM-DD' },
            timeSlot: { type: 'string', description: 'Час початку HH:MM' },
            customerName: { type: 'string', description: 'Імʼя клієнта' },
            customerPhone: { type: 'string', description: 'Телефон клієнта (необовʼязково)' },
            serviceNameOrId: { type: 'string', description: 'Назва або ID послуги (необовʼязково)' },
            duration: { type: 'number', description: 'Тривалість у хвилинах (якщо послуга не знайдена — типово 60)' },
            note: { type: 'string', description: 'Примітка до запису' },
            barber: { type: 'string', description: 'ID або імʼя майстра' },
          },
          required: ['date', 'timeSlot', 'customerName'],
        },
      },
      {
        name: 'cancel_booking',
        description:
          'Скасувати активний запис за ID, звільнити слот та сповістити клієнта й майстра. Потребує підтвердження користувача.',
        parameters: {
          type: 'object',
          properties: {
            bookingId: { type: 'number', description: 'ID запису (талона)' },
            reason: { type: 'string', description: 'Причина скасування' },
          },
          required: ['bookingId'],
        },
      }
    );
  }

  if (can(actor.role, 'bookings.manage')) {
    tools.push({
      name: 'update_booking_status',
      description:
        'Змінити статус запису на completed (провести візит зі списанням матеріалів, касою та зарплатою) або no_show (клієнт не прийшов).',
      parameters: {
        type: 'object',
        properties: {
          bookingId: { type: 'number', description: 'ID запису' },
          status: { type: 'string', enum: ['completed', 'no_show'] },
          finalPrice: { type: 'number', description: 'Фактична сума чека в грн (для completed; якщо не вказано — береться з прайсу)' },
          note: { type: 'string', description: 'Примітка адміністратора' },
        },
        required: ['bookingId', 'status'],
      },
    });
  }

  // ─── 2. Послуги та прайс ───
  tools.push({
    name: 'list_services',
    description: 'Отримати список послуг прайсу (ID, назва, ціна, тривалість, категорія, опис, привʼязка до майстра).',
    parameters: {
      type: 'object',
      properties: {
        barber: { type: 'string', description: 'Фільтр за ID/імʼям майстра або "all" для всіх послуг' },
      },
    },
  });

  if (canCatalog) {
    tools.push(
      {
        name: 'create_service',
        description: 'Додати нову послугу в прайс салону.',
        parameters: {
          type: 'object',
          properties: {
            name: { type: 'string', description: 'Назва послуги' },
            price: { type: 'string', description: 'Ціна, наприклад "700 грн" або "600-700 ГРН"' },
            duration: { type: 'number', description: 'Тривалість у хвилинах (15..240, типово 60)' },
            category: {
              type: 'string',
              enum: ['haircuts', 'beard', 'premium', 'additional'],
              description: 'Категорія: haircuts (стрижки), beard (борода), premium (преміум/SPA), additional (додатково)',
            },
            description: { type: 'string', description: 'Опис послуги' },
            barber: { type: 'string', description: '"all" (для всіх майстрів) або ID/імʼя конкретного майстра' },
          },
          required: ['name', 'price'],
        },
      },
      {
        name: 'update_service',
        description:
          'Змінити існуючу послугу (назву, ціну, опис, тривалість, категорію або привʼязку до майстра). Перед зміною краще знайти точний serviceId через list_services.',
        parameters: {
          type: 'object',
          properties: {
            serviceId: { type: 'number', description: 'ID послуги з таблиці services' },
            name: { type: 'string', description: 'Нова назва послуги' },
            price: { type: 'string', description: 'Нова ціна (напр. "750 грн")' },
            duration: { type: 'number', description: 'Нова тривалість у хвилинах' },
            category: { type: 'string', enum: ['haircuts', 'beard', 'premium', 'additional'] },
            description: { type: 'string', description: 'Новий опис послуги' },
            barber: { type: 'string', description: '"all" або ID/імʼя майстра' },
          },
          required: ['serviceId'],
        },
      },
      {
        name: 'delete_service',
        description: 'Видалити послугу з прайсу за ID. Потребує підтвердження користувача.',
        parameters: {
          type: 'object',
          properties: {
            serviceId: { type: 'number', description: 'ID послуги' },
          },
          required: ['serviceId'],
        },
      },
      {
        name: 'copy_barber_services',
        description:
          'Скопіювати персональні послуги (прайс) одного майстра іншому майстру (наприклад, скопіювати прайс Вікторії Катерині).',
        parameters: {
          type: 'object',
          properties: {
            sourceBarber: { type: 'string', description: 'ID або імʼя майстра-джерела' },
            targetBarber: { type: 'string', description: 'ID або імʼя майстра-отримувача' },
            replaceExisting: { type: 'boolean', description: 'true — замінити старі персональні послуги отримувача (потребує підтвердження), false — лише додати відсутні' },
          },
          required: ['sourceBarber', 'targetBarber'],
        },
      },
      {
        name: 'list_barbers',
        description: 'Показати всіх майстрів, їхні посади, грейди, ставки, регулярні вихідні та статус Telegram.',
        parameters: { type: 'object', properties: {} },
      },
      {
        name: 'update_barber',
        description:
          'Оновити дані майстра: імʼя, посаду, регулярні вихідні (days_off), грейд, ставку %, оклад, номер телефону або @username у Telegram.',
        parameters: {
          type: 'object',
          properties: {
            barber: { type: 'string', description: 'ID або поточне імʼя майстра' },
            name: { type: 'string' },
            title: { type: 'string' },
            days_off: { type: 'string', description: 'Регулярні вихідні через кому (напр. "Неділя, Понеділок") або "" щоб очистити' },
            grade: { type: 'string', enum: ['junior', 'barber', 'top', 'ambassador'] },
            commission_rate: { type: 'number' },
            fixed_salary: { type: 'number' },
            telegram_phone: { type: 'string' },
            telegram_username: { type: 'string' },
          },
          required: ['barber'],
        },
      }
    );
  }

  // ─── 3. Клієнти CRM ───
  if (canClientsView) {
    tools.push({
      name: 'search_clients',
      description: 'Знайти клієнтів у CRM за імʼям, телефоном чи email (повертає візити, суму витрат, мітки, нотатки, баланс, чорний список).',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Імʼя, телефон або email клієнта' },
        },
        required: ['query'],
      },
    });
  }

  if (canClientsEdit) {
    tools.push({
      name: 'update_client',
      description: 'Оновити картку клієнта: імʼя, телефон, мітки (tags), нотатки (notes), день народження або стоп-лист (blacklisted).',
      parameters: {
        type: 'object',
        properties: {
          email: { type: 'string', description: 'Email-ключ клієнта (з search_clients)' },
          name: { type: 'string' },
          phone: { type: 'string' },
          tags: { type: 'string', description: 'Мітки через кому' },
          notes: { type: 'string' },
          birthday: { type: 'string', description: 'YYYY-MM-DD' },
          blacklisted: { type: 'boolean', description: 'Додавання в чорний список потребує підтвердження' },
        },
        required: ['email'],
      },
    });
  }

  // ─── 4. Зведення, зарплата, склад ───
  tools.push({
    name: 'get_salon_summary',
    description: 'Отримати оперативне зведення: записи на сьогодні, виручку (якщо є доступ), каси, залишки складу, рейтинг.',
    parameters: { type: 'object', properties: {} },
  });

  if (canPayroll) {
    tools.push({
      name: 'get_payroll_summary',
      description: 'Отримати розрахунок зарплати за період (майстер бачить тільки свою, адмін/власник — усіх або обраного майстра).',
      parameters: {
        type: 'object',
        properties: {
          fromDate: { type: 'string', description: 'Дата початку YYYY-MM-DD (типово 1 число місяця)' },
          toDate: { type: 'string', description: 'Дата кінця YYYY-MM-DD (типово кінець місяця)' },
          barber: { type: 'string', description: 'ID або імʼя майстра (ігнорується для ролі Майстер)' },
        },
      },
    });
  }

  if (canInventoryView) {
    tools.push({
      name: 'get_inventory_status',
      description: 'Показати залишки на складі та позиції, які закінчуються (нижче критичного мінімуму).',
      parameters: {
        type: 'object',
        properties: {
          onlyLow: { type: 'boolean', description: 'true — показати тільки позиції, які пора замовляти' },
        },
      },
    });
  }

  if (canInventoryManage) {
    tools.push({
      name: 'adjust_inventory_stock',
      description: 'Оприбуткувати (+delta) або списати (-delta) товар на складі за ID чи назвою позиції.',
      parameters: {
        type: 'object',
        properties: {
          itemNameOrId: { type: 'string', description: 'ID або назва товару на складі' },
          delta: { type: 'number', description: 'Зміна кількості (позитивна — прихід, відʼємна — списання)' },
          reason: { type: 'string', description: 'Причина руху (напр. Закупівля, Інвентаризація)' },
        },
        required: ['itemNameOrId', 'delta'],
      },
    });
  }

  // ─── 5. Налаштування сайту ───
  if (canSettings) {
    tools.push(
      {
        name: 'get_site_settings',
        description: 'Переглянути поточні налаштування сайту (телефон, адреса, заголовок, опис, глобальні вихідні, святкова тема, години).',
        parameters: { type: 'object', properties: {} },
      },
      {
        name: 'update_site_settings',
        description:
          'Оновити налаштування сайту: phone, email, address, hero_title, hero_description, days_off (глобальні вихідні YYYY-MM-DD через кому), time_slots, festive_theme ("new_year" або "none"), map_lat, map_lng, map_url, payroll_reminder_day.',
        parameters: {
          type: 'object',
          properties: {
            phone: { type: 'string' },
            email: { type: 'string' },
            address: { type: 'string' },
            hero_title: { type: 'string' },
            hero_description: { type: 'string' },
            days_off: { type: 'string' },
            time_slots: { type: 'string' },
            festive_theme: { type: 'string', enum: ['new_year', 'none'] },
            map_lat: { type: 'string' },
            map_lng: { type: 'string' },
            map_url: { type: 'string' },
            payroll_reminder_day: { type: 'string' },
          },
        },
      }
    );
  }

  return tools;
}

/** Виконує конкретний інструмент із жорсткою перевіркою прав доступу. */
export async function executeAiTool(
  name: string,
  args: Record<string, unknown>,
  ctx: AiToolExecutionContext
): Promise<Record<string, unknown>> {
  const { actor } = ctx;
  const isMaster = actor.role === 'master';
  const canBookings = isMaster || can(actor.role, 'bookings.manage') || can(actor.role, 'bookings.view.all');
  const canBookingsManage = isMaster || can(actor.role, 'bookings.manage');
  const canCatalog = can(actor.role, 'catalog.manage');
  const canSettings = can(actor.role, 'settings.manage');

  const record = (label: string, ok = true, mutated = false) => {
    ctx.executed.push({ tool: name, label, ok, mutated });
  };

  // ─── get_barber_day ───
  if (name === 'get_barber_day') {
    if (!canBookings) return { ok: false, error: 'Немає прав на перегляд розкладу.' };
    const date = String(args.date || salonNow().date).trim();
    if (!ISO_DATE_RE.test(date)) return { ok: false, error: 'Невірний формат дати, очікується YYYY-MM-DD.' };
    const target = await resolveScopedBarber(actor, args.barber);
    if (!target.ok) return { ok: false, error: target.error };

    const day = await getBarberDayState(target.barberId, date, 30);
    record(`Переглянуто розклад ${target.barberName} на ${date}`, true, false);
    return {
      ok: true,
      barberId: day.barberId,
      barberName: day.barberName,
      date: day.date,
      weekday: day.weekday,
      working: day.working,
      dayOffReason: day.dayOffReason,
      bookings: day.bookings.map((b) => ({
        id: b.id,
        time: `${b.timeSlot}-${b.endTime}`,
        status: b.status,
        customerName: b.customerName,
        customerPhone: b.customerPhone,
        serviceName: b.serviceName,
        servicePrice: b.servicePrice,
        source: b.source,
      })),
      blockedSlots: day.blockedSlots.map((b) => ({
        time: b.timeSlot,
        duration: b.duration,
        kind: b.kind,
        reason: b.reason,
      })),
      freeSlots: day.availableSlots.filter((s) => s.available).map((s) => s.time),
    };
  }

  // ─── get_barber_month ───
  if (name === 'get_barber_month') {
    if (!canBookings) return { ok: false, error: 'Немає прав на перегляд календаря.' };
    const month = String(args.month || salonNow().date.slice(0, 7)).trim();
    if (!/^\d{4}-\d{2}$/.test(month)) return { ok: false, error: 'Формат місяця: YYYY-MM' };
    const target = await resolveScopedBarber(actor, args.barber);
    if (!target.ok) return { ok: false, error: target.error };

    const days = await getBarberMonthSummary(target.barberId, month);
    record(`Переглянуто місяць ${month} (${target.barberName})`, true, false);
    return {
      ok: true,
      barberName: target.barberName,
      month,
      workingDays: days.filter((d) => d.working).length,
      daysOff: days.filter((d) => !d.working).map((d) => d.date),
      daysWithBookings: days.filter((d) => d.bookingsCount > 0).map((d) => ({
        date: d.date,
        bookings: d.bookingsCount,
        blocked: d.blockedCount,
      })),
    };
  }

  // ─── block_time_slots ───
  if (name === 'block_time_slots') {
    if (!canBookingsManage) return { ok: false, error: 'Немає прав на зміну годин у графіку.' };
    const date = String(args.date || '').trim();
    if (!ISO_DATE_RE.test(date)) return { ok: false, error: 'Вкажіть коректну дату YYYY-MM-DD.' };

    const target = await resolveScopedBarber(actor, args.barber);
    if (!target.ok) return { ok: false, error: target.error };

    const duration = Math.max(15, Math.min(480, Number(args.duration) || 30));
    const reason = String(args.reason || 'Закрито через ШІ').trim().slice(0, 120);
    const slotsToBlock: string[] = [];

    if (Array.isArray(args.times)) {
      for (const raw of args.times) {
        const s = String(raw || '').trim();
        if (TIME_RE.test(s)) slotsToBlock.push(normalizeSlotTime(s));
      }
    }

    if (args.fromTime && args.toTime && TIME_RE.test(String(args.fromTime)) && TIME_RE.test(String(args.toTime))) {
      const start = timeToMins(normalizeSlotTime(String(args.fromTime)));
      const end = timeToMins(normalizeSlotTime(String(args.toTime)));
      if (end > start) {
        for (let t = start; t < end; t += 30) {
          slotsToBlock.push(minsToTime(t));
        }
      }
    }

    const uniqueSlots = [...new Set(slotsToBlock)];
    if (!uniqueSlots.length) {
      return { ok: false, error: 'Вкажіть час (наприклад times: ["11:45"]) або діапазон fromTime..toTime.' };
    }

    for (const ts of uniqueSlots) {
      await pool.query(
        `INSERT INTO blocked_slots (barber_id, date, time_slot, duration, kind, reason, author)
         VALUES ($1, $2, $3, $4, 'block', $5, $6)
         ON CONFLICT (barber_id, date, time_slot) DO UPDATE
           SET kind = 'block', duration = EXCLUDED.duration, reason = EXCLUDED.reason, author = EXCLUDED.author`,
        [target.barberId, date, ts, duration, reason, `ai:${actor.email}`]
      );
    }

    const label = `Закрито ${uniqueSlots.join(', ')} (${duration} хв) на ${date} · ${target.barberName}`;
    record(label, true, true);
    return {
      ok: true,
      barberName: target.barberName,
      date,
      blockedTimes: uniqueSlots,
      duration,
      reason,
    };
  }

  // ─── unblock_time_slots ───
  if (name === 'unblock_time_slots') {
    if (!canBookingsManage) return { ok: false, error: 'Немає прав на зміну годин у графіку.' };
    const date = String(args.date || '').trim();
    if (!ISO_DATE_RE.test(date)) return { ok: false, error: 'Вкажіть коректну дату YYYY-MM-DD.' };

    const target = await resolveScopedBarber(actor, args.barber);
    if (!target.ok) return { ok: false, error: target.error };

    if (args.clearAll) {
      const res = await pool.query(
        `DELETE FROM blocked_slots WHERE barber_id = $1 AND date = $2 AND kind = 'block'`,
        [target.barberId, date]
      );
      record(`Знято всі блоки (${res.rowCount || 0}) на ${date} · ${target.barberName}`, true, true);
      return { ok: true, barberName: target.barberName, date, removedBlocks: res.rowCount || 0 };
    }

    const times = Array.isArray(args.times)
      ? [...new Set(args.times.map((t: unknown) => normalizeSlotTime(String(t || ''))).filter((t: string) => TIME_RE.test(t)))]
      : [];
    if (!times.length) return { ok: false, error: 'Вкажіть times або clearAll: true.' };

    for (const ts of times) {
      if (args.openExtra) {
        await pool.query(
          `INSERT INTO blocked_slots (barber_id, date, time_slot, duration, kind, reason, author)
           VALUES ($1, $2, $3, 30, 'open', 'Відкрито через ШІ', $4)
           ON CONFLICT (barber_id, date, time_slot) DO UPDATE SET kind = 'open', reason = EXCLUDED.reason, author = EXCLUDED.author`,
          [target.barberId, date, ts, `ai:${actor.email}`]
        );
      } else {
        await pool.query(`DELETE FROM blocked_slots WHERE barber_id = $1 AND date = $2 AND time_slot = $3`, [
          target.barberId,
          date,
          ts,
        ]);
      }
    }

    record(`Відкрито ${times.join(', ')} на ${date} · ${target.barberName}`, true, true);
    return { ok: true, barberName: target.barberName, date, openedTimes: times };
  }

  // ─── set_day_off ───
  if (name === 'set_day_off') {
    if (!canBookingsManage) return { ok: false, error: 'Немає прав на зміну графіка.' };
    const rawDates = Array.isArray(args.dates) ? args.dates : [];
    const dates = [...new Set(rawDates.map((d: unknown) => String(d || '').trim()).filter((d: string) => ISO_DATE_RE.test(d)))];
    if (!dates.length) return { ok: false, error: 'Передайте щонайменше одну дату у форматі YYYY-MM-DD.' };

    const working = Boolean(args.working);
    const note = args.note ? String(args.note).trim() : working ? 'Відкрито через ШІ' : 'Вихідний';
    const wantAll = String(args.barber || '').trim().toLowerCase() === 'all';

    let targets: { barberId: string; barberName: string }[] = [];
    if (wantAll) {
      if (!can(actor.role, 'bookings.manage')) {
        return { ok: false, error: 'Закривати або відкривати дні для всіх майстрів може лише адміністратор.' };
      }
      const { rows } = await pool.query(`SELECT id, name, branch_id FROM barbers ORDER BY id ASC`);
      targets = rows
        .filter((b) => !actor.branchId || !b.branch_id || Number(b.branch_id) === Number(actor.branchId))
        .map((b) => ({ barberId: String(b.id), barberName: b.name }));
    } else {
      const target = await resolveScopedBarber(actor, args.barber);
      if (!target.ok) return { ok: false, error: target.error };
      targets = [{ barberId: target.barberId, barberName: target.barberName }];
    }

    // Якщо закриваємо день (working=false) — перевіряємо, чи є вже активні записи клієнтів, або чи це масово для всіх
    if (!working && !ctx.bypassConfirmation) {
      const barberIds = targets.map((t) => t.barberId);
      const { rows: existingBookings } = await pool.query(
        `SELECT id, date, timeSlot, customerName, barberId FROM bookings
         WHERE barberId = ANY($1::text[]) AND date = ANY($2::text[]) AND status = 'active'
         ORDER BY date ASC, timeSlot ASC`,
        [barberIds, dates]
      );
      if (existingBookings.length > 0 || (wantAll && targets.length > 1)) {
        const bookingInfo =
          existingBookings.length > 0
            ? ` Увага: на ці дати вже є активні записи (${existingBookings.length} шт.: ${existingBookings
                .slice(0, 4)
                .map((b) => `${b.date} о ${b.timeslot} — ${b.customername}`)
                .join('; ')}).`
            : '';
        return createPendingConfirmation(
          ctx,
          'set_day_off',
          { dates, working, note, barber: args.barber || targets[0]?.barberId },
          `Позначити вихідними дати ${dates.join(', ')} для ${
            wantAll ? 'усіх майстрів' : targets[0]?.barberName
          }.${bookingInfo}`
        );
      }
    }

    for (const t of targets) {
      for (const date of dates) {
        await toggleDateDayOff({
          barberId: t.barberId,
          date,
          working,
          note,
          author: `ai:${actor.email}`,
        });
      }
    }

    const who = wantAll ? 'усіх майстрів' : targets[0].barberName;
    const actionTxt = working ? 'Відкрито робочі дні' : 'Закрито як вихідні';
    record(`${actionTxt}: ${dates.join(', ')} (${who})`, true, true);
    return { ok: true, working, dates, targets: targets.map((t) => t.barberName) };
  }

  // ─── open_all_days ───
  if (name === 'open_all_days') {
    if (!canBookingsManage) return { ok: false, error: 'Немає прав на зміну графіка.' };
    const today = salonNow().date;
    const fromDate = args.fromDate && ISO_DATE_RE.test(String(args.fromDate)) ? String(args.fromDate) : today;
    const toDate =
      args.toDate && ISO_DATE_RE.test(String(args.toDate)) ? String(args.toDate) : shiftDateISO(fromDate, 14);
    const clearBlocks = args.clearBlocks !== false;
    const clearRegular = Boolean(args.clearRegularDaysOff);
    const wantAll =
      String(args.barber || '').trim().toLowerCase() === 'all' ||
      (!args.barber && can(actor.role, 'bookings.manage') && !actor.barberId);

    // Будуємо список дат (максимум 45 днів за один виклик)
    const dates: string[] = [];
    let cur = fromDate;
    for (let i = 0; i < 45 && cur <= toDate; i++) {
      dates.push(cur);
      cur = shiftDateISO(cur, 1);
    }

    let targets: { barberId: string; barberName: string }[] = [];
    if (wantAll) {
      if (!can(actor.role, 'bookings.manage')) {
        return { ok: false, error: 'Відкривати дні для всіх майстрів може лише адміністратор.' };
      }
      const { rows } = await pool.query(`SELECT id, name, branch_id FROM barbers ORDER BY id ASC`);
      targets = rows
        .filter((b) => !actor.branchId || !b.branch_id || Number(b.branch_id) === Number(actor.branchId))
        .map((b) => ({ barberId: String(b.id), barberName: b.name }));
    } else {
      const target = await resolveScopedBarber(actor, args.barber);
      if (!target.ok) return { ok: false, error: target.error };
      targets = [{ barberId: target.barberId, barberName: target.barberName }];
    }

    if (clearRegular && !ctx.bypassConfirmation) {
      return createPendingConfirmation(
        ctx,
        'open_all_days',
        { fromDate, toDate, clearBlocks, clearRegularDaysOff: true, barber: wantAll ? 'all' : targets[0].barberId },
        `Відкрити всі дні з ${fromDate} по ${toDate} для ${
          wantAll ? 'усіх майстрів' : targets[0].barberName
        } та очистити регулярні вихідні дні тижня.`
      );
    }

    for (const t of targets) {
      for (const date of dates) {
        await toggleDateDayOff({
          barberId: t.barberId,
          date,
          working: true,
          note: 'Відкрито через ШІ',
          author: `ai:${actor.email}`,
        });
      }
      if (clearBlocks) {
        await pool.query(
          `DELETE FROM blocked_slots WHERE barber_id = $1 AND date >= $2 AND date <= $3 AND kind = 'block'`,
          [t.barberId, fromDate, toDate]
        );
      }
      if (clearRegular && canCatalog) {
        await pool.query(`UPDATE barbers SET days_off = '' WHERE id::text = $1`, [t.barberId]);
      }
    }

    if (wantAll && clearRegular && canSettings) {
      await pool.query(
        `INSERT INTO site_settings (key, value) VALUES ('days_off', '')
         ON CONFLICT (key) DO UPDATE SET value = ''`
      );
    }

    const who = wantAll ? 'усіх майстрів' : targets[0].barberName;
    record(`Відкрито всі дні (${fromDate} — ${toDate}) для ${who}`, true, true);
    return {
      ok: true,
      fromDate,
      toDate,
      daysOpened: dates.length,
      clearedBlocks: clearBlocks,
      clearedRegularDaysOff: clearRegular && canCatalog,
      targets: targets.map((t) => t.barberName),
    };
  }

  // ─── list_bookings ───
  if (name === 'list_bookings') {
    if (!canBookings) return { ok: false, error: 'Немає прав на перегляд записів.' };
    const today = salonNow().date;
    const fromDate = args.fromDate && ISO_DATE_RE.test(String(args.fromDate)) ? String(args.fromDate) : today;
    const toDate = args.toDate && ISO_DATE_RE.test(String(args.toDate)) ? String(args.toDate) : shiftDateISO(fromDate, 7);
    const status = String(args.status || 'active');

    const conds: string[] = ['b.date >= $1', 'b.date <= $2'];
    const params: unknown[] = [fromDate, toDate];

    if (status && status !== 'all') {
      params.push(status);
      conds.push(`b.status = $${params.length}`);
    }

    if (isMaster) {
      if (!actor.barberId) return { ok: false, error: 'Не привʼязано картку майстра.' };
      params.push(actor.barberId);
      conds.push(`b.barberId = $${params.length}`);
    } else if (args.barber && String(args.barber).toLowerCase() !== 'all') {
      const target = await resolveScopedBarber(actor, args.barber);
      if (!target.ok) return { ok: false, error: target.error };
      params.push(target.barberId);
      conds.push(`b.barberId = $${params.length}`);
    }

    if (actor.branchId) {
      params.push(actor.branchId);
      conds.push(`b.branch_id = $${params.length}`);
    }

    if (args.search) {
      params.push(`%${String(args.search).trim()}%`);
      conds.push(
        `(b.customerName ILIKE $${params.length} OR COALESCE(b.guest_phone, '') ILIKE $${params.length} OR COALESCE(t.phone, '') ILIKE $${params.length})`
      );
    }

    const { rows } = await pool.query(
      `SELECT b.id, b.date, b.timeSlot, b.endTime, b.duration, b.status,
              b.customerName, COALESCE(t.phone, b.guest_phone) AS phone,
              b.serviceName, b.servicePrice, br.name AS barber_name, b.source
       FROM bookings b
       LEFT JOIN barbers br ON br.id::text = b.barberId
       LEFT JOIN telegram_links t ON lower(t.email) = lower(b.customerEmail)
       WHERE ${conds.join(' AND ')}
       ORDER BY b.date ASC, b.timeSlot ASC
       LIMIT 40`,
      params
    );

    record(`Отримано список записів (${rows.length}) за ${fromDate}..${toDate}`, true, false);
    return {
      ok: true,
      count: rows.length,
      bookings: rows.map((r) => ({
        id: Number(r.id),
        date: r.date,
        time: `${r.timeslot}${r.endtime ? `-${r.endtime}` : ''}`,
        status: r.status,
        barberName: r.barber_name,
        customerName: r.customername,
        phone: r.phone || null,
        serviceName: r.servicename || 'Стрижка',
        servicePrice: r.serviceprice || '',
      })),
    };
  }

  // ─── create_phone_booking ───
  if (name === 'create_phone_booking') {
    if (!canBookingsManage) return { ok: false, error: 'Немає прав на створення запису.' };
    const date = String(args.date || '').trim();
    const timeSlot = normalizeSlotTime(String(args.timeSlot || ''));
    const customerName = String(args.customerName || '').trim().slice(0, 100);
    if (!ISO_DATE_RE.test(date) || !TIME_RE.test(timeSlot) || !customerName) {
      return { ok: false, error: 'Вкажіть дату YYYY-MM-DD, час HH:MM та імʼя клієнта.' };
    }

    const target = await resolveScopedBarber(actor, args.barber);
    if (!target.ok) return { ok: false, error: target.error };

    let serviceId: number | null = null;
    let serviceName = 'Запис по телефону';
    let servicePrice = '';
    let duration = Math.max(15, Math.min(240, Number(args.duration) || 60));

    if (args.serviceNameOrId) {
      const q = String(args.serviceNameOrId).trim();
      const { rows: svcRows } = await pool.query(
        `SELECT id, name, price, duration FROM services
         WHERE (barber_id = 'all' OR barber_id = $1)
           AND (id::text = $2 OR name ILIKE $3)
         ORDER BY CASE WHEN barber_id = $1 THEN 0 ELSE 1 END, id ASC
         LIMIT 1`,
        [target.barberId, q, `%${q}%`]
      );
      if (svcRows[0]) {
        serviceId = Number(svcRows[0].id);
        serviceName = String(svcRows[0].name);
        servicePrice = String(svcRows[0].price || '');
        duration = Number(args.duration) || Number(svcRows[0].duration) || 60;
      } else {
        serviceName = q;
      }
    }

    const startMins = timeToMins(timeSlot);
    const endMins = startMins + duration;
    const endTime = minsToTime(endMins);

    const { rows: existing } = await pool.query(
      `SELECT id, timeSlot, duration FROM bookings
       WHERE barberId = $1 AND date = $2 AND status IN ('active', 'completed')`,
      [target.barberId, date]
    );
    const conflict = existing.find((b) => {
      const bStart = timeToMins(b.timeslot);
      const bEnd = bStart + (Number(b.duration) || 60);
      return startMins < bEnd && endMins > bStart;
    });
    if (conflict) {
      return {
        ok: false,
        error: `Час ${timeSlot}–${endTime} перетинається із записом #${conflict.id} о ${conflict.timeslot}.`,
      };
    }

    const rawPhone = String(args.customerPhone || '').trim();
    const digits = normalizePhoneDigits(rawPhone);
    const formattedPhone = digits.length >= 9 ? `+${digits}` : rawPhone || null;
    const customerEmail = digits.length >= 9 ? `${digits}@phone.local` : `phone-${Date.now()}@phone.local`;
    const note = args.note ? String(args.note).trim() : null;

    await pool.query(`DELETE FROM blocked_slots WHERE barber_id = $1 AND date = $2 AND time_slot = $3`, [
      target.barberId,
      date,
      timeSlot,
    ]);

    const { rows: inserted } = await pool.query(
      `INSERT INTO bookings
         (barberId, date, timeSlot, customerName, customerEmail, ipAddress, status,
          serviceId, serviceName, servicePrice, duration, endTime, source, guest_phone, admin_note, branch_id)
       VALUES ($1, $2, $3, $4, $5, 'ai', 'active', $6, $7, $8, $9, $10, 'phone', $11, $12, $13)
       RETURNING id`,
      [
        target.barberId,
        date,
        timeSlot,
        customerName,
        customerEmail,
        serviceId,
        serviceName,
        servicePrice,
        duration,
        endTime,
        formattedPhone,
        note,
        await branchOfBarber(target.barberId),
      ]
    );

    const bookingId = Number(inserted[0].id);
    if (digits.length >= 9) {
      await upsertClient(customerEmail, customerName, `+${digits}`).catch(() => {});
    }
    await notifyNewBooking(bookingId, { excludeChatId: actor.telegramChatId || null }).catch(() => {});

    record(`Створено запис #${bookingId}: ${customerName} · ${date} о ${timeSlot} (${target.barberName})`, true, true);
    return { ok: true, bookingId, date, timeSlot, endTime, barberName: target.barberName, customerName, serviceName };
  }

  // ─── cancel_booking (DESTRUCTIVE -> CONFIRMATION) ───
  if (name === 'cancel_booking') {
    if (!canBookingsManage) return { ok: false, error: 'Немає прав на скасування записів.' };
    const bookingId = Number(args.bookingId);
    if (!Number.isInteger(bookingId) || bookingId <= 0) return { ok: false, error: 'Вкажіть коректний bookingId.' };

    const { rows } = await pool.query(
      `SELECT b.*, br.name AS barber_name FROM bookings b
       LEFT JOIN barbers br ON br.id::text = b.barberId
       WHERE b.id = $1`,
      [bookingId]
    );
    const bk = rows[0];
    if (!bk) return { ok: false, error: `Запис #${bookingId} не знайдено.` };
    if (isMaster && String(bk.barberid) !== String(actor.barberId)) {
      return { ok: false, error: 'Майстер може скасовувати лише власні записи.' };
    }
    if (actor.branchId && bk.branch_id && Number(bk.branch_id) !== Number(actor.branchId)) {
      return { ok: false, error: 'Немає доступу до запису іншої філії.' };
    }
    if (bk.status !== 'active') {
      return { ok: false, error: `Запис #${bookingId} уже має статус «${bk.status}».` };
    }

    if (!ctx.bypassConfirmation) {
      return createPendingConfirmation(
        ctx,
        'cancel_booking',
        { bookingId, reason: args.reason || '' },
        `Скасувати запис #${bookingId}: ${bk.customername} на ${bk.date} о ${bk.timeslot} (${bk.barber_name || bk.barberid}, ${bk.servicename || 'Візит'}). Клієнт отримає сповіщення в Telegram.`
      );
    }

    await pool.query(`UPDATE bookings SET status = 'cancelled', admin_note = COALESCE($2, admin_note) WHERE id = $1`, [
      bookingId,
      args.reason ? String(args.reason).trim() : null,
    ]);
    await Promise.all([
      notifyClient(
        bk.customeremail,
        `<b>Ваш візит скасовано</b>\n\n${escapeHtml(bk.date)} о ${escapeHtml(bk.timeslot)}\n` +
          `${escapeHtml(bk.servicename || 'Послуга')}\n\nЯкщо це помилка — зателефонуйте нам або запишіться знову на сайті.`
      ).catch(() => {}),
      notifyBookingCancelled(bookingId, {
        excludeChatId: actor.telegramChatId || null,
        cancelledBy: `${actor.name} (ШІ-асистент)`,
      }).catch(() => {}),
    ]);

    record(`Скасовано запис #${bookingId} (${bk.customername}, ${bk.date} ${bk.timeslot})`, true, true);
    return { ok: true, bookingId, status: 'cancelled' };
  }

  // ─── update_booking_status ───
  if (name === 'update_booking_status') {
    if (!can(actor.role, 'bookings.manage')) {
      return { ok: false, error: 'Проводити візити може лише адміністратор.' };
    }
    const bookingId = Number(args.bookingId);
    const status = String(args.status || '');
    if (!bookingId || !['completed', 'no_show'].includes(status)) {
      return { ok: false, error: 'Вкажіть bookingId та статус completed або no_show.' };
    }

    const { rows } = await pool.query(
      `SELECT b.*, br.commission_rate, br.deduct_materials, br.name AS barber_name
       FROM bookings b LEFT JOIN barbers br ON br.id::text = b.barberId
       WHERE b.id = $1`,
      [bookingId]
    );
    const bk = rows[0];
    if (!bk) return { ok: false, error: `Запис #${bookingId} не знайдено.` };
    if (actor.branchId && bk.branch_id && Number(bk.branch_id) !== Number(actor.branchId)) {
      return { ok: false, error: 'Немає доступу до запису іншої філії.' };
    }

    if (status === 'no_show') {
      if (bk.status === 'completed') {
        await revertWriteOff(bookingId, `ai:${actor.email}`).catch(() => {});
        await removeBookingIncome(bookingId).catch(() => {});
      }
      await pool.query(`UPDATE bookings SET status = 'no_show', admin_note = COALESCE($2, admin_note) WHERE id = $1`, [
        bookingId,
        args.note ?? null,
      ]);
      record(`Запис #${bookingId} позначено як неявку`, true, true);
      return { ok: true, bookingId, status: 'no_show' };
    }

    const revenue =
      args.finalPrice !== undefined && args.finalPrice !== null && args.finalPrice !== ''
        ? toNumber(args.finalPrice)
        : parsePrice(bk.serviceprice);
    const writeOff = await writeOffBooking(bookingId, undefined, `ai:${actor.email}`);
    const materialCost = writeOff.skipped ? toNumber(bk.material_cost) : writeOff.materialCost;
    const rate = toNumber(bk.commission_rate, 35);
    const payout = calcPayout({
      revenue,
      materialCost,
      rate,
      deductMaterials: bk.deduct_materials !== false,
    });
    const accountId = await defaultAccountId();
    const discount = Math.max(0, round2(parsePrice(bk.serviceprice) - revenue));

    await pool.query(
      `UPDATE bookings
       SET status = 'completed', final_price = $1, material_cost = $2,
           payout_amount = $3, payout_rate = $4, completed_at = CURRENT_TIMESTAMP,
           admin_note = COALESCE($5, admin_note), payment_account_id = $6,
           payment_method = 'cash', discount = $7
       WHERE id = $8`,
      [payout.revenue, materialCost, payout.payout, rate, args.note ?? null, accountId, discount, bookingId]
    );

    if (accountId && revenue > 0) {
      await recordTransaction({
        accountId,
        direction: 'income',
        amount: revenue,
        categoryKey: 'service',
        bookingId,
        barberId: bk.barberid,
        note: `${bk.servicename || 'Послуга'} — ${bk.customername}`,
        author: `ai:${actor.email}`,
      }).catch(() => {});
    }
    await alertLowStock().catch(() => {});

    record(`Проведено візит #${bookingId} (${formatUAH(revenue)}, виплата ${formatUAH(payout.payout)})`, true, true);
    return { ok: true, bookingId, status: 'completed', revenue, materialCost, payout: payout.payout };
  }

  // ─── list_services ───
  if (name === 'list_services') {
    let barberFilter = String(args.barber || '').trim();
    if (barberFilter && barberFilter.toLowerCase() !== 'all') {
      const { rows: barbers } = await pool.query(`SELECT id, name FROM barbers`);
      const found = barbers.find(
        (b) => String(b.id) === barberFilter || String(b.name || '').toLowerCase().includes(barberFilter.toLowerCase())
      );
      if (found) barberFilter = String(found.id);
    }

    const { rows } =
      barberFilter && barberFilter.toLowerCase() !== 'all'
        ? await pool.query(
            `SELECT id, name, price, duration, category, description, barber_id FROM services
             WHERE barber_id = 'all' OR barber_id = $1 ORDER BY id ASC`,
            [barberFilter]
          )
        : await pool.query(`SELECT id, name, price, duration, category, description, barber_id FROM services ORDER BY id ASC`);

    record(`Переглянуто прайс (${rows.length} послуг)`, true, false);
    return { ok: true, count: rows.length, services: rows };
  }

  // ─── create_service ───
  if (name === 'create_service') {
    if (!canCatalog) return { ok: false, error: 'Додавати послуги може лише адміністратор або власник.' };
    const svcName = String(args.name || '').trim();
    const price = String(args.price || '').trim();
    if (!svcName || !price) return { ok: false, error: 'Вкажіть назву та ціну послуги.' };

    const duration = Math.max(10, Math.min(360, Number(args.duration) || 60));
    const category = ['haircuts', 'beard', 'premium', 'additional'].includes(String(args.category))
      ? String(args.category)
      : 'haircuts';
    const description = String(args.description || '').trim();

    let barberId = 'all';
    if (args.barber && String(args.barber).trim().toLowerCase() !== 'all') {
      const target = await resolveScopedBarber(actor, args.barber);
      if (!target.ok) return { ok: false, error: target.error };
      barberId = target.barberId;
    }

    const { rows } = await pool.query(
      `INSERT INTO services (name, price, description, duration, category, barber_id)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, name, price, duration, category, description, barber_id`,
      [svcName, price, description, duration, category, barberId]
    );

    record(`Додано послугу «${svcName}» (${price}, ${duration} хв)`, true, true);
    return { ok: true, service: rows[0] };
  }

  // ─── update_service ───
  if (name === 'update_service') {
    if (!canCatalog) return { ok: false, error: 'Редагувати прайс може лише адміністратор або власник.' };
    const serviceId = Number(args.serviceId);
    if (!Number.isInteger(serviceId)) return { ok: false, error: 'Вкажіть коректний serviceId.' };

    const { rows } = await pool.query(`SELECT * FROM services WHERE id = $1`, [serviceId]);
    const current = rows[0];
    if (!current) return { ok: false, error: `Послугу #${serviceId} не знайдено.` };

    let nextBarberId = current.barber_id || 'all';
    if (args.barber !== undefined) {
      if (String(args.barber).trim().toLowerCase() === 'all') {
        nextBarberId = 'all';
      } else {
        const target = await resolveScopedBarber(actor, args.barber);
        if (!target.ok) return { ok: false, error: target.error };
        nextBarberId = target.barberId;
      }
    }

    const nextName = args.name !== undefined ? String(args.name).trim() : current.name;
    const nextPrice = args.price !== undefined ? String(args.price).trim() : current.price;
    const nextDesc = args.description !== undefined ? String(args.description).trim() : current.description || '';
    const nextDur = args.duration !== undefined ? Math.max(10, Math.min(360, Number(args.duration) || 60)) : current.duration || 60;
    const nextCat =
      args.category && ['haircuts', 'beard', 'premium', 'additional'].includes(String(args.category))
        ? String(args.category)
        : current.category || 'haircuts';

    await pool.query(
      `UPDATE services SET name = $1, price = $2, description = $3, duration = $4, category = $5, barber_id = $6 WHERE id = $7`,
      [nextName, nextPrice, nextDesc, nextDur, nextCat, nextBarberId, serviceId]
    );

    record(`Оновлено послугу #${serviceId}: «${nextName}» — ${nextPrice}`, true, true);
    return {
      ok: true,
      service: { id: serviceId, name: nextName, price: nextPrice, description: nextDesc, duration: nextDur, category: nextCat, barber_id: nextBarberId },
    };
  }

  // ─── delete_service (DESTRUCTIVE -> CONFIRMATION) ───
  if (name === 'delete_service') {
    if (!canCatalog) return { ok: false, error: 'Видаляти послуги може лише адміністратор або власник.' };
    const serviceId = Number(args.serviceId);
    const { rows } = await pool.query(`SELECT id, name, price FROM services WHERE id = $1`, [serviceId]);
    const svc = rows[0];
    if (!svc) return { ok: false, error: `Послугу #${serviceId} не знайдено.` };

    if (!ctx.bypassConfirmation) {
      return createPendingConfirmation(
        ctx,
        'delete_service',
        { serviceId },
        `Видалити послугу #${svc.id} «${svc.name}» (${svc.price}) з прайсу.`
      );
    }

    await pool.query(`DELETE FROM services WHERE id = $1`, [serviceId]);
    record(`Видалено послугу #${svc.id} «${svc.name}»`, true, true);
    return { ok: true, deletedId: serviceId, name: svc.name };
  }

  // ─── copy_barber_services ───
  if (name === 'copy_barber_services') {
    if (!canCatalog) return { ok: false, error: 'Копіювати прайс може лише адміністратор або власник.' };
    const src = await resolveScopedBarber(actor, args.sourceBarber);
    if (!src.ok) return { ok: false, error: src.error };
    const dst = await resolveScopedBarber(actor, args.targetBarber);
    if (!dst.ok) return { ok: false, error: dst.error };
    if (src.barberId === dst.barberId) return { ok: false, error: 'Джерело і отримувач збігаються.' };

    const replaceExisting = Boolean(args.replaceExisting);
    if (replaceExisting && !ctx.bypassConfirmation) {
      return createPendingConfirmation(
        ctx,
        'copy_barber_services',
        { sourceBarber: src.barberId, targetBarber: dst.barberId, replaceExisting: true },
        `Замінити всі персональні послуги майстра ${dst.barberName} копією прайсу ${src.barberName}.`
      );
    }

    const { rows: srcSvcs } = await pool.query(
      `SELECT name, price, description, duration, category, image_url FROM services WHERE barber_id = $1 ORDER BY id ASC`,
      [src.barberId]
    );
    if (!srcSvcs.length) {
      return { ok: false, error: `У майстра ${src.barberName} немає персональних послуг для копіювання.` };
    }

    if (replaceExisting) {
      await pool.query(`DELETE FROM services WHERE barber_id = $1`, [dst.barberId]);
    }

    const { rows: dstExisting } = await pool.query(`SELECT lower(name) AS lname FROM services WHERE barber_id = $1`, [
      dst.barberId,
    ]);
    const existingSet = new Set(dstExisting.map((r) => String(r.lname)));

    let added = 0;
    for (const s of srcSvcs) {
      if (!replaceExisting && existingSet.has(String(s.name || '').toLowerCase())) continue;
      await pool.query(
        `INSERT INTO services (name, price, description, duration, category, barber_id, image_url)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [s.name, s.price, s.description || '', s.duration || 60, s.category || 'haircuts', dst.barberId, s.image_url || null]
      );
      added++;
    }

    record(`Скопійовано ${added} послуг від ${src.barberName} до ${dst.barberName}`, true, true);
    return { ok: true, copied: added, from: src.barberName, to: dst.barberName };
  }

  // ─── list_barbers ───
  if (name === 'list_barbers') {
    if (!canCatalog) return { ok: false, error: 'Немає прав на перегляд карток усіх майстрів.' };
    const { rows } = await pool.query(
      `SELECT id, name, title, grade, commission_rate, fixed_salary, days_off, telegram_id, telegram_phone, telegram_username
       FROM barbers ORDER BY id ASC`
    );
    record(`Отримано список майстрів (${rows.length})`, true, false);
    return {
      ok: true,
      barbers: rows.map((b) => ({
        id: String(b.id),
        name: b.name,
        title: b.title,
        grade: b.grade,
        commissionRate: toNumber(b.commission_rate, 35),
        fixedSalary: toNumber(b.fixed_salary),
        daysOff: b.days_off || '',
        telegramLinked: !!b.telegram_id,
        telegramPhone: b.telegram_phone || '',
        telegramUsername: b.telegram_username || '',
      })),
    };
  }

  // ─── update_barber ───
  if (name === 'update_barber') {
    if (!canCatalog) return { ok: false, error: 'Редагувати майстрів може лише адміністратор або власник.' };
    const target = await resolveScopedBarber(actor, args.barber);
    if (!target.ok) return { ok: false, error: target.error };

    const { rows } = await pool.query(`SELECT * FROM barbers WHERE id::text = $1`, [target.barberId]);
    const cur = rows[0];
    if (!cur) return { ok: false, error: 'Майстра не знайдено.' };

    const nextName = args.name !== undefined ? String(args.name).trim() : cur.name;
    const nextTitle = args.title !== undefined ? String(args.title).trim() : cur.title;
    const nextDaysOff = args.days_off !== undefined ? String(args.days_off).trim() : cur.days_off || '';
    const nextGrade = typeof args.grade === 'string' && args.grade ? args.grade : cur.grade || 'junior';
    const nextRate =
      args.commission_rate !== undefined
        ? toNumber(args.commission_rate, gradeRate(nextGrade))
        : toNumber(cur.commission_rate, gradeRate(nextGrade));
    const nextSalary = args.fixed_salary !== undefined ? Math.max(0, toNumber(args.fixed_salary)) : toNumber(cur.fixed_salary);
    let nextPhone = args.telegram_phone !== undefined ? String(args.telegram_phone).trim() : cur.telegram_phone || null;
    if (nextPhone) {
      const d = normalizePhoneDigits(nextPhone);
      if (d.length >= 9) nextPhone = `+${d}`;
    }
    const nextUname =
      args.telegram_username !== undefined
        ? normalizeUsername(typeof args.telegram_username === 'string' ? args.telegram_username : '') || null
        : cur.telegram_username || null;

    await pool.query(
      `UPDATE barbers
       SET name = $1, title = $2, days_off = $3, grade = $4, commission_rate = $5,
           fixed_salary = $6, telegram_phone = $7, telegram_username = $8
       WHERE id = $9`,
      [nextName, nextTitle, nextDaysOff, nextGrade, nextRate, nextSalary, nextPhone, nextUname, cur.id]
    );

    record(`Оновлено картку майстра ${nextName}`, true, true);
    return { ok: true, barberId: String(cur.id), name: nextName, title: nextTitle, daysOff: nextDaysOff, rate: nextRate };
  }

  // ─── search_clients ───
  if (name === 'search_clients') {
    if (!can(actor.role, 'clients.view')) return { ok: false, error: 'Немає прав на перегляд клієнтів.' };
    const q = String(args.query || '').trim();
    if (!q) return { ok: false, error: 'Вкажіть імʼя, телефон або email для пошуку.' };

    const { rows } = await pool.query(
      `SELECT c.email, c.name, COALESCE(c.phone, t.phone) AS phone, c.tags, c.notes, c.blacklisted, c.balance, c.birthday,
              (SELECT COUNT(*) FROM bookings b WHERE lower(b.customerEmail) = lower(c.email) AND b.status = 'completed')::int AS visits,
              (SELECT COALESCE(SUM(${REVENUE_SQL}), 0) FROM bookings b WHERE lower(b.customerEmail) = lower(c.email) AND b.status = 'completed') AS spent
       FROM clients c
       LEFT JOIN telegram_links t ON lower(t.email) = lower(c.email)
       WHERE c.name ILIKE $1 OR c.email ILIKE $1 OR COALESCE(c.phone, t.phone, '') ILIKE $1 OR COALESCE(c.tags, '') ILIKE $1
       ORDER BY visits DESC, c.updated_at DESC
       LIMIT 15`,
      [`%${q}%`]
    );

    record(`Пошук клієнтів «${q}» (знайдено: ${rows.length})`, true, false);
    return {
      ok: true,
      clients: rows.map((r) => ({
        email: r.email,
        name: r.name,
        phone: r.phone,
        tags: r.tags || '',
        notes: r.notes || '',
        blacklisted: !!r.blacklisted,
        balance: round2(toNumber(r.balance)),
        visits: Number(r.visits) || 0,
        spent: round2(toNumber(r.spent)),
      })),
    };
  }

  // ─── update_client ───
  if (name === 'update_client') {
    if (!can(actor.role, 'clients.edit')) return { ok: false, error: 'Немає прав на редагування клієнтів.' };
    const email = String(args.email || '').trim().toLowerCase();
    if (!email) return { ok: false, error: 'Вкажіть email клієнта.' };

    if (args.blacklisted === true && !ctx.bypassConfirmation) {
      return createPendingConfirmation(
        ctx,
        'update_client',
        args,
        `Додати клієнта ${email} у чорний список (заблокувати онлайн-запис).`
      );
    }

    const { rows } = await pool.query(`SELECT * FROM clients WHERE lower(email) = lower($1)`, [email]);
    const cur = rows[0];
    if (!cur) return { ok: false, error: `Клієнта ${email} не знайдено.` };

    await pool.query(
      `UPDATE clients
       SET name = COALESCE($2, name),
           phone = COALESCE($3, phone),
           tags = COALESCE($4, tags),
           notes = COALESCE($5, notes),
           birthday = COALESCE($6, birthday),
           blacklisted = COALESCE($7, blacklisted),
           updated_at = CURRENT_TIMESTAMP
       WHERE lower(email) = lower($1)`,
      [
        email,
        args.name ?? null,
        args.phone ?? null,
        args.tags ?? null,
        args.notes ?? null,
        args.birthday ?? null,
        typeof args.blacklisted === 'boolean' ? args.blacklisted : null,
      ]
    );
    record(`Оновлено картку клієнта ${cur.name || email}`, true, true);
    return { ok: true, email };
  }

  // ─── get_salon_summary ───
  if (name === 'get_salon_summary') {
    const { date: today, time } = salonNow();
    const out: Record<string, unknown> = { ok: true, today, time, role: actor.role };

    if (isMaster && actor.barberId) {
      const day = await getBarberDayState(actor.barberId, today, 30);
      out.barberName = day.barberName;
      out.workingToday = day.working;
      out.todayBookings = day.bookings.map((b) => ({
        id: b.id,
        time: b.timeSlot,
        customerName: b.customerName,
        serviceName: b.serviceName,
        status: b.status,
      }));
      out.freeSlotsToday = day.availableSlots.filter((s) => s.available).map((s) => s.time);
      record(`Отримано зведення дня (${day.barberName})`, true, false);
      return out;
    }

    const bf = actor.branchId ? ` AND b.branch_id = ${Number(actor.branchId)}` : '';
    const { rows: counters } = await pool.query(
      `SELECT
         COUNT(*) FILTER (WHERE date = $1 AND status = 'active')::int AS today_active,
         COUNT(*) FILTER (WHERE date = $1 AND status = 'completed')::int AS today_done,
         COUNT(*) FILTER (WHERE status = 'active' AND date > $1)::int AS upcoming,
         COUNT(*) FILTER (WHERE status = 'active' AND date < $1)::int AS pending
       FROM bookings b WHERE true${bf}`,
      [today]
    );
    out.bookings = counters[0];

    if (can(actor.role, 'finance.view') || can(actor.role, 'payroll.view.all')) {
      const { rows: money } = await pool.query(
        `SELECT
           COALESCE(SUM(${REVENUE_SQL}) FILTER (WHERE b.status = 'completed' AND b.date = $1), 0) AS today_rev,
           COALESCE(SUM(${REVENUE_SQL}) FILTER (WHERE b.status = 'completed' AND b.date >= $2), 0) AS month_rev
         FROM bookings b WHERE true${bf}`,
        [today, today.slice(0, 8) + '01']
      );
      out.todayRevenue = round2(toNumber(money[0]?.today_rev));
      out.monthRevenue = round2(toNumber(money[0]?.month_rev));

      const { rows: accs } = await pool.query(
        `SELECT name, balance FROM cash_accounts WHERE archived = false ORDER BY is_default DESC, id ASC`
      );
      out.cashAccounts = accs.map((a) => ({ name: a.name, balance: round2(toNumber(a.balance)) }));
    }

    if (can(actor.role, 'inventory.view')) {
      const low = await lowStockItems();
      out.lowStockCount = low.length;
      out.lowStock = low.slice(0, 5);
    }

    record('Отримано зведення салону', true, false);
    return out;
  }

  // ─── get_payroll_summary ───
  if (name === 'get_payroll_summary') {
    const canAll = can(actor.role, 'payroll.view.all');
    const canOwn = can(actor.role, 'payroll.view.own');
    if (!canAll && !canOwn) return { ok: false, error: 'Немає прав на перегляд зарплат.' };

    const bounds = monthBounds();
    const from = args.fromDate && ISO_DATE_RE.test(String(args.fromDate)) ? String(args.fromDate) : bounds.from;
    const to = args.toDate && ISO_DATE_RE.test(String(args.toDate)) ? String(args.toDate) : bounds.to;

    let scopedBarberId: string | null = null;
    if (!canAll) {
      scopedBarberId = actor.barberId;
      if (!scopedBarberId) return { ok: false, error: 'Картку майстра не привʼязано.' };
    } else if (args.barber && String(args.barber).toLowerCase() !== 'all') {
      const t = await resolveScopedBarber(actor, args.barber);
      if (!t.ok) return { ok: false, error: t.error };
      scopedBarberId = t.barberId;
    }

    const res = await computePayroll({ from, to, barberId: scopedBarberId, branchId: actor.branchId });
    record(`Отримано зарплату за ${from}..${to}`, true, false);
    return {
      ok: true,
      from,
      to,
      totals: res.totals,
      pendingClosure: res.pendingClosure,
      barbers: res.barbers.map((b) => ({
        name: b.barberName,
        visits: b.visits,
        revenue: b.revenue,
        accrued: b.accrued,
        paidOut: b.paidOut,
        toPay: b.toPay,
      })),
    };
  }

  // ─── get_inventory_status ───
  if (name === 'get_inventory_status') {
    if (!can(actor.role, 'inventory.view')) return { ok: false, error: 'Немає прав на перегляд складу.' };
    if (args.onlyLow) {
      const low = await lowStockItems();
      record(`Перевірено критичні залишки (${low.length})`, true, false);
      return { ok: true, count: low.length, items: low };
    }
    const { rows } = await pool.query(
      `SELECT id, name, unit, stock, min_stock, cost_per_unit, sale_price FROM inventory_items ORDER BY name ASC LIMIT 60`
    );
    record(`Перевірено склад (${rows.length} позицій)`, true, false);
    return { ok: true, count: rows.length, items: rows };
  }

  // ─── adjust_inventory_stock ───
  if (name === 'adjust_inventory_stock') {
    if (!can(actor.role, 'inventory.manage')) return { ok: false, error: 'Немає прав на керування складом.' };
    const q = String(args.itemNameOrId || '').trim();
    const delta = toNumber(args.delta);
    if (!q || !delta) return { ok: false, error: 'Вкажіть товар та ненульову зміну кількості.' };

    const { rows } = await pool.query(
      `SELECT id, name, unit, stock FROM inventory_items WHERE id::text = $1 OR name ILIKE $2 ORDER BY id ASC LIMIT 1`,
      [q, `%${q}%`]
    );
    const item = rows[0];
    if (!item) return { ok: false, error: `Товар «${q}» не знайдено на складі.` };

    const reason = String(args.reason || (delta > 0 ? 'Прихід через ШІ' : 'Списання через ШІ')).trim();
    await adjustStock(Number(item.id), delta, reason, `ai:${actor.email}`);
    const newStock = round2(toNumber(item.stock) + delta);
    record(`Склад: ${item.name} ${delta > 0 ? '+' : ''}${delta} ${item.unit} (стало ${newStock})`, true, true);
    return { ok: true, itemName: item.name, delta, unit: item.unit, newStock };
  }

  // ─── get_site_settings ───
  if (name === 'get_site_settings') {
    if (!canSettings) return { ok: false, error: 'Немає прав на перегляд налаштувань сайту.' };
    const { rows } = await pool.query(`SELECT key, value FROM site_settings`);
    const map: Record<string, string> = {};
    for (const r of rows) {
      if (WRITABLE_SETTINGS.has(r.key)) map[r.key] = r.value;
    }
    record('Переглянуто налаштування сайту', true, false);
    return { ok: true, settings: map };
  }

  // ─── update_site_settings ───
  if (name === 'update_site_settings') {
    if (!canSettings) return { ok: false, error: 'Змінювати налаштування сайту може лише адміністратор або власник.' };
    const updated: string[] = [];
    for (const [k, v] of Object.entries(args || {})) {
      if (!WRITABLE_SETTINGS.has(k) || v === undefined || v === null) continue;
      const val = k === 'hero_title' ? sanitizeHeroTitle(String(v)) : String(v);
      await pool.query(
        `INSERT INTO site_settings (key, value) VALUES ($1, $2)
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
        [k, val]
      );
      updated.push(k);
    }
    if (!updated.length) return { ok: false, error: 'Не передано жодного допустимого поля для оновлення.' };
    record(`Оновлено налаштування сайту: ${updated.join(', ')}`, true, true);
    return { ok: true, updated };
  }

  return { ok: false, error: `Невідомий інструмент: ${name}` };
}

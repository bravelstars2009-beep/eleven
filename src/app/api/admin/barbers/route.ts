import { NextRequest, NextResponse } from 'next/server';
import pool from '@/lib/db';
import { ensureSchema } from '@/lib/schema';
import { currentStaff, requirePerm } from '@/lib/auth';
import { gradeRate, toNumber } from '@/lib/money';
import { normalizePhoneDigits, normalizeUsername } from '@/lib/slots';
import { BOT_USERNAME, resolveTelegramChatId, sendMessage, sendReplyKeyboard, escapeHtml } from '@/lib/telegram';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    await pool.query(`ALTER TABLE barbers ADD COLUMN IF NOT EXISTS time_slots TEXT`).catch(() => {});
    await ensureSchema();

    const staff = await currentStaff();
    const isStaff = !!staff;

    const result = await pool.query(`SELECT * FROM barbers ORDER BY id ASC`);
    return NextResponse.json({
      botUsername: BOT_USERNAME,
      barbers: result.rows.map((b) => {
        const publicFields = {
          id: b.id,
          name: b.name,
          title: b.title,
          image_base64: b.image_base64,
          days_off: b.days_off,
          time_slots: b.time_slots,
          branch_id: b.branch_id ? Number(b.branch_id) : null,
        };
        if (!isStaff) return publicFields;
        return {
          ...publicFields,
          grade: b.grade || 'junior',
          commission_rate: toNumber(b.commission_rate, 35),
          deduct_materials: b.deduct_materials !== false,
          fixed_salary: toNumber(b.fixed_salary),
          goods_commission_rate: toNumber(b.goods_commission_rate),
          telegram_id: b.telegram_id || '',
          telegram_phone: b.telegram_phone || '',
          telegram_username: b.telegram_username || '',
          telegram_token: b.telegram_token || '',
        };
      }),
    });
  } catch (error) {
    console.error('Barbers GET error:', error);
    return NextResponse.json({ error: 'Failed to fetch barbers' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  if (!(await requirePerm('catalog.manage'))) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    await ensureSchema();
    const body = await req.json();
    const { id, name, title, image_base64, days_off, time_slots, grade } = body;

    // Підтримуємо ввід номеру телефону, @username або напряму числового ID
    const rawContact = String(body.telegram_contact ?? '').trim();
    let tgId = String(body.telegram_id || '').trim() || null;
    let tgPhone = String(body.telegram_phone || '').trim() || null;
    let tgUsername = normalizeUsername(body.telegram_username) || null;

    if (rawContact) {
      if (/^\d{5,}$/.test(rawContact)) {
        tgId = rawContact;
      } else if (rawContact.startsWith('@') || /^[a-zA-Z][a-zA-Z0-9_]{3,}$/.test(rawContact)) {
        tgUsername = normalizeUsername(rawContact);
      } else {
        const digits = normalizePhoneDigits(rawContact);
        if (digits.length >= 9) tgPhone = `+${digits}`;
      }
    }

    if (tgPhone) {
      const digits = normalizePhoneDigits(tgPhone);
      if (digits.length >= 9) tgPhone = `+${digits}`;
    }

    // Якщо контакт змінився і chat_id ще не прив'язаний — шукаємо одразу в telegram_links
    const resolvedChatId = await resolveTelegramChatId({
      telegramId: tgId,
      phone: tgPhone,
      username: tgUsername,
      barberId: id || null,
    });
    if (resolvedChatId) {
      tgId = resolvedChatId;
    }

    const rate =
      body.commission_rate === undefined || body.commission_rate === null || body.commission_rate === ''
        ? gradeRate(grade)
        : toNumber(body.commission_rate, gradeRate(grade));
    const deduct = body.deduct_materials !== false;
    const salary = Math.max(0, toNumber(body.fixed_salary));
    const goodsRate = Math.max(0, Math.min(100, toNumber(body.goods_commission_rate)));
    const { rows: firstBranch } = await pool.query(
      `SELECT id FROM branches WHERE archived = false ORDER BY id ASC LIMIT 1`
    );
    const branch = body.branch_id ? Number(body.branch_id) : firstBranch[0]?.id ?? null;

    if (id) {
      if (image_base64) {
        await pool.query(
          `UPDATE barbers
           SET name = $1, title = $2, image_base64 = $3, days_off = $4, time_slots = $5,
               grade = $6, commission_rate = $7, deduct_materials = $8, telegram_id = $9,
               fixed_salary = $10, goods_commission_rate = $11, branch_id = $12,
               telegram_phone = $13, telegram_username = $14
           WHERE id = $15`,
          [
            name,
            title,
            image_base64,
            days_off || '',
            time_slots || '',
            grade || 'junior',
            rate,
            deduct,
            tgId,
            salary,
            goodsRate,
            branch,
            tgPhone,
            tgUsername,
            id,
          ]
        );
      } else {
        await pool.query(
          `UPDATE barbers
           SET name = $1, title = $2, days_off = $3, time_slots = $4,
               grade = $5, commission_rate = $6, deduct_materials = $7, telegram_id = $8,
               fixed_salary = $9, goods_commission_rate = $10, branch_id = $11,
               telegram_phone = $12, telegram_username = $13
           WHERE id = $14`,
          [
            name,
            title,
            days_off || '',
            time_slots || '',
            grade || 'junior',
            rate,
            deduct,
            tgId,
            salary,
            goodsRate,
            branch,
            tgPhone,
            tgUsername,
            id,
          ]
        );
      }
    } else {
      await pool.query(
        `INSERT INTO barbers (name, title, image_base64, days_off, time_slots, grade, commission_rate, deduct_materials, telegram_id, fixed_salary, goods_commission_rate, branch_id, telegram_phone, telegram_username, telegram_token)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, md5(random()::text || clock_timestamp()::text))`,
        [
          name,
          title,
          image_base64 || null,
          days_off || '',
          time_slots || '',
          grade || 'junior',
          rate,
          deduct,
          tgId,
          salary,
          goodsRate,
          branch,
          tgPhone,
          tgUsername,
        ]
      );
    }

    return NextResponse.json({
      success: true,
      telegramLinked: !!tgId,
      telegramId: tgId,
    });
  } catch (error) {
    console.error('Barbers POST error:', error);
    return NextResponse.json({ error: 'Failed to save barber' }, { status: 500 });
  }
}

/** Тестове повідомлення майстру в Telegram прямо з картки майстра. */
export async function PUT(req: NextRequest) {
  if (!(await requirePerm('catalog.manage'))) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    await ensureSchema();
    const { barberId } = await req.json();
    const { rows } = await pool.query(`SELECT id, name, telegram_id FROM barbers WHERE id = $1`, [barberId]);
    const barber = rows[0];
    if (!barber || !barber.telegram_id) {
      return NextResponse.json(
        { error: 'Telegram ще не підключений. Надішліть майстру посилання для запуску бота.' },
        { status: 400 }
      );
    }

    const res = await sendMessage(
      String(barber.telegram_id),
      `✅ <b>Тест сповіщень Eleven Barbershop</b>\n\nПривіт, ${escapeHtml(barber.name)}! Ваші сповіщення про нові записи, панель керування календарем та ШІ-асистент активні.\n\nНатисніть /menu або просто напишіть мені, наприклад: «Закрий 11:45 у вівторок».`,
      [[{ text: '🗓 Відкрити календар', callback_data: `cal:home:${barber.id}` }]]
    );

    if (!res?.ok) {
      return NextResponse.json({ error: 'Бот не зміг доставити повідомлення. Переконайтеся, що майстер натиснув Start у боті.' }, { status: 400 });
    }
    await sendReplyKeyboard(
      String(barber.telegram_id),
      `💈 Панель майстра активовано. Користуйтесь кнопками внизу або пишіть запити вільним текстом ШІ-асистенту.`,
      [
        [{ text: '📅 Сьогодні' }, { text: '📆 Завтра' }],
        [{ text: '🗓 Календар' }, { text: '📞 Запис по телефону' }],
        [{ text: '🤖 ШІ-Асистент' }],
      ]
    ).catch(() => {});
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Barbers PUT error:', error);
    return NextResponse.json({ error: 'Не вдалося надіслати тест' }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  if (!(await requirePerm('catalog.manage'))) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    const id = new URL(req.url).searchParams.get('id');
    if (id) await pool.query(`DELETE FROM barbers WHERE id = $1`, [id]);
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Barbers DELETE error:', error);
    return NextResponse.json({ error: 'Failed to delete barber' }, { status: 500 });
  }
}

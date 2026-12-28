import { NextRequest, NextResponse } from 'next/server';
import pool from '@/lib/db';
import { ensureSchema } from '@/lib/schema';
import { requirePerm } from '@/lib/auth';
import { REVENUE_SQL } from '@/lib/crm';
import { calcPayout, parsePrice, toNumber, round2, formatUAH } from '@/lib/money';
import { writeOffBooking, revertWriteOff, getRecipe, alertLowStock } from '@/lib/inventory';
import { recordTransaction, removeBookingIncome, defaultAccountId } from '@/lib/finance';
import { resolveBranch, branchClause, branchOfBarber } from '@/lib/branches';
import {
  spendBalance,
  refundBalance,
  redeemCertificate,
  refundCertificate,
  useAbonement,
  returnAbonementVisit,
} from '@/lib/loyalty';
import { notifyClient, escapeHtml } from '@/lib/telegram';
import { notifyBookingCancelled } from '@/lib/notifications';

export const dynamic = 'force-dynamic';

const VALID_STATUSES = ['active', 'completed', 'no_show', 'cancelled'];

export async function GET(req: NextRequest) {
  const admin = await requirePerm('bookings.view.all');
  if (!admin) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    await ensureSchema();
    const { searchParams } = new URL(req.url);
    const barberId = searchParams.get('barberId');
    const status = searchParams.get('status');

    const conditions: string[] = [];
    const params: any[] = [];

    if (barberId && barberId !== 'all') {
      params.push(barberId);
      conditions.push(`b.barberId = $${params.length}`);
    }
    if (status && status !== 'all') {
      params.push(status);
      conditions.push(`b.status = $${params.length}`);
    }

    const branchId = resolveBranch(searchParams.get('branchId'), admin.branchId);
    if (branchId) {
      params.push(branchId);
      conditions.push(`b.branch_id = $${params.length}`);
    }

    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

    const { rows } = await pool.query(
      `SELECT b.*, COALESCE(t.phone, b.guest_phone) AS customerPhone,
              ${REVENUE_SQL} AS revenue,
              br.name AS barber_name, br.commission_rate, br.deduct_materials, br.grade,
              c.tags AS client_tags, c.blacklisted,
              r.rating
       FROM bookings b
       LEFT JOIN telegram_links t ON b.customerEmail = t.email
       LEFT JOIN barbers br ON br.id::text = b.barberId
       LEFT JOIN clients c ON c.email = b.customerEmail
       LEFT JOIN reviews r ON r.booking_id = b.id
       ${where}
       ORDER BY b.date DESC, b.timeSlot DESC, b.id DESC
       LIMIT 200`,
      params
    );

    const bookings = rows.map((b) => ({
      ...b,
      revenue: round2(toNumber(b.revenue)),
      materialCost: round2(toNumber(b.material_cost)),
      payout: b.payout_amount === null || b.payout_amount === undefined ? null : round2(toNumber(b.payout_amount)),
      commissionRate: toNumber(b.commission_rate, 35),
      deductMaterials: b.deduct_materials !== false,
      clientTags: String(b.client_tags || '').split(',').map((t: string) => t.trim()).filter(Boolean),
    }));

    // Скільки минулих візитів досі не закрито — їх треба провести, щоб порахувалась зарплата
    const pendingParams: any[] = [];
    const { rows: pending } = await pool.query(
      `SELECT COUNT(*) AS n FROM bookings
       WHERE status = 'active' AND date < to_char(CURRENT_DATE, 'YYYY-MM-DD')` +
        branchClause('branch_id', branchId, pendingParams),
      pendingParams
    );

    return NextResponse.json({ bookings, pendingClosure: Number(pending[0]?.n) || 0 });
  } catch (error) {
    console.error('Bookings GET error:', error);
    return NextResponse.json({ error: 'Не вдалося завантажити записи' }, { status: 500 });
  }
}

/** Зміна статусу візиту: тут відбувається списання зі складу і нарахування зарплати. */
export async function PATCH(req: NextRequest) {
  const admin = await requirePerm('bookings.manage');
  if (!admin) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    await ensureSchema();
    const { id, status, finalPrice, note, consumption, paymentAccountId, payment } = await req.json();

    if (!id || !VALID_STATUSES.includes(status)) {
      return NextResponse.json({ error: 'Невірний статус' }, { status: 400 });
    }

    const { rows } = await pool.query(
      `SELECT b.*, br.commission_rate, br.deduct_materials, br.name AS barber_name
       FROM bookings b LEFT JOIN barbers br ON br.id::text = b.barberId
       WHERE b.id = $1`,
      [id]
    );
    const booking = rows[0];
    if (!booking) return NextResponse.json({ error: 'Запис не знайдено' }, { status: 404 });
    if (admin.branchId && booking.branch_id && Number(booking.branch_id) !== Number(admin.branchId)) {
      return NextResponse.json({ error: 'Немає доступу до запису іншої філії' }, { status: 403 });
    }

    // Повертаємо матеріали на склад і знімаємо оплату з каси,
    // якщо візит більше не вважається виконаним
    if (booking.status === 'completed' && status !== 'completed') {
      await revertWriteOff(Number(id), admin.email);
      await removeBookingIncome(Number(id)).catch((e) => console.error('Cash revert failed:', e));

      // Все, чим клієнт заплатив, повертається так само, як списувалось
      await refundBalance(Number(id), admin.email).catch((e) => console.error('Balance refund failed:', e));
      await refundCertificate(Number(id)).catch((e) => console.error('Certificate refund failed:', e));
      if (booking.payment_method === 'abonement' && booking.payment_ref) {
        await returnAbonementVisit(Number(booking.payment_ref)).catch((e) =>
          console.error('Abonement refund failed:', e)
        );
      }

      await pool.query(
        `UPDATE bookings SET payout_amount = NULL, payout_rate = NULL, completed_at = NULL,
                             payment_account_id = NULL, payment_method = NULL, payment_ref = NULL, discount = 0
         WHERE id = $1`,
        [id]
      );
    }

    let response: any = { success: true, status };

    if (status === 'completed') {
      const revenue = finalPrice !== undefined && finalPrice !== null && finalPrice !== ''
        ? toNumber(finalPrice)
        : parsePrice(booking.serviceprice);

      const writeOff = await writeOffBooking(Number(id), consumption, admin.email);
      const materialCost = writeOff.skipped ? toNumber(booking.material_cost) : writeOff.materialCost;

      /**
       * Чим заплатили. Абонемент, сертифікат і депозит уже принесли гроші в касу
       * тоді, коли їх купували, — тому тут вони лише зменшують суму до оплати
       * готівкою. Інакше та сама гривня потрапила б у виручку двічі.
       */
      const method: string = payment?.method || 'cash';
      let paid = revenue;
      let cashPart = revenue;
      let paymentRef: number | null = null;

      try {
        if (method === 'abonement' && payment?.abonementId) {
          paid = await useAbonement(Number(payment.abonementId), Number(id));
          paymentRef = Number(payment.abonementId);
          cashPart = 0;
        } else if (method === 'certificate' && payment?.certificateCode) {
          const used = await redeemCertificate({
            code: String(payment.certificateCode),
            amount: revenue,
            bookingId: Number(id),
            author: admin.email,
          });
          cashPart = round2(revenue - used);
        } else if (method === 'balance') {
          await spendBalance({
            email: booking.customeremail,
            amount: revenue,
            bookingId: Number(id),
            note: booking.servicename || 'Візит',
            author: admin.email,
          });
          cashPart = 0;
        }
      } catch (err: any) {
        if (!writeOff.skipped) {
          await revertWriteOff(Number(id), admin.email).catch((e) => console.error('Write-off rollback failed:', e));
        }
        return NextResponse.json({ error: err?.message || 'Не вдалося провести оплату' }, { status: 400 });
      }

      const rate = toNumber(booking.commission_rate, 35);
      const payout = calcPayout({
        revenue: paid,
        materialCost,
        rate,
        deductMaterials: booking.deduct_materials !== false,
      });

      // Оплата в касу: обраний рахунок або той, що за замовчуванням
      const accountId = paymentAccountId ? Number(paymentAccountId) : await defaultAccountId();
      const discount = Math.max(0, round2(parsePrice(booking.serviceprice) - revenue));

      await pool.query(
        `UPDATE bookings
         SET status = 'completed', final_price = $1, material_cost = $2,
             payout_amount = $3, payout_rate = $4, completed_at = CURRENT_TIMESTAMP,
             admin_note = COALESCE($5, admin_note), payment_account_id = $6,
             payment_method = $7, payment_ref = $8, discount = $9
         WHERE id = $10`,
        [payout.revenue, materialCost, payout.payout, rate, note ?? null, accountId, method, paymentRef, discount, id]
      );

      if (accountId && cashPart > 0) {
        await recordTransaction({
          accountId,
          direction: 'income',
          amount: cashPart,
          categoryKey: 'service',
          bookingId: Number(id),
          barberId: booking.barberid,
          note: `${booking.servicename || 'Послуга'} — ${booking.customername}`,
          author: admin.email,
        }).catch((e) => console.error('Cash income failed:', e));
      }

      await alertLowStock();

      response = { success: true, status, payout, writtenOff: writeOff.lines, accountId, method, cashPart };
    } else {
      await pool.query(`UPDATE bookings SET status = $1, admin_note = COALESCE($2, admin_note) WHERE id = $3`, [
        status,
        note ?? null,
        id,
      ]);

      if (status === 'cancelled' && booking.status === 'active') {
        await Promise.all([
          notifyClient(
            booking.customeremail,
            `<b>Ваш візит скасовано</b>\n\n${escapeHtml(booking.date)} о ${escapeHtml(booking.timeslot)}\n` +
              `${escapeHtml(booking.servicename || 'Послуга')}\n\n` +
              `Якщо це помилка — зателефонуйте нам або запишіться знову на сайті.`
          ).catch(() => {}),
          notifyBookingCancelled(Number(id), { cancelledBy: 'Адміністратор' }).catch(() => {}),
        ]);
      }
    }

    return NextResponse.json(response);
  } catch (error) {
    console.error('Bookings PATCH error:', error);
    return NextResponse.json({ error: 'Не вдалося змінити статус' }, { status: 500 });
  }
}

/** Попередній перегляд техкарти перед закриттям візиту. */
export async function PUT(req: NextRequest) {
  if (!(await requirePerm('bookings.manage'))) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    await ensureSchema();
    const { id } = await req.json();
    const { rows } = await pool.query(`SELECT serviceId, servicePrice FROM bookings WHERE id = $1`, [id]);
    if (!rows.length) return NextResponse.json({ error: 'Запис не знайдено' }, { status: 404 });

    const lines = rows[0].serviceid ? await getRecipe(rows[0].serviceid) : [];
    const cost = round2(lines.reduce((s, l) => s + l.qty * l.cost_per_unit, 0));

    return NextResponse.json({
      lines,
      cost,
      costLabel: formatUAH(cost),
      suggestedPrice: parsePrice(rows[0].serviceprice),
    });
  } catch (error) {
    console.error('Bookings PUT error:', error);
    return NextResponse.json({ error: 'Не вдалося завантажити техкарту' }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  const admin = await requirePerm('bookings.manage');
  if (!admin) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    await ensureSchema();
    const sp = new URL(req.url).searchParams;
    const mode = sp.get('mode');

    // Масове очищення всіх скасованих записів
    if (mode === 'cancelled') {
      const barberId = sp.get('barberId');
      const branchId = resolveBranch(sp.get('branchId'), admin.branchId);
      const conditions = [`status = 'cancelled'`];
      const params: any[] = [];

      if (barberId && barberId !== 'all') {
        params.push(barberId);
        conditions.push(`barberId = $${params.length}`);
      }
      if (branchId) {
        params.push(branchId);
        conditions.push(`branch_id = $${params.length}`);
      }

      const where = conditions.join(' AND ');
      const { rows } = await pool.query(`SELECT id FROM bookings WHERE ${where}`, params);
      const ids = rows.map((r) => Number(r.id));

      if (ids.length > 0) {
        await pool.query(`DELETE FROM notification_log WHERE booking_id = ANY($1::int[])`, [ids]);
        await pool.query(`DELETE FROM bookings WHERE id = ANY($1::int[])`, [ids]);
      }

      return NextResponse.json({ success: true, deleted: ids.length });
    }

    const id = sp.get('id');
    if (!id) return NextResponse.json({ error: 'Missing ID' }, { status: 400 });

    const { rows: existingRows } = await pool.query(
      `SELECT id, status, branch_id, payment_method, payment_ref, customerEmail, date, timeSlot, serviceName
       FROM bookings WHERE id = $1`,
      [id]
    );
    const existing = existingRows[0];
    if (!existing) return NextResponse.json({ error: 'Запис не знайдено' }, { status: 404 });
    if (admin.branchId && existing.branch_id && Number(existing.branch_id) !== Number(admin.branchId)) {
      return NextResponse.json({ error: 'Немає доступу до запису іншої філії' }, { status: 403 });
    }

    if (existing.status === 'active') {
      await notifyBookingCancelled(Number(id), { cancelledBy: 'Адміністратор (видалено)' }).catch(() => {});
    }

    // Повертаємо матеріали, касу та оплату лояльністю, щоб видалення не «з'їдало» облік
    await revertWriteOff(Number(id), admin.email).catch(() => {});
    await removeBookingIncome(Number(id)).catch(() => {});
    await refundBalance(Number(id), admin.email).catch(() => {});
    await refundCertificate(Number(id)).catch(() => {});
    if (existing.payment_method === 'abonement' && existing.payment_ref) {
      await returnAbonementVisit(Number(existing.payment_ref)).catch(() => {});
    }
    await pool.query(`DELETE FROM notification_log WHERE booking_id = $1`, [id]);
    await pool.query(`DELETE FROM bookings WHERE id = $1`, [id]);

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Bookings DELETE error:', error);
    return NextResponse.json({ error: 'Не вдалося видалити запис' }, { status: 500 });
  }
}

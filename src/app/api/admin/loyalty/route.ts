import { NextRequest, NextResponse } from 'next/server';
import pool from '@/lib/db';
import { ensureSchema } from '@/lib/schema';
import { requirePerm } from '@/lib/auth';
import { round2, toNumber } from '@/lib/money';
import {
  clientLoyalty,
  expireLoyalty,
  listTiers,
  sellAbonement,
  sellCertificate,
  topUpBalance,
} from '@/lib/loyalty';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  if (!(await requirePerm('clients.view'))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    await ensureSchema();
    await expireLoyalty();

    const email = new URL(req.url).searchParams.get('email');
    // Картка клієнта питає лише про себе — це те, що бачить адмін при закритті візиту
    if (email) return NextResponse.json(await clientLoyalty(email));

    const [plans, certs, abons, tiers, accounts, deposits] = await Promise.all([
      pool.query(`SELECT * FROM abonement_plans WHERE archived = false ORDER BY price ASC`),
      pool.query(
        `SELECT * FROM certificates ORDER BY
           CASE status WHEN 'active' THEN 0 WHEN 'used' THEN 1 ELSE 2 END, id DESC
         LIMIT 200`
      ),
      pool.query(
        `SELECT * FROM client_abonements ORDER BY
           CASE status WHEN 'active' THEN 0 ELSE 1 END, id DESC
         LIMIT 200`
      ),
      listTiers(),
      pool.query(`SELECT id, name, is_default FROM cash_accounts WHERE archived = false ORDER BY is_default DESC, id ASC`),
      pool.query(`SELECT email, name, balance FROM clients WHERE balance > 0 ORDER BY balance DESC LIMIT 100`),
    ]);

    const activeCerts = certs.rows.filter((c) => c.status === 'active');
    const activeAbons = abons.rows.filter((a) => a.status === 'active');

    return NextResponse.json({
      plans: plans.rows.map((p) => ({
        id: Number(p.id),
        name: p.name,
        serviceId: p.service_id,
        serviceName: p.service_name || '',
        visits: Number(p.visits),
        price: round2(toNumber(p.price)),
        validDays: Number(p.valid_days),
        perVisit: round2(toNumber(p.price) / Math.max(1, Number(p.visits))),
      })),
      certificates: certs.rows.map((c) => ({
        id: Number(c.id),
        code: c.code,
        nominal: round2(toNumber(c.nominal)),
        balance: round2(toNumber(c.balance)),
        soldPrice: round2(toNumber(c.sold_price)),
        clientName: c.client_name || '',
        clientEmail: c.client_email || '',
        issued: c.issued_date,
        expires: c.expires_date,
        status: c.status,
        note: c.note || '',
      })),
      abonements: abons.rows.map((a) => ({
        id: Number(a.id),
        name: a.plan_name,
        clientName: a.client_name || '',
        clientEmail: a.client_email,
        visitsTotal: Number(a.visits_total),
        visitsLeft: Number(a.visits_left),
        price: round2(toNumber(a.price)),
        visitValue: round2(toNumber(a.visit_value)),
        issued: a.issued_date,
        expires: a.expires_date,
        status: a.status,
      })),
      tiers,
      accounts: accounts.rows.map((a) => ({ id: Number(a.id), name: a.name, isDefault: !!a.is_default })),
      deposits: deposits.rows.map((d) => ({
        email: d.email,
        name: d.name || '',
        balance: round2(toNumber(d.balance)),
      })),
      totals: {
        depositHeld: round2(deposits.rows.reduce((s, d) => s + toNumber(d.balance), 0)),
        certificatesActive: activeCerts.length,
        certificatesHeld: round2(activeCerts.reduce((s, c) => s + toNumber(c.balance), 0)),
        abonementsActive: activeAbons.length,
        visitsOwed: activeAbons.reduce((s, a) => s + Number(a.visits_left), 0),
      },
    });
  } catch (err) {
    console.error('Loyalty GET error:', err);
    return NextResponse.json({ error: 'Не вдалося завантажити лояльність' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const staff = await requirePerm('clients.edit');
  if (!staff) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    await ensureSchema();
    const body = await req.json();

    switch (body.action) {
      case 'topup': {
        if (!body.email) return NextResponse.json({ error: 'Вкажіть пошту клієнта' }, { status: 400 });
        const balance = await topUpBalance({
          email: body.email,
          name: body.name,
          amount: toNumber(body.amount),
          accountId: body.accountId,
          note: body.note,
          author: staff.email,
        });
        return NextResponse.json({ success: true, balance });
      }

      case 'certificate': {
        const cert = await sellCertificate({
          nominal: toNumber(body.nominal),
          soldPrice: body.soldPrice === '' || body.soldPrice === undefined ? null : toNumber(body.soldPrice),
          clientEmail: body.email,
          clientName: body.name,
          validDays: body.validDays ? Number(body.validDays) : null,
          accountId: body.accountId,
          note: body.note,
          author: staff.email,
        });
        return NextResponse.json({ success: true, code: cert.code });
      }

      case 'plan': {
        if (!body.name?.trim()) return NextResponse.json({ error: 'Вкажіть назву абонемента' }, { status: 400 });
        const visits = Math.max(1, Number(body.visits) || 1);
        if (body.id) {
          await pool.query(
            `UPDATE abonement_plans SET name = $1, service_id = $2, service_name = $3,
                                        visits = $4, price = $5, valid_days = $6
             WHERE id = $7`,
            [
              body.name.trim(),
              body.serviceId || null,
              body.serviceName || null,
              visits,
              round2(toNumber(body.price)),
              Number(body.validDays) || 180,
              body.id,
            ]
          );
        } else {
          await pool.query(
            `INSERT INTO abonement_plans (name, service_id, service_name, visits, price, valid_days)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [
              body.name.trim(),
              body.serviceId || null,
              body.serviceName || null,
              visits,
              round2(toNumber(body.price)),
              Number(body.validDays) || 180,
            ]
          );
        }
        return NextResponse.json({ success: true });
      }

      case 'sell_abonement': {
        if (!body.email) return NextResponse.json({ error: 'Вкажіть пошту клієнта' }, { status: 400 });
        const issued = await sellAbonement({
          planId: Number(body.planId),
          clientEmail: body.email,
          clientName: body.name,
          price: body.price === '' || body.price === undefined ? null : toNumber(body.price),
          accountId: body.accountId,
          author: staff.email,
        });
        return NextResponse.json({ success: true, id: issued.id });
      }

      case 'tier': {
        if (!body.name?.trim()) return NextResponse.json({ error: 'Вкажіть назву рівня' }, { status: 400 });
        if (body.id) {
          await pool.query(`UPDATE loyalty_tiers SET name = $1, min_spent = $2, discount = $3 WHERE id = $4`, [
            body.name.trim(),
            round2(toNumber(body.minSpent)),
            round2(toNumber(body.discount)),
            body.id,
          ]);
        } else {
          await pool.query(`INSERT INTO loyalty_tiers (name, min_spent, discount) VALUES ($1, $2, $3)`, [
            body.name.trim(),
            round2(toNumber(body.minSpent)),
            round2(toNumber(body.discount)),
          ]);
        }
        return NextResponse.json({ success: true });
      }

      default:
        return NextResponse.json({ error: 'Невідома дія' }, { status: 400 });
    }
  } catch (err: any) {
    console.error('Loyalty POST error:', err);
    return NextResponse.json({ error: err?.message || 'Не вдалося зберегти' }, { status: 400 });
  }
}

export async function DELETE(req: NextRequest) {
  const staff = await requirePerm('clients.edit');
  if (!staff) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    await ensureSchema();
    const p = new URL(req.url).searchParams;

    if (p.get('planId')) {
      // Шаблон не видаляємо: вже продані абонементи мають на нього посилатися
      await pool.query(`UPDATE abonement_plans SET archived = true WHERE id = $1`, [p.get('planId')]);
      return NextResponse.json({ success: true });
    }

    if (p.get('tierId')) {
      await pool.query(`DELETE FROM loyalty_tiers WHERE id = $1`, [p.get('tierId')]);
      return NextResponse.json({ success: true });
    }

    if (p.get('certId')) {
      await pool.query(`UPDATE certificates SET status = 'cancelled' WHERE id = $1`, [p.get('certId')]);
      return NextResponse.json({ success: true });
    }

    if (p.get('abonementId')) {
      await pool.query(`UPDATE client_abonements SET status = 'cancelled' WHERE id = $1`, [p.get('abonementId')]);
      return NextResponse.json({ success: true });
    }

    return NextResponse.json({ error: 'Не вказано, що видаляти' }, { status: 400 });
  } catch (err) {
    console.error('Loyalty DELETE error:', err);
    return NextResponse.json({ error: 'Не вдалося видалити' }, { status: 500 });
  }
}

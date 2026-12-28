import { getServerSession } from 'next-auth/next';
import pool from './db';
import { ensureSchema } from './schema';
import { can, isRole, type Permission, type Role } from './roles';
import { getCurrentClient } from './client-session';
import { normalizePhoneDigits } from './slots';

export const ADMIN_EMAILS = (process.env.ADMIN_EMAILS || 'vp4886408@gmail.com,eleven.barberwork@gmail.com')
  .split(',')
  .map((e) => e.trim().toLowerCase())
  .filter(Boolean);

/** Власники з env мають доступ завжди — щоб неможливо було замкнути себе зовні. */
export function isAdminEmail(email: string | null | undefined): boolean {
  return !!email && ADMIN_EMAILS.includes(email.toLowerCase());
}

export interface StaffContext {
  email: string;
  name: string | null;
  role: Role;
  /** id майстра в таблиці barbers, якщо співробітник — майстер */
  barberId: string | null;
  /** Якщо доступ обмежено однією філією — її id, інакше null */
  branchId: number | null;
  /** Telegram chat_id, якщо співробітник привʼязаний до бота */
  telegramId?: string | null;
}

/** Хто зараз у сесії та з якою роллю. Підтримує Google-сесію і верифікований вхід через Telegram. */
export async function currentStaff(): Promise<StaffContext | null> {
  const session = await getServerSession();
  const googleEmail = session?.user?.email || null;

  if (googleEmail && isAdminEmail(googleEmail)) {
    return {
      email: googleEmail,
      name: session?.user?.name || null,
      role: 'owner',
      barberId: null,
      branchId: null,
    };
  }

  try {
    await ensureSchema();

    // 1. Якщо є Google-сесія — перевіряємо таблицю staff
    if (googleEmail) {
      const { rows } = await pool.query(
        `SELECT email, name, role, barber_id, branch_id, active FROM staff WHERE lower(email) = lower($1)`,
        [googleEmail]
      );
      const row = rows[0];
      if (row) {
        if (row.active === false) return null;
        return {
          email: row.email,
          name: row.name || session?.user?.name || null,
          role: isRole(row.role) ? row.role : 'master',
          barberId: row.barber_id ? String(row.barber_id) : null,
          branchId: row.branch_id ? Number(row.branch_id) : null,
        };
      }
    }

    // 2. Перевіряємо верифіковану клієнтську сесію (підписана Telegram-кука або Google+Telegram привʼязка)
    const client = await getCurrentClient();
    if (!client) return null;

    // 2a. Якщо email клієнта привʼязаний до запису в staff (або власника)
    if (client.authType === 'telegram' && client.email) {
      if (isAdminEmail(client.email)) {
        return {
          email: client.email,
          name: client.name || null,
          role: 'owner',
          barberId: null,
          branchId: null,
          telegramId: client.telegramId,
        };
      }
      const { rows: staffRows } = await pool.query(
        `SELECT email, name, role, barber_id, branch_id, active FROM staff WHERE lower(email) = lower($1)`,
        [client.email]
      );
      const st = staffRows[0];
      if (st) {
        if (st.active === false) return null;
        return {
          email: st.email,
          name: st.name || client.name || null,
          role: isRole(st.role) ? st.role : 'master',
          barberId: st.barber_id ? String(st.barber_id) : null,
          branchId: st.branch_id ? Number(st.branch_id) : null,
          telegramId: client.telegramId,
        };
      }
    }

    // 2b. Автоматичне розпізнавання майстра за telegram_id або підтвердженим номером телефону
    const tgId = client.telegramId ? String(client.telegramId).trim() : '';
    const digits = normalizePhoneDigits(client.phone);
    const tail = digits.length >= 9 ? digits.slice(-9) : '';

    if (tgId || tail) {
      const { rows: barbers } = await pool.query(
        `SELECT id, name, branch_id, telegram_id
         FROM barbers
         WHERE ($1 <> '' AND trim(COALESCE(telegram_id, '')) = $1)
            OR ($2 <> '' AND length(regexp_replace(COALESCE(telegram_phone, ''), '\\D', '', 'g')) >= 9
                AND right(regexp_replace(COALESCE(telegram_phone, ''), '\\D', '', 'g'), 9) = $2)
         ORDER BY id ASC
         LIMIT 1`,
        [tgId, tail]
      );
      const barber = barbers[0];
      if (barber) {
        // Синхронізуємо telegram_id в картці майстра, якщо його там ще не було
        if (tgId && (!barber.telegram_id || String(barber.telegram_id).trim() === '')) {
          await pool
            .query(`UPDATE barbers SET telegram_id = $1 WHERE id = $2`, [tgId, barber.id])
            .catch(() => {});
        }
        return {
          email: client.email,
          name: barber.name || client.name || null,
          role: 'master',
          barberId: String(barber.id),
          branchId: barber.branch_id ? Number(barber.branch_id) : null,
          telegramId: tgId || null,
        };
      }
    }

    return null;
  } catch (err) {
    console.error('currentStaff error:', err);
    return null;
  }
}

/** Повертає контекст, якщо право є; інакше null — роут відповідає 401. */
export async function requirePerm(permission: Permission): Promise<StaffContext | null> {
  const staff = await currentStaff();
  if (!staff || !can(staff.role, permission)) return null;
  return staff;
}

/** Сумісність зі старими роутами: доступ рівня адміністратора. */
export async function requireAdmin(): Promise<string | null> {
  const staff = await currentStaff();
  if (!staff || (staff.role !== 'owner' && staff.role !== 'admin')) return null;
  return staff.email;
}

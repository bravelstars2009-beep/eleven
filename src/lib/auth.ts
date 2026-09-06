import { getServerSession } from 'next-auth/next';
import pool from './db';
import { ensureSchema } from './schema';
import { can, isRole, type Permission, type Role } from './roles';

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
}

/** Хто зараз у сесії та з якою роллю. null — якщо гість або доступ вимкнено. */
export async function currentStaff(): Promise<StaffContext | null> {
  const session = await getServerSession();
  const email = session?.user?.email;
  if (!email) return null;

  if (isAdminEmail(email)) {
    return { email, name: session?.user?.name || null, role: 'owner', barberId: null, branchId: null };
  }

  try {
    await ensureSchema();
    const { rows } = await pool.query(
      `SELECT email, name, role, barber_id, branch_id, active FROM staff WHERE lower(email) = lower($1)`,
      [email]
    );
    const row = rows[0];
    if (!row || row.active === false) return null;

    return {
      email: row.email,
      name: row.name || session?.user?.name || null,
      role: isRole(row.role) ? row.role : 'master',
      barberId: row.barber_id ? String(row.barber_id) : null,
      branchId: row.branch_id ? Number(row.branch_id) : null,
    };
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

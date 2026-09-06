import { getServerSession } from 'next-auth/next';

export const ADMIN_EMAILS = (process.env.ADMIN_EMAILS || 'vp4886408@gmail.com,eleven.barberwork@gmail.com')
  .split(',')
  .map((e) => e.trim().toLowerCase())
  .filter(Boolean);

export function isAdminEmail(email: string | null | undefined): boolean {
  return !!email && ADMIN_EMAILS.includes(email.toLowerCase());
}

/** Повертає email адміна або null, якщо сесія відсутня / не адмінська. */
export async function requireAdmin(): Promise<string | null> {
  const session = await getServerSession();
  const email = session?.user?.email || null;
  return isAdminEmail(email) ? email : null;
}

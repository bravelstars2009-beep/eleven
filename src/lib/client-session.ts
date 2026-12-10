import crypto from 'crypto';
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth/next';
import pool from './db';
import { getServerSecret, safeTokenEqual } from './secrets';

export const CLIENT_COOKIE_NAME = 'eleven_client';
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 90; // 90 днів на пристрої

export interface ClientSession {
  email: string;
  name: string;
  phone: string | null;
  telegramId: string | null;
  verified: boolean;
  authType: 'google' | 'telegram';
}

interface CookiePayload {
  email: string;
  name: string;
  phone: string | null;
  telegramId: string;
  exp: number;
}

async function signingSecret(): Promise<string> {
  const s =
    process.env.NEXTAUTH_SECRET ||
    (await getServerSecret('client_session_secret', 'CLIENT_SESSION_SECRET')) ||
    (await getServerSecret('telegram_webhook_secret', 'TELEGRAM_WEBHOOK_SECRET'));
  if (!s) throw new Error('Signing secret is not configured');
  return s;
}

function b64urlEncode(input: Buffer | string): string {
  return Buffer.from(input).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function b64urlDecode(input: string): string {
  const pad = '='.repeat((4 - (input.length % 4)) % 4);
  const b64 = (input + pad).replace(/-/g, '+').replace(/_/g, '/');
  return Buffer.from(b64, 'base64').toString('utf8');
}

export async function signClientToken(data: Omit<CookiePayload, 'exp'>): Promise<string> {
  const secret = await signingSecret();
  const payload: CookiePayload = {
    ...data,
    exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS,
  };
  const encoded = b64urlEncode(JSON.stringify(payload));
  const sig = b64urlEncode(crypto.createHmac('sha256', secret).update(encoded).digest());
  return `${encoded}.${sig}`;
}

export async function verifyClientToken(token: string | undefined | null): Promise<CookiePayload | null> {
  if (!token || !token.includes('.')) return null;
  const [encoded, sig] = token.split('.');
  if (!encoded || !sig) return null;

  try {
    const secret = await signingSecret();
    const expectedSig = b64urlEncode(crypto.createHmac('sha256', secret).update(encoded).digest());
    if (!safeTokenEqual(sig, expectedSig)) return null;

    const payload = JSON.parse(b64urlDecode(encoded)) as CookiePayload;
    if (!payload?.email || !payload?.telegramId || !payload?.exp) return null;
    if (payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

export async function setClientSessionCookie(
  res: NextResponse,
  data: { email: string; name: string; phone: string | null; telegramId: string }
): Promise<void> {
  const token = await signClientToken(data);
  res.cookies.set({
    name: CLIENT_COOKIE_NAME,
    value: token,
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: SESSION_TTL_SECONDS,
  });
}

export function clearClientSessionCookie(res: NextResponse): void {
  res.cookies.set({
    name: CLIENT_COOKIE_NAME,
    value: '',
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 0,
  });
}

/**
 * Поточний авторизований клієнт — підтримує і вхід через Google (NextAuth),
 * і швидкий вхід/підтвердження через Telegram (підписана HttpOnly кука на 90 днів).
 * УВАГА: права персоналу (/admin, /staff) читаються окремо в auth.ts лише з Google-сесії.
 */
export async function getCurrentClient(): Promise<ClientSession | null> {
  // 1. Спочатку перевіряємо Google-сесію (існуючі клієнти та персонал)
  try {
    const session = await getServerSession();
    const email = session?.user?.email;
    if (email) {
      const { rows } = await pool.query(
        `SELECT telegramId, phone FROM telegram_links WHERE lower(email) = lower($1) LIMIT 1`,
        [email]
      );
      const link = rows[0];
      return {
        email,
        name: String(session.user?.name || 'Клієнт').trim(),
        phone: link?.phone || null,
        telegramId: link?.telegramid ? String(link.telegramid) : null,
        verified: !!link,
        authType: 'google',
      };
    }
  } catch {
    // fallback to Telegram cookie
  }

  // 2. Підписана HttpOnly кука швидкого входу через Telegram
  try {
    const jar = await cookies();
    const raw = jar.get(CLIENT_COOKIE_NAME)?.value;
    const payload = await verifyClientToken(raw);
    if (!payload) return null;

    // Перевіряємо, що прив'язка все ще існує в telegram_links
    const { rows } = await pool.query(
      `SELECT email, telegramId, phone FROM telegram_links WHERE telegramId = $1 LIMIT 1`,
      [String(payload.telegramId)]
    );
    const link = rows[0];
    if (!link) return null;

    return {
      email: link.email,
      name: payload.name || 'Клієнт',
      phone: link.phone || payload.phone || null,
      telegramId: String(link.telegramid),
      verified: true,
      authType: 'telegram',
    };
  } catch {
    return null;
  }
}

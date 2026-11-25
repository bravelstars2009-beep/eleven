import crypto from 'crypto';
import pool from './db';

/**
 * Безпечне отримання серверних секретів без хардкоду в Git:
 * 1) Спершу читає process.env[envKey] (пріоритетний спосіб для Render / .env.local).
 * 2) Якщо змінна ще не задана в панелі Render — підхоплює з закритої таблиці server_secrets у БД.
 * Таблиця server_secrets НІКОЛИ не віддається в жодному API-ендпоінті.
 */

const cache = new Map<string, { value: string; expiresAt: number }>();
const TTL_MS = 60_000;

export async function getServerSecret(dbKey: string, envKey?: string): Promise<string | null> {
  if (envKey && process.env[envKey]?.trim()) {
    return process.env[envKey]!.trim();
  }

  const cached = cache.get(dbKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }

  try {
    const { rows } = await pool.query(`SELECT value FROM server_secrets WHERE key = $1`, [dbKey]);
    const val = rows[0]?.value ? String(rows[0].value).trim() : null;
    if (val) {
      cache.set(dbKey, { value: val, expiresAt: Date.now() + TTL_MS });
      return val;
    }
  } catch {
    // Таблиця ще не створена
  }
  return null;
}

/** Порівняння секретів за сталий час (захист від timing-атак). */
export function safeTokenEqual(provided: string | null | undefined, expected: string | null | undefined): boolean {
  if (!provided || !expected) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

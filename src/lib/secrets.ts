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

/** Зберігає серверний секрет у закритій таблиці server_secrets і оновлює кеш. */
export async function setServerSecret(dbKey: string, value: string | null): Promise<void> {
  const clean = value ? value.trim() : '';
  if (!clean) {
    await pool.query(`DELETE FROM server_secrets WHERE key = $1`, [dbKey]);
    cache.delete(dbKey);
    return;
  }
  await pool.query(
    `INSERT INTO server_secrets (key, value, updated_at)
     VALUES ($1, $2, CURRENT_TIMESTAMP)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = CURRENT_TIMESTAMP`,
    [dbKey, clean]
  );
  cache.set(dbKey, { value: clean, expiresAt: Date.now() + TTL_MS });
}

/** Перевіряє наявність секрету без розкриття його значення. */
export async function getServerSecretStatus(
  dbKey: string,
  envKey?: string
): Promise<{ configured: boolean; source: 'env' | 'db' | 'none' }> {
  if (envKey && process.env[envKey]?.trim()) {
    return { configured: true, source: 'env' };
  }
  try {
    const { rows } = await pool.query(`SELECT 1 FROM server_secrets WHERE key = $1 AND value <> '' LIMIT 1`, [dbKey]);
    if (rows.length > 0) return { configured: true, source: 'db' };
  } catch {
    // Таблиця ще не створена
  }
  return { configured: false, source: 'none' };
}

/** Порівняння секретів за сталий час (захист від timing-атак). */
export function safeTokenEqual(provided: string | null | undefined, expected: string | null | undefined): boolean {
  if (!provided || !expected) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

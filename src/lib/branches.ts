import pool from './db';

/**
 * Філії.
 *
 * Прив'язка є там, де річ фізично існує в одному місці: майстер, каса,
 * склад. Візит успадковує філію від майстра. Клієнти, послуги, сертифікати
 * й абонементи спільні — людина стрижеться там, де їй зручно цього тижня,
 * і сертифікат має працювати в будь-якій точці.
 *
 * Салон з однією філією працює так, ніби їх немає: перша створюється сама,
 * перемикач у панелі з'являється лише з другої.
 */

export interface Branch {
  id: number;
  name: string;
  address: string;
  phone: string;
  mapLat: string;
  mapLng: string;
}

export async function listBranches(): Promise<Branch[]> {
  const { rows } = await pool.query(
    `SELECT id, name, address, phone, map_lat, map_lng
     FROM branches WHERE archived = false ORDER BY id ASC`
  );
  return rows.map((b) => ({
    id: Number(b.id),
    name: b.name,
    address: b.address || '',
    phone: b.phone || '',
    mapLat: b.map_lat || '',
    mapLng: b.map_lng || '',
  }));
}

/**
 * Яку філію показувати. Співробітник, прив'язаний до філії, бачить лише її —
 * навіть якщо підмінить параметр у браузері. Власник бачить усе або обрану.
 * null означає «усі філії».
 */
export function resolveBranch(requested: string | null, staffBranchId?: number | null): number | null {
  if (staffBranchId) return Number(staffBranchId);
  if (!requested || requested === 'all') return null;
  const id = Number(requested);
  return Number.isFinite(id) && id > 0 ? id : null;
}

/**
 * Умова для WHERE. Повертає готовий шматок SQL і сам додає параметр у масив,
 * щоб нумерація $N не розʼїжджалась між різними запитами.
 *
 *   const p: any[] = [from, to];
 *   const where = branchClause('b.branch_id', branchId, p);
 *   `... WHERE date >= $1 AND date <= $2${where}`
 */
export function branchClause(column: string, branchId: number | null, params: any[]): string {
  if (!branchId) return '';
  params.push(branchId);
  return ` AND ${column} = $${params.length}`;
}

/** Філія майстра — візит успадковує її при створенні. */
export async function branchOfBarber(barberId: string | number | null): Promise<number | null> {
  if (!barberId) return null;
  const { rows } = await pool.query(`SELECT branch_id FROM barbers WHERE id::text = $1`, [String(barberId)]);
  return rows[0]?.branch_id ? Number(rows[0].branch_id) : null;
}

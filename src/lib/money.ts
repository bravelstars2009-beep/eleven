/**
 * Гроші та зарплатні правила.
 * Ціни в базі зберігаються рядком ("1200 ГРН", "600-700 ГРН"), тож усе рахуємо
 * через parsePrice — він дістає число з будь-якого формату.
 */

export const GRADES = [
  { id: 'junior', label: 'Молодший майстер', rate: 35 },
  { id: 'barber', label: 'Барбер', rate: 40 },
  { id: 'top', label: 'Топ-барбер', rate: 45 },
  { id: 'ambassador', label: 'Амбасадор', rate: 50 },
] as const;

export type GradeId = (typeof GRADES)[number]['id'];

export function gradeLabel(id: string | null | undefined): string {
  return GRADES.find((g) => g.id === id)?.label || 'Молодший майстер';
}

export function gradeRate(id: string | null | undefined): number {
  return GRADES.find((g) => g.id === id)?.rate ?? 35;
}

/** "600-700 ГРН" → 600; "1 200 грн" → 1200; null → 0 */
export function parsePrice(raw: unknown): number {
  if (raw === null || raw === undefined) return 0;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : 0;
  const normalized = String(raw).replace(/ /g, ' ').replace(/(\d)\s+(\d)/g, '$1$2').replace(',', '.');
  const match = normalized.match(/\d+(\.\d+)?/);
  return match ? parseFloat(match[0]) : 0;
}

export function toNumber(raw: unknown, fallback = 0): number {
  const n = typeof raw === 'number' ? raw : parseFloat(String(raw ?? '').replace(',', '.'));
  return Number.isFinite(n) ? n : fallback;
}

export function formatUAH(value: unknown): string {
  const n = toNumber(value, 0);
  return `${n.toLocaleString('uk-UA', { maximumFractionDigits: 2 })} грн`;
}

export interface PayoutInput {
  /** Сума чека */
  revenue: number;
  /** Собівартість витрачених матеріалів */
  materialCost: number;
  /** Відсоток майстра */
  rate: number;
  /** Чи віднімати матеріали ДО нарахування відсотка */
  deductMaterials: boolean;
}

export interface PayoutResult {
  revenue: number;
  materialCost: number;
  /** База, від якої рахується відсоток */
  base: number;
  rate: number;
  /** Скільки отримує майстер */
  payout: number;
  /** Скільки лишається салону (після виплати і матеріалів) */
  salon: number;
}

/**
 * Правило як в Altegio: спершу з чека знімається собівартість витратників,
 * і вже від залишку рахується відсоток майстра.
 * Приклад: 1200 грн − 50 грн матеріалів = 1150 × 45% = 517.50 грн майстру.
 */
export function calcPayout({ revenue, materialCost, rate, deductMaterials }: PayoutInput): PayoutResult {
  const safeRevenue = Math.max(0, toNumber(revenue));
  const safeMaterials = Math.max(0, toNumber(materialCost));
  const base = deductMaterials ? Math.max(0, safeRevenue - safeMaterials) : safeRevenue;
  const payout = round2((base * Math.max(0, toNumber(rate))) / 100);
  return {
    revenue: round2(safeRevenue),
    materialCost: round2(safeMaterials),
    base: round2(base),
    rate: toNumber(rate),
    payout,
    salon: round2(safeRevenue - safeMaterials - payout),
  };
}

export function round2(n: number): number {
  return Math.round((toNumber(n) + Number.EPSILON) * 100) / 100;
}

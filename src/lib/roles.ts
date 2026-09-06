/**
 * Ролі та права доступу.
 *
 * owner   — власник: бачить і робить усе, включно з керуванням доступами
 * admin   — адміністратор: усе, крім видачі ролей
 * manager — адміністратор залу: журнал, клієнти, склад, відгуки; без зарплат
 * master  — майстер: тільки свій кабінет (свій графік, свої гроші, свої відгуки)
 */

export const ROLES = [
  { id: 'owner', label: 'Власник', hint: 'Повний доступ, включно з ролями та зарплатами' },
  { id: 'admin', label: 'Адміністратор', hint: 'Усе, крім видачі доступів іншим' },
  { id: 'manager', label: 'Адміністратор залу', hint: 'Записи, клієнти, склад і відгуки. Без зарплат' },
  { id: 'master', label: 'Майстер', hint: 'Лише власний кабінет: графік, свої гроші, свої відгуки' },
] as const;

export type Role = (typeof ROLES)[number]['id'];

export const PERMISSIONS = [
  'bookings.view.all',
  'bookings.view.own',
  'bookings.manage',
  'clients.view',
  'clients.edit',
  'payroll.view.all',
  'payroll.view.own',
  'payroll.manage',
  'inventory.view',
  'inventory.manage',
  'finance.view',
  'finance.manage',
  'catalog.manage',
  'settings.manage',
  'reviews.view.all',
  'reviews.view.own',
  'staff.manage',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

const MATRIX: Record<Role, Permission[]> = {
  owner: [...PERMISSIONS],
  admin: PERMISSIONS.filter((p) => p !== 'staff.manage') as Permission[],
  manager: [
    'bookings.view.all',
    'bookings.manage',
    'clients.view',
    'clients.edit',
    'inventory.view',
    'inventory.manage',
    // Адміністратор залу веде касу: приймає оплату і закриває зміну,
    // але зарплатних цифр не бачить
    'finance.view',
    'finance.manage',
    'reviews.view.all',
  ],
  master: ['bookings.view.own', 'payroll.view.own', 'reviews.view.own'],
};

export function can(role: Role | null | undefined, permission: Permission): boolean {
  if (!role) return false;
  return (MATRIX[role] || []).includes(permission);
}

export function roleLabel(role: string | null | undefined): string {
  return ROLES.find((r) => r.id === role)?.label || 'Майстер';
}

export function isRole(value: unknown): value is Role {
  return ROLES.some((r) => r.id === value);
}

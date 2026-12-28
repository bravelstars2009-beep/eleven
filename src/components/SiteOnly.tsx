"use client";
import { usePathname } from 'next/navigation';

/**
 * Шапка й підвал сайту не потрібні в робочих кабінетах:
 * там власний каркас із лівим меню на всю висоту екрана.
 * Віджет теж без них — він живе всередині чужого сайту.
 */
const WORKSPACE_ROUTES = ['/admin', '/staff', '/ai', '/widget'];

export function SiteOnly({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() || '';
  if (WORKSPACE_ROUTES.some((route) => pathname === route || pathname.startsWith(`${route}/`))) {
    return null;
  }
  return <>{children}</>;
}

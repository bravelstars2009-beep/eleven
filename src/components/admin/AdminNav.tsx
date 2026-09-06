"use client";
import type { ReactNode } from 'react';
import Link from 'next/link';
import { IconClose } from '@/components/Icons';

export interface NavItem {
  id: string;
  label: string;
  icon: ReactNode;
  perm: string;
  count?: number;
  /** Помаранчева крапка — щось потребує уваги */
  alert?: boolean;
}

export interface NavGroup {
  label: string;
  items: NavItem[];
}

/**
 * Ліве меню панелі. Групи відповідають тому, як влаштований день у салоні:
 * спочатку робота, далі гроші, потім те, що налаштовують раз і надовго.
 */
export function AdminNav({
  groups,
  active,
  onSelect,
  collapsed,
  onToggleCollapse,
  onClose,
  user,
}: {
  groups: NavGroup[];
  active: string;
  onSelect: (id: string) => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
  onClose: () => void;
  user: { email: string; roleLabel: string };
}) {
  const initials = user.email.slice(0, 2);

  return (
    <nav className="admin-nav" aria-label="Розділи панелі">
      <div className="admin-nav-head">
        <Link href="/" className="admin-nav-mark" title="На сайт">
          E
        </Link>
        <div className="admin-nav-brand">Eleven</div>
        <button className="admin-nav-collapse" onClick={onToggleCollapse} title="Згорнути меню" aria-label="Згорнути меню">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <rect x="3" y="4" width="18" height="16" rx="2" />
            <path d="M9 4v16" />
          </svg>
        </button>
        <button
          className="admin-nav-collapse admin-nav-close"
          onClick={onClose}
          aria-label="Закрити меню"
          style={{ display: 'none' }}
        >
          <IconClose size={16} />
        </button>
      </div>

      <div className="admin-nav-scroll">
        {groups.map((group) => (
          <div className="admin-nav-group" key={group.label}>
            <div className="admin-nav-label">{group.label}</div>
            {group.items.map((item) => (
              <button
                key={item.id}
                className={`admin-nav-item ${active === item.id ? 'active' : ''}`}
                onClick={() => onSelect(item.id)}
                title={collapsed ? item.label : undefined}
              >
                {item.icon}
                <span className="admin-nav-text">{item.label}</span>
                {item.alert && <span className="admin-nav-dot" title="Потребує уваги" />}
                {item.count !== undefined && item.count > 0 && (
                  <span className="admin-nav-count">{item.count}</span>
                )}
              </button>
            ))}
          </div>
        ))}
      </div>

      <div className="admin-nav-foot">
        <div className="admin-nav-user" title={user.email}>
          <div className="admin-nav-avatar">{initials}</div>
          <div style={{ minWidth: 0 }}>
            <div className="admin-nav-user-name">{user.email}</div>
            <div className="admin-nav-user-role">{user.roleLabel}</div>
          </div>
        </div>
      </div>
    </nav>
  );
}

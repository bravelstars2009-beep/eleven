"use client";

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useSession } from 'next-auth/react';
import { useRouter } from 'next/navigation';
import { AiChatTab } from '@/components/admin/AiChatTab';
import { IconAlert, IconGrid, IconSettings, IconSparkles } from '@/components/Icons';

interface StaffSession {
  signedIn?: boolean;
  name?: string;
  role?: string;
  roleLabel?: string;
  permissions?: string[];
}

const ADMIN_PERMS = ['bookings.view.all', 'clients.view', 'payroll.view.all', 'finance.view', 'inventory.view'];

export default function StandaloneAiPage() {
  const { status } = useSession();
  const router = useRouter();
  const [me, setMe] = useState<StaffSession | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (status === 'loading') return;
    let cancelled = false;
    fetch('/api/staff/session', { cache: 'no-store' })
      .then((r) => r.json())
      .then((data) => {
        if (!cancelled) setMe(data);
      })
      .catch(() => {
        if (!cancelled) setMe(null);
      })
      .finally(() => {
        if (!cancelled) setLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [status]);

  const perms = me?.permissions || [];
  const isStaff = Boolean(me?.signedIn && perms.length > 0);
  const canOpenAdmin = perms.some((p) => ADMIN_PERMS.includes(p));
  const canSettings = perms.includes('settings.manage');

  if (status === 'loading' || !loaded) {
    return (
      <div className="ai-page-loading">
        <div className="ai-spark-badge" aria-hidden="true">
          <IconSparkles size={16} />
        </div>
        <span>Завантаження Eleven AI…</span>
      </div>
    );
  }

  if (!isStaff) {
    return (
      <main className="ai-page-denied">
        <div className="card" style={{ maxWidth: 480, width: '100%' }}>
          <div className="card-title">
            <IconAlert size={16} /> Доступ лише для команди Eleven
          </div>
          <p className="card-hint">
            Увійдіть на сайті через Telegram або Google акаунтом майстра чи адміністратора, щоб користуватися Eleven AI.
          </p>
          <div style={{ display: 'flex', gap: 10, marginTop: 18, flexWrap: 'wrap' }}>
            <Link href="/">
              <button type="button" className="header-btn primary">На головну</button>
            </Link>
            <Link href="/profile">
              <button type="button" className="header-btn">Профіль</button>
            </Link>
          </div>
        </div>
      </main>
    );
  }

  return (
    <div className="ai-standalone-page">
      <header className="ai-standalone-bar">
        <div className="ai-standalone-left">
          <Link href="/" className="ai-back-link" aria-label="Повернутися на головну">
            ← На сайт
          </Link>
          <div className="ai-standalone-brand">
            <span className="ai-spark-badge" aria-hidden="true">
              <IconSparkles size={14} />
            </span>
            <div className="ai-standalone-brand-text">
              <span className="ai-standalone-name">Eleven AI</span>
              {me?.roleLabel && <span className="ai-standalone-role">{me.roleLabel}</span>}
            </div>
          </div>
        </div>

        <nav className="ai-standalone-actions" aria-label="Швидкий перехід">
          <Link href={canOpenAdmin ? '/admin' : '/staff'} className="ai-nav-pill">
            <IconGrid size={13} />
            <span>{canOpenAdmin ? 'Панель' : 'Кабінет'}</span>
          </Link>
          {canSettings && (
            <Link
              href="/admin?tab=settings"
              className="ai-nav-pill icon-only"
              aria-label="Налаштування Eleven AI"
              title="Налаштування"
            >
              <IconSettings size={14} />
            </Link>
          )}
        </nav>
      </header>

      <main className="ai-standalone-body">
        <AiChatTab
          standalone
          onOpenSettings={canSettings ? () => router.push('/admin?tab=settings') : undefined}
        />
      </main>
    </div>
  );
}

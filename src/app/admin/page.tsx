"use client";
import { useSession } from 'next-auth/react';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';

import { AdminNav, type NavGroup } from '@/components/admin/AdminNav';
import { DashboardTab } from '@/components/admin/DashboardTab';
import { CalendarTab } from '@/components/admin/CalendarTab';
import { BookingsTab } from '@/components/admin/BookingsTab';
import { ClientsTab } from '@/components/admin/ClientsTab';
import { PayrollTab } from '@/components/admin/PayrollTab';
import { FinanceTab } from '@/components/admin/FinanceTab';
import { InventoryTab } from '@/components/admin/InventoryTab';
import { SalesTab } from '@/components/admin/SalesTab';
import { LoyaltyTab } from '@/components/admin/LoyaltyTab';
import { AnalyticsTab } from '@/components/admin/AnalyticsTab';
import { ReviewsTab } from '@/components/admin/ReviewsTab';
import { BarbersTab } from '@/components/admin/BarbersTab';
import { ScheduleTab } from '@/components/admin/ScheduleTab';
import { ServicesTab } from '@/components/admin/ServicesTab';
import { GalleryTab } from '@/components/admin/GalleryTab';
import { SettingsTab } from '@/components/admin/SettingsTab';
import { StaffTab } from '@/components/admin/StaffTab';
import { BranchesTab } from '@/components/admin/BranchesTab';
import { AiChatTab } from '@/components/admin/AiChatTab';
import {
  IconGrid, IconCoins, IconCalendar, IconUsers, IconWallet, IconBox, IconStar,
  IconScissors, IconTag, IconImage, IconSettings, IconClose, IconBell,
  IconAlert, IconRefresh, IconChart, IconMap, IconSparkles,
} from '@/components/Icons';

const DEFAULT_SETTINGS = {
  phone: '', email: '', address: '', time_slots: '', days_off: '',
  admin_push_filter: 'all', hero_title: '', hero_description: '',
  map_lat: '', map_lng: '', map_url: '', payroll_reminder_day: '',
  festive_theme: 'new_year',
};

/** Заголовок і підзаголовок для кожного розділу — щоб було зрозуміло, де ти. */
const PAGES: Record<string, { title: string; subtitle: string }> = {
  dashboard: { title: 'Огляд', subtitle: 'Що відбувається сьогодні' },
  ai: { title: 'ШІ-Асистент', subtitle: 'Автономне керування салоном з історією діалогів' },
  calendar: { title: 'Календар', subtitle: 'Закриття годин на конкретну дату та записи по телефону' },
  bookings: { title: 'Журнал записів', subtitle: 'Проведення візитів, статуси, історія' },
  clients: { title: 'Клієнти', subtitle: 'Картки, мітки, формули та історія візитів' },
  payroll: { title: 'Зарплата', subtitle: 'Оклад, відсоток, премії та виплати' },
  finance: { title: 'Каса', subtitle: 'Зміни, операції, інкасація та звіт' },
  inventory: { title: 'Склад', subtitle: 'Залишки, технологічні карти й рух товару' },
  sales: { title: 'Продажі', subtitle: 'Товар клієнтам: списання зі складу і гроші в касу' },
  loyalty: { title: 'Лояльність', subtitle: 'Депозити, сертифікати, абонементи та знижки' },
  analytics: { title: 'Аналітика', subtitle: 'Що приносить гроші, а що ні' },
  reviews: { title: 'Відгуки', subtitle: 'Оцінки клієнтів і рейтинг майстрів' },
  barbers: { title: 'Майстри', subtitle: 'Грейди, ставки та загальний графік' },
  schedule: { title: 'Табель', subtitle: 'Графік змін по днях — його читає форма запису' },
  services: { title: 'Прайс', subtitle: 'Послуги, ціни й тривалість' },
  gallery: { title: 'Галерея', subtitle: 'Фото та відео на сайті' },
  branches: { title: 'Філії', subtitle: 'Точки салону: майстри, каси й склад кожної' },
  staff: { title: 'Доступи', subtitle: 'Хто що бачить у панелі' },
  settings: { title: 'Налаштування', subtitle: 'Контакти, графік, сповіщення' },
};

export default function AdminPage() {
  const { status } = useSession();

  const [me, setMe] = useState<any>(null);
  const [meLoaded, setMeLoaded] = useState(false);

  const [tab, setTab] = useState('dashboard');
  const [collapsed, setCollapsed] = useState(false);
  const [navOpen, setNavOpen] = useState(false);

  const [settings, setSettings] = useState({ ...DEFAULT_SETTINGS });
  const [barbers, setBarbers] = useState<any[]>([]);
  const [services, setServices] = useState<any[]>([]);
  const [gallery, setGallery] = useState<any[]>([]);
  const [bookings, setBookings] = useState<any[]>([]);
  const [pendingClosure, setPendingClosure] = useState(0);
  const [savingSettings, setSavingSettings] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  /** Обрана філія. 'all' — усі. Прив'язаний співробітник перемикача не бачить. */
  const [branch, setBranch] = useState('all');
  const [branchInfo, setBranchInfo] = useState<{ branches: any[]; multi: boolean; lockedTo: number | null }>({
    branches: [],
    multi: false,
    lockedTo: null,
  });

  const [soundEnabled, setSoundEnabled] = useState(true);
  const lastBookingId = useRef(0);
  const seeded = useRef(false);

  const allow = useCallback(
    (perm: string) => perm === '*' || (Array.isArray(me?.permissions) && me.permissions.includes(perm)),
    [me]
  );

  const showToast = (text: string) => {
    setToast(text);
    setTimeout(() => setToast(null), 6000);
  };

  const playChime = () => {
    try {
      const ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(587.33, ctx.currentTime);
      osc.frequency.setValueAtTime(880, ctx.currentTime + 0.15);
      gain.gain.setValueAtTime(0.25, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.6);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.6);
    } catch {
      /* звук не критичний */
    }
  };

  useEffect(() => {
    if (status === 'loading') return;
    fetch('/api/staff/session', { cache: 'no-store' })
      .then((r) => r.json())
      .then(setMe)
      .catch(() => setMe(null))
      .finally(() => setMeLoaded(true));

    const savedCollapse = localStorage.getItem('admin_nav_collapsed');
    if (savedCollapse) setCollapsed(savedCollapse === 'true');
    const savedSound = localStorage.getItem('admin_sound_enabled');
    if (savedSound !== null) setSoundEnabled(savedSound === 'true');
    const urlTab = new URLSearchParams(window.location.search).get('tab');
    if (urlTab && PAGES[urlTab]) setTab(urlTab);
  }, [status]);

  const loadBookings = useCallback(async () => {
    if (!allow('bookings.view.all')) return;
    try {
      const res = await fetch(`/api/admin/bookings?branchId=${branch}`);
      if (!res.ok) return;
      const data = await res.json();
      const list = data.bookings || [];
      setPendingClosure(data.pendingClosure || 0);

      const maxId = list.reduce((m: number, x: any) => Math.max(m, Number(x.id) || 0), 0);
      if (seeded.current && maxId > lastBookingId.current) {
        const fresh = list.find((x: any) => Number(x.id) === maxId);
        if (fresh) {
          if (soundEnabled) playChime();
          showToast(`Новий запис: ${fresh.customername} — ${fresh.date} о ${fresh.timeslot}`);
        }
      }
      if (maxId > lastBookingId.current) lastBookingId.current = maxId;
      seeded.current = true;
      setBookings(list);
    } catch {
      /* мережа може блимати */
    }
  }, [soundEnabled, allow, branch]);

  const loadCatalog = useCallback(() => {
    fetch('/api/admin/barbers').then((r) => r.json()).then((d) => setBarbers(d.barbers || [])).catch(() => {});
    fetch('/api/admin/services').then((r) => r.json()).then((d) => setServices(d.services || [])).catch(() => {});
    fetch('/api/gallery').then((r) => r.json()).then((d) => setGallery(d.gallery || [])).catch(() => {});
  }, []);

  useEffect(() => {
    if (!me?.signedIn) return;
    fetch('/api/admin/settings').then((r) => r.json()).then((d) => setSettings({ ...DEFAULT_SETTINGS, ...d })).catch(() => {});
    fetch('/api/admin/branches')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!d) return;
        setBranchInfo({ branches: d.branches || [], multi: !!d.multi, lockedTo: d.lockedTo ?? null });
        const saved = localStorage.getItem('admin_branch');
        if (saved && (d.branches || []).some((b: any) => String(b.id) === saved)) setBranch(saved);
      })
      .catch(() => {});
    loadCatalog();
    loadBookings();
  }, [me, loadCatalog, loadBookings]);

  useEffect(() => {
    if (!allow('bookings.view.all')) return;
    const timer = setInterval(loadBookings, 15000);
    return () => clearInterval(timer);
  }, [allow, loadBookings]);

  const saveSettings = async () => {
    setSavingSettings(true);
    await fetch('/api/admin/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(settings),
    });
    setSavingSettings(false);
    showToast('Налаштування збережено');
  };

  const toggleCollapse = () => {
    setCollapsed((v) => {
      localStorage.setItem('admin_nav_collapsed', String(!v));
      return !v;
    });
  };

  if (status === 'loading' || !meLoaded) {
    return <div style={{ paddingTop: 180, textAlign: 'center', color: 'var(--ink-soft)' }}>Завантаження…</div>;
  }

  const WORKSPACE = ['bookings.view.all', 'clients.view', 'payroll.view.all', 'finance.view', 'inventory.view'];

  if (!me?.signedIn || !WORKSPACE.some(allow)) {
    return (
      <main>
        <div className="container admin-shell" style={{ maxWidth: 560, paddingTop: 140 }}>
          <h1 className="page-title" style={{ fontSize: 28 }}>Недостатньо прав</h1>
          <div className="card" style={{ marginTop: 20 }}>
            <div className="card-title">
              <IconAlert size={16} /> Панель керування закрита для вашої ролі
            </div>
            <p className="card-hint">
              {me?.signedIn
                ? `Ваша роль — ${me.roleLabel}. Особистий графік, гроші та відгуки доступні в кабінеті співробітника.`
                : 'Увійдіть акаунтом, якому власник відкрив доступ.'}
            </p>
            <div style={{ display: 'flex', gap: 10, marginTop: 18, flexWrap: 'wrap' }}>
              <Link href="/staff"><button className="header-btn primary">Мій кабінет</button></Link>
              <Link href="/"><button className="header-btn">На головну</button></Link>
            </div>
          </div>
        </div>
      </main>
    );
  }

  const upcoming = bookings.filter((x) => x.status === 'active').length;

  const GROUPS: NavGroup[] = [
    {
      label: 'Робота',
      items: [
        { id: 'dashboard', label: 'Огляд', icon: <IconGrid size={17} />, perm: '*' },
        { id: 'ai', label: 'ШІ-Асистент', icon: <IconSparkles size={17} />, perm: '*' },
        { id: 'calendar', label: 'Календар', icon: <IconCalendar size={17} />, perm: 'bookings.view.all' },
        { id: 'bookings', label: 'Журнал', icon: <IconCalendar size={17} />, perm: 'bookings.view.all', count: upcoming, alert: pendingClosure > 0 },
        { id: 'analytics', label: 'Аналітика', icon: <IconChart size={17} />, perm: 'finance.view' },
        { id: 'clients', label: 'Клієнти', icon: <IconUsers size={17} />, perm: 'clients.view' },
      ],
    },
    {
      label: 'Гроші',
      items: [
        { id: 'finance', label: 'Каса', icon: <IconWallet size={17} />, perm: 'finance.view' },
        { id: 'sales', label: 'Продажі', icon: <IconTag size={17} />, perm: 'inventory.view' },
        { id: 'loyalty', label: 'Лояльність', icon: <IconStar size={17} />, perm: 'clients.view' },
        { id: 'payroll', label: 'Зарплата', icon: <IconCoins size={17} />, perm: 'payroll.view.all' },
        { id: 'reviews', label: 'Відгуки', icon: <IconStar size={17} />, perm: 'reviews.view.all' },
      ],
    },
    {
      label: 'Салон',
      items: [
        { id: 'barbers', label: 'Майстри', icon: <IconScissors size={17} />, perm: 'catalog.manage', count: barbers.length },
        { id: 'schedule', label: 'Табель', icon: <IconCalendar size={17} />, perm: 'catalog.manage' },
        { id: 'services', label: 'Прайс', icon: <IconTag size={17} />, perm: 'catalog.manage', count: services.length },
        { id: 'inventory', label: 'Склад', icon: <IconBox size={17} />, perm: 'inventory.view' },
        { id: 'gallery', label: 'Галерея', icon: <IconImage size={17} />, perm: 'catalog.manage', count: gallery.length },
      ],
    },
    {
      label: 'Система',
      items: [
        { id: 'branches', label: 'Філії', icon: <IconMap size={17} />, perm: 'catalog.manage' },
        { id: 'staff', label: 'Доступи', icon: <IconUsers size={17} />, perm: 'staff.manage' },
        { id: 'settings', label: 'Налаштування', icon: <IconSettings size={17} />, perm: 'settings.manage' },
      ],
    },
  ];

  const groups = GROUPS.map((g) => ({ ...g, items: g.items.filter((i) => allow(i.perm)) })).filter(
    (g) => g.items.length > 0
  );

  const available = groups.flatMap((g) => g.items.map((i) => i.id));
  const activeTab = available.includes(tab) ? tab : available[0];
  const page = PAGES[activeTab] || PAGES.dashboard;

  const go = (id: string) => {
    setTab(id);
    setNavOpen(false);
  };

  const content: Record<string, ReactNode> = {
    dashboard: <DashboardTab onNavigate={go} branch={branch} />,
    ai: (
      <AiChatTab
        onMutated={() => {
          loadCatalog();
          loadBookings();
        }}
        onOpenSettings={allow('settings.manage') ? () => go('settings') : undefined}
      />
    ),
    calendar: <CalendarTab onBookingChanged={loadBookings} />,
    bookings: <BookingsTab bookings={bookings} barbers={barbers} pendingClosure={pendingClosure} onRefresh={loadBookings} />,
    clients: <ClientsTab barbers={barbers} />,
    payroll: <PayrollTab barbers={barbers} branch={branch} />,
    finance: <FinanceTab barbers={barbers} branch={branch} />,
    inventory: <InventoryTab services={services} branch={branch} />,
    sales: <SalesTab barbers={barbers} />,
    loyalty: <LoyaltyTab services={services} />,
    analytics: <AnalyticsTab branch={branch} />,
    reviews: <ReviewsTab />,
    barbers: <BarbersTab barbers={barbers} setBarbers={setBarbers} onSaved={loadCatalog} />,
    schedule: <ScheduleTab />,
    services: <ServicesTab services={services} setServices={setServices} barbers={barbers} onSaved={loadCatalog} />,
    gallery: <GalleryTab gallery={gallery} onChanged={loadCatalog} />,
    branches: <BranchesTab />,
    staff: <StaffTab barbers={barbers} />,
    settings: (
      <SettingsTab
        settings={settings}
        setSettings={setSettings}
        barbers={barbers}
        onSave={saveSettings}
        saving={savingSettings}
      />
    ),
  };

  return (
    <div className={`admin-layout ${collapsed ? 'collapsed' : ''} ${navOpen ? 'nav-open' : ''}`}>
      {toast && (
        <div className="toast">
          <span style={{ color: 'var(--accent)' }}><IconBell size={16} /></span>
          <span style={{ flex: 1 }}>{toast}</span>
          <button onClick={() => setToast(null)} aria-label="Закрити"><IconClose size={15} /></button>
        </div>
      )}

      <AdminNav
        groups={groups}
        active={activeTab}
        onSelect={go}
        collapsed={collapsed}
        onToggleCollapse={toggleCollapse}
        onClose={() => setNavOpen(false)}
        user={{ email: me.email, roleLabel: me.roleLabel }}
      />

      <div className="admin-main">
        <header className="page-header">
          <button className="admin-menu-toggle" onClick={() => setNavOpen(true)} aria-label="Меню">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round">
              <path d="M4 7h16M4 12h16M4 17h16" />
            </svg>
          </button>

          <div className="page-header-titles">
            <h1 className="page-title">{page.title}</h1>
            <div className="page-subtitle">{page.subtitle}</div>
          </div>

          <div className="page-header-actions">
            {branchInfo.multi && !branchInfo.lockedTo && (
              <select
                className="header-select"
                value={branch}
                onChange={(e) => {
                  setBranch(e.target.value);
                  localStorage.setItem('admin_branch', e.target.value);
                }}
                title="Філія"
              >
                <option value="all">Усі філії</option>
                {branchInfo.branches.map((b: any) => (
                  <option key={b.id} value={String(b.id)}>
                    {b.name}
                  </option>
                ))}
              </select>
            )}
            {allow('bookings.view.all') && (
              <>
                <button
                  className="header-btn"
                  onClick={() => {
                    const next = !soundEnabled;
                    setSoundEnabled(next);
                    localStorage.setItem('admin_sound_enabled', String(next));
                  }}
                  title={soundEnabled ? 'Звук нових записів увімкнено' : 'Звук вимкнено'}
                >
                  <IconBell size={15} />
                  <span className="hide-on-mobile">{soundEnabled ? 'Звук увімк.' : 'Звук вимк.'}</span>
                </button>
                <button className="header-btn" onClick={loadBookings} title="Оновити дані">
                  <IconRefresh size={15} />
                </button>
              </>
            )}
            <Link href="/" className="header-btn" style={{ textDecoration: 'none' }} title="Відкрити сайт">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
                <path d="M15 3h6v6M10 14 21 3" />
              </svg>
              <span className="hide-on-mobile">На сайт</span>
            </Link>
          </div>
        </header>

        <div className="admin-body">{content[activeTab]}</div>
      </div>
    </div>
  );
}

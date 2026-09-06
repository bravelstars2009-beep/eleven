"use client";
import { useSession } from 'next-auth/react';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';

import { BookingsTab } from '@/components/admin/BookingsTab';
import { ClientsTab } from '@/components/admin/ClientsTab';
import { PayrollTab } from '@/components/admin/PayrollTab';
import { InventoryTab } from '@/components/admin/InventoryTab';
import { ReviewsTab } from '@/components/admin/ReviewsTab';
import { BarbersTab } from '@/components/admin/BarbersTab';
import { ServicesTab } from '@/components/admin/ServicesTab';
import { GalleryTab } from '@/components/admin/GalleryTab';
import { SettingsTab } from '@/components/admin/SettingsTab';
import { StaffTab } from '@/components/admin/StaffTab';
import { FinanceTab } from '@/components/admin/FinanceTab';
import {
  IconCalendar,
  IconUsers,
  IconWallet,
  IconBox,
  IconStar,
  IconScissors,
  IconTag,
  IconImage,
  IconSettings,
  IconClose,
  IconBell,
  IconAlert,
} from '@/components/Icons';

type TabId =
  | 'bookings' | 'clients' | 'payroll' | 'finance' | 'inventory' | 'reviews'
  | 'barbers' | 'services' | 'gallery' | 'staff' | 'settings';

const DEFAULT_SETTINGS = {
  phone: '', email: '', address: '', time_slots: '', days_off: '',
  admin_push_filter: 'all', hero_title: '', hero_description: '',
  map_lat: '', map_lng: '', map_url: '',
};

export default function AdminPage() {
  const { status } = useSession();

  const [me, setMe] = useState<any>(null);
  const [meLoaded, setMeLoaded] = useState(false);

  const [tab, setTab] = useState<TabId>('bookings');
  const [settings, setSettings] = useState({ ...DEFAULT_SETTINGS });
  const [barbers, setBarbers] = useState<any[]>([]);
  const [services, setServices] = useState<any[]>([]);
  const [gallery, setGallery] = useState<any[]>([]);
  const [bookings, setBookings] = useState<any[]>([]);
  const [pendingClosure, setPendingClosure] = useState(0);
  const [savingSettings, setSavingSettings] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const [soundEnabled, setSoundEnabled] = useState(true);
  const lastBookingId = useRef(0);
  const seeded = useRef(false);

  const allow = useCallback(
    (perm: string) => Array.isArray(me?.permissions) && me.permissions.includes(perm),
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

  // Хто зайшов і що йому дозволено
  useEffect(() => {
    if (status !== 'authenticated') {
      if (status === 'unauthenticated') setMeLoaded(true);
      return;
    }
    fetch('/api/staff/session')
      .then((r) => r.json())
      .then((data) => {
        setMe(data);
        const first: TabId | null =
          data.permissions?.includes('bookings.view.all') ? 'bookings'
          : data.permissions?.includes('clients.view') ? 'clients'
          : data.permissions?.includes('payroll.view.all') ? 'payroll'
          : data.permissions?.includes('finance.view') ? 'finance'
          : data.permissions?.includes('inventory.view') ? 'inventory'
          : null;
        if (first) setTab(first);
      })
      .catch(() => setMe(null))
      .finally(() => setMeLoaded(true));
  }, [status]);

  const loadBookings = useCallback(async () => {
    if (!allow('bookings.view.all')) return;
    try {
      const res = await fetch('/api/admin/bookings');
      if (!res.ok) return;
      const data = await res.json();
      const list = data.bookings || [];
      setPendingClosure(data.pendingClosure || 0);

      const maxId = list.reduce((m: number, b: any) => Math.max(m, Number(b.id) || 0), 0);
      if (seeded.current && maxId > lastBookingId.current) {
        const fresh = list.find((b: any) => Number(b.id) === maxId);
        if (fresh) {
          if (soundEnabled) playChime();
          showToast(`Новий запис: ${fresh.customername} — ${fresh.date} о ${fresh.timeslot}`);
        }
      }
      if (maxId > lastBookingId.current) lastBookingId.current = maxId;
      seeded.current = true;
      setBookings(list);
    } catch {
      /* мережа може блимати — чекаємо наступний цикл */
    }
  }, [soundEnabled, allow]);

  const loadCatalog = useCallback(() => {
    fetch('/api/admin/barbers').then((r) => r.json()).then((d) => setBarbers(d.barbers || [])).catch(() => {});
    fetch('/api/admin/services').then((r) => r.json()).then((d) => setServices(d.services || [])).catch(() => {});
    fetch('/api/gallery').then((r) => r.json()).then((d) => setGallery(d.gallery || [])).catch(() => {});
  }, []);

  useEffect(() => {
    if (!me?.signedIn) return;
    fetch('/api/admin/settings').then((r) => r.json()).then((d) => setSettings({ ...DEFAULT_SETTINGS, ...d })).catch(() => {});
    loadCatalog();
    loadBookings();

    const saved = localStorage.getItem('admin_sound_enabled');
    if (saved !== null) setSoundEnabled(saved === 'true');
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

  if (status === 'loading' || !meLoaded) {
    return <div style={{ paddingTop: 180, textAlign: 'center', color: 'var(--ink-soft)' }}>Завантаження…</div>;
  }

  // Майстер сюди не заходить — у нього власний кабінет
  if (!me?.signedIn || ![ 'bookings.view.all', 'clients.view', 'payroll.view.all', 'finance.view', 'inventory.view' ].some(allow)) {
    return (
      <main>
        <div className="container admin-shell" style={{ maxWidth: 560 }}>
          <h1 className="admin-title">Недостатньо прав</h1>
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
              <Link href="/staff"><button className="btn-primary" style={{ width: 'auto', padding: '12px 24px' }}>Мій кабінет</button></Link>
              <Link href="/"><button className="mini-btn">На головну</button></Link>
            </div>
          </div>
        </div>
      </main>
    );
  }

  const upcoming = bookings.filter((b) => b.status === 'active').length;

  const ALL_TABS: { id: TabId; label: string; icon: ReactNode; count?: number; perm: string }[] = [
    { id: 'bookings', label: 'Журнал', icon: <IconCalendar size={15} />, count: bookings.length, perm: 'bookings.view.all' },
    { id: 'clients', label: 'Клієнти', icon: <IconUsers size={15} />, perm: 'clients.view' },
    { id: 'payroll', label: 'Зарплата', icon: <IconWallet size={15} />, perm: 'payroll.view.all' },
    { id: 'finance', label: 'Каса', icon: <IconWallet size={15} />, perm: 'finance.view' },
    { id: 'inventory', label: 'Склад', icon: <IconBox size={15} />, perm: 'inventory.view' },
    { id: 'reviews', label: 'Відгуки', icon: <IconStar size={15} />, perm: 'reviews.view.all' },
    { id: 'barbers', label: 'Майстри', icon: <IconScissors size={15} />, count: barbers.length, perm: 'catalog.manage' },
    { id: 'services', label: 'Прайс', icon: <IconTag size={15} />, count: services.length, perm: 'catalog.manage' },
    { id: 'gallery', label: 'Галерея', icon: <IconImage size={15} />, count: gallery.length, perm: 'catalog.manage' },
    { id: 'staff', label: 'Доступи', icon: <IconUsers size={15} />, perm: 'staff.manage' },
    { id: 'settings', label: 'Налаштування', icon: <IconSettings size={15} />, perm: 'settings.manage' },
  ];

  const tabs = ALL_TABS.filter((t) => allow(t.perm));
  const activeTab = tabs.some((t) => t.id === tab) ? tab : tabs[0]?.id;

  return (
    <main>
      {toast && (
        <div className="toast">
          <span style={{ color: 'var(--accent)' }}><IconBell size={16} /></span>
          <span style={{ flex: 1 }}>{toast}</span>
          <button onClick={() => setToast(null)} aria-label="Закрити"><IconClose size={15} /></button>
        </div>
      )}

      <div className="container admin-shell">
        <div className="admin-topbar">
          <div>
            <h1 className="admin-title">Панель керування</h1>
            <div className="admin-subtitle">
              {me.email} · {me.roleLabel}
              {allow('bookings.view.all') ? ` · ${upcoming} запланованих візитів` : ''}
              {pendingClosure > 0 ? ` · ${pendingClosure} не закрито` : ''}
            </div>
          </div>
          {allow('bookings.view.all') && (
            <label className="option-row" style={{ padding: '10px 14px' }}>
              <input
                type="checkbox"
                checked={soundEnabled}
                onChange={(e) => {
                  setSoundEnabled(e.target.checked);
                  localStorage.setItem('admin_sound_enabled', String(e.target.checked));
                }}
              />
              <div className="option-title" style={{ fontSize: 13 }}>Звук нових записів</div>
            </label>
          )}
        </div>

        <div className="admin-tabs">
          {tabs.map((t) => (
            <button key={t.id} className={`admin-tab ${activeTab === t.id ? 'active' : ''}`} onClick={() => setTab(t.id)}>
              {t.icon}
              {t.label}
              {t.count !== undefined && <span className="admin-tab-count">{t.count}</span>}
            </button>
          ))}
        </div>

        {activeTab === 'bookings' && (
          <BookingsTab bookings={bookings} barbers={barbers} pendingClosure={pendingClosure} onRefresh={loadBookings} />
        )}
        {activeTab === 'clients' && <ClientsTab barbers={barbers} />}
        {activeTab === 'payroll' && <PayrollTab barbers={barbers} />}
        {activeTab === 'finance' && <FinanceTab barbers={barbers} />}
        {activeTab === 'inventory' && <InventoryTab services={services} />}
        {activeTab === 'reviews' && <ReviewsTab />}
        {activeTab === 'barbers' && <BarbersTab barbers={barbers} setBarbers={setBarbers} onSaved={loadCatalog} />}
        {activeTab === 'services' && (
          <ServicesTab services={services} setServices={setServices} barbers={barbers} onSaved={loadCatalog} />
        )}
        {activeTab === 'gallery' && <GalleryTab gallery={gallery} onChanged={loadCatalog} />}
        {activeTab === 'staff' && <StaffTab barbers={barbers} />}
        {activeTab === 'settings' && (
          <SettingsTab
            settings={settings}
            setSettings={setSettings}
            barbers={barbers}
            onSave={saveSettings}
            saving={savingSettings}
          />
        )}
      </div>
    </main>
  );
}

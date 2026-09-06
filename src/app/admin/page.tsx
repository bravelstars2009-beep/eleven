"use client";
import { useSession } from 'next-auth/react';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { redirect } from 'next/navigation';

import { BookingsTab } from '@/components/admin/BookingsTab';
import { ClientsTab } from '@/components/admin/ClientsTab';
import { PayrollTab } from '@/components/admin/PayrollTab';
import { InventoryTab } from '@/components/admin/InventoryTab';
import { ReviewsTab } from '@/components/admin/ReviewsTab';
import { BarbersTab } from '@/components/admin/BarbersTab';
import { ServicesTab } from '@/components/admin/ServicesTab';
import { GalleryTab } from '@/components/admin/GalleryTab';
import { SettingsTab } from '@/components/admin/SettingsTab';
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
} from '@/components/Icons';

const ADMIN_EMAILS = ['vp4886408@gmail.com', 'eleven.barberwork@gmail.com'];

type TabId = 'bookings' | 'clients' | 'payroll' | 'inventory' | 'reviews' | 'barbers' | 'services' | 'gallery' | 'settings';

const DEFAULT_SETTINGS = {
  phone: '',
  email: '',
  address: '',
  time_slots: '',
  days_off: '',
  admin_push_filter: 'all',
  hero_title: '',
  hero_description: '',
  map_lat: '',
  map_lng: '',
  map_url: '',
};

export default function AdminPage() {
  const { data: session, status } = useSession();
  const isAdmin = status === 'authenticated' && ADMIN_EMAILS.includes(session?.user?.email || '');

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

  const loadBookings = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/bookings');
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
      /* мережа може блимати — просто чекаємо наступний цикл */
    }
  }, [soundEnabled]);

  const loadCatalog = useCallback(() => {
    fetch('/api/admin/barbers').then((r) => r.json()).then((d) => setBarbers(d.barbers || []));
    fetch('/api/admin/services').then((r) => r.json()).then((d) => setServices(d.services || []));
    fetch('/api/gallery').then((r) => r.json()).then((d) => setGallery(d.gallery || []));
  }, []);

  useEffect(() => {
    if (status === 'unauthenticated') redirect('/');
    if (status === 'authenticated' && !isAdmin) redirect('/');
    if (!isAdmin) return;

    fetch('/api/admin/settings')
      .then((r) => r.json())
      .then((d) => setSettings({ ...DEFAULT_SETTINGS, ...d }));
    loadCatalog();
    loadBookings();

    const saved = localStorage.getItem('admin_sound_enabled');
    if (saved !== null) setSoundEnabled(saved === 'true');
  }, [status, isAdmin, loadCatalog, loadBookings]);

  useEffect(() => {
    if (!isAdmin) return;
    const timer = setInterval(loadBookings, 15000);
    return () => clearInterval(timer);
  }, [isAdmin, loadBookings]);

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

  if (status === 'loading') {
    return <div style={{ paddingTop: 180, textAlign: 'center', color: 'var(--ink-soft)' }}>Завантаження…</div>;
  }
  if (!isAdmin) return null;

  const upcoming = bookings.filter((b) => b.status === 'active').length;

  const TABS: { id: TabId; label: string; icon: ReactNode; count?: number }[] = [
    { id: 'bookings', label: 'Журнал', icon: <IconCalendar size={15} />, count: bookings.length },
    { id: 'clients', label: 'Клієнти', icon: <IconUsers size={15} /> },
    { id: 'payroll', label: 'Зарплата', icon: <IconWallet size={15} /> },
    { id: 'inventory', label: 'Склад', icon: <IconBox size={15} /> },
    { id: 'reviews', label: 'Відгуки', icon: <IconStar size={15} /> },
    { id: 'barbers', label: 'Майстри', icon: <IconScissors size={15} />, count: barbers.length },
    { id: 'services', label: 'Прайс', icon: <IconTag size={15} />, count: services.length },
    { id: 'gallery', label: 'Галерея', icon: <IconImage size={15} />, count: gallery.length },
    { id: 'settings', label: 'Налаштування', icon: <IconSettings size={15} /> },
  ];

  return (
    <main>
      {toast && (
        <div className="toast">
          <span style={{ color: 'var(--accent)' }}>
            <IconBell size={16} />
          </span>
          <span style={{ flex: 1 }}>{toast}</span>
          <button onClick={() => setToast(null)} aria-label="Закрити">
            <IconClose size={15} />
          </button>
        </div>
      )}

      <div className="container admin-shell">
        <div className="admin-topbar">
          <div>
            <h1 className="admin-title">Панель керування</h1>
            <div className="admin-subtitle">
              {session?.user?.email} · {upcoming} запланованих візитів
              {pendingClosure > 0 ? ` · ${pendingClosure} не закрито` : ''}
            </div>
          </div>
          <label className="option-row" style={{ padding: '10px 14px' }}>
            <input
              type="checkbox"
              checked={soundEnabled}
              onChange={(e) => {
                setSoundEnabled(e.target.checked);
                localStorage.setItem('admin_sound_enabled', String(e.target.checked));
              }}
            />
            <div className="option-title" style={{ fontSize: 13 }}>
              Звук нових записів
            </div>
          </label>
        </div>

        <div className="admin-tabs">
          {TABS.map((t) => (
            <button key={t.id} className={`admin-tab ${tab === t.id ? 'active' : ''}`} onClick={() => setTab(t.id)}>
              {t.icon}
              {t.label}
              {t.count !== undefined && <span className="admin-tab-count">{t.count}</span>}
            </button>
          ))}
        </div>

        {tab === 'bookings' && (
          <BookingsTab bookings={bookings} barbers={barbers} pendingClosure={pendingClosure} onRefresh={loadBookings} />
        )}
        {tab === 'clients' && <ClientsTab barbers={barbers} />}
        {tab === 'payroll' && <PayrollTab barbers={barbers} />}
        {tab === 'inventory' && <InventoryTab services={services} />}
        {tab === 'reviews' && <ReviewsTab />}
        {tab === 'barbers' && <BarbersTab barbers={barbers} setBarbers={setBarbers} onSaved={loadCatalog} />}
        {tab === 'services' && (
          <ServicesTab services={services} setServices={setServices} barbers={barbers} onSaved={loadCatalog} />
        )}
        {tab === 'gallery' && <GalleryTab gallery={gallery} onChanged={loadCatalog} />}
        {tab === 'settings' && (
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

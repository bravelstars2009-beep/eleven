"use client";
import { useSession } from "next-auth/react";
import { useEffect, useState, useRef } from "react";
import { redirect } from "next/navigation";

const ADMIN_EMAILS = ["vp4886408@gmail.com", "eleven.barberwork@gmail.com"];
const WEEKDAYS = ['Понеділок', 'Вівторок', 'Середа', 'Четвер', "П'ятниця", 'Субота', 'Неділя'];

export default function AdminPage() {
  const { data: session, status } = useSession();
  
  const [activeTab, setActiveTab] = useState<"bookings" | "notifications" | "barbers" | "services" | "gallery" | "settings">("bookings");
  
  const [settings, setSettings] = useState({ 
    phone: '', email: '', address: '', time_slots: '', days_off: '', 
    admin_notify_only_liliya: false, admin_push_filter: 'all' as string | null,
    hero_title: '', hero_description: ''
  });
  const [barbers, setBarbers] = useState<any[]>([]);
  const [services, setServices] = useState<any[]>([]);
  const [gallery, setGallery] = useState<any[]>([]);
  const [bookings, setBookings] = useState<any[]>([]);
  const [bookingFilter, setBookingFilter] = useState("all");
  const [searchQuery, setSearchQuery] = useState("");

  // Notifications & Sound
  const [notifyEnabled, setNotifyEnabled] = useState(true);
  const [notifyFilter, setNotifyFilter] = useState("all"); // "all" | "lilya" | string
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const lastBookingIdRef = useRef<number>(0);

  const [savingSettings, setSavingSettings] = useState(false);

  useEffect(() => {
    if (status === "unauthenticated") redirect("/");
    if (status === "authenticated" && !ADMIN_EMAILS.includes(session?.user?.email || '')) redirect("/");
    
    if (status === "authenticated" && ADMIN_EMAILS.includes(session?.user?.email || '')) {
      // Load settings
      fetch("/api/admin/settings").then(r => r.json()).then(data => setSettings({
        phone: data.phone || '', 
        email: data.email || '', 
        address: data.address || '',
        time_slots: data.time_slots || '',
        days_off: data.days_off || '',
        admin_notify_only_liliya: data.admin_notify_only_liliya === 'true',
        admin_push_filter: data.admin_push_filter || 'all',
        hero_title: data.hero_title || '',
        hero_description: data.hero_description || ''
      }));
      // Load barbers
      fetch("/api/admin/barbers").then(r => r.json()).then(data => setBarbers(data.barbers || []));
      // Load services
      fetch("/api/admin/services").then(r => r.json()).then(data => setServices(data.services || []));
      // Load gallery
      fetch("/api/gallery").then(r => r.json()).then(data => setGallery(data.gallery || []));
      // Load bookings
      fetchBookings(true);

      // Load saved notification settings
      const savedNotifyEnabled = localStorage.getItem("admin_notify_enabled");
      if (savedNotifyEnabled !== null) {
        setNotifyEnabled(savedNotifyEnabled === "true");
      }
      const savedNotifyFilter = localStorage.getItem("admin_notify_filter");
      if (savedNotifyFilter) {
        setNotifyFilter(savedNotifyFilter);
      }
    }
  }, [status, session]);

  const playNotificationSound = () => {
    try {
      const ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
      const osc1 = ctx.createOscillator();
      const gain1 = ctx.createGain();
      osc1.type = "sine";
      osc1.frequency.setValueAtTime(587.33, ctx.currentTime); // D5
      osc1.frequency.setValueAtTime(880, ctx.currentTime + 0.15); // A5
      gain1.gain.setValueAtTime(0.3, ctx.currentTime);
      gain1.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.6);
      osc1.connect(gain1);
      gain1.connect(ctx.destination);
      osc1.start();
      osc1.stop(ctx.currentTime + 0.6);
    } catch(e) {
      console.log("Audio play error", e);
    }
  };

  const fetchBookings = async (isInitial = false) => {
    try {
      const res = await fetch("/api/admin/bookings");
      const data = await res.json();
      if (data.bookings) {
        const sorted = data.bookings;
        const maxId = sorted.length > 0 ? Math.max(...sorted.map((b: any) => b.id)) : 0;
        
        if (!isInitial && lastBookingIdRef.current > 0 && maxId > lastBookingIdRef.current) {
          // New booking arrived!
          const newBooking = sorted.find((b: any) => b.id === maxId);
          if (newBooking) {
            const barberObj = barbers.find(b => b.id === newBooking.barberId);
            const barberName = barberObj ? barberObj.name : newBooking.barberId;
            const isLilya = barberName.toLowerCase().includes('ліля') || barberName.toLowerCase().includes('лиля') || barberName.toLowerCase().includes('lilya') || newBooking.barberId.toLowerCase().includes('lilya');

            let shouldNotify = false;
            if (notifyEnabled) {
              if (notifyFilter === "all") {
                shouldNotify = true;
              } else if (notifyFilter === "lilya" && isLilya) {
                shouldNotify = true;
              } else if (notifyFilter === newBooking.barberId) {
                shouldNotify = true;
              }
            }

            if (shouldNotify) {
              playNotificationSound();
              setToastMessage(`Новий запис: ${newBooking.customerName} до майстра ${barberName} (${newBooking.date} о ${newBooking.timeSlot})`);
              setTimeout(() => setToastMessage(null), 6000);
            }
          }
        }
        if (maxId > lastBookingIdRef.current) {
          lastBookingIdRef.current = maxId;
        }
        setBookings(sorted);
      }
    } catch (e) {}
  };

  // Poll bookings every 7 seconds for live notification sound
  useEffect(() => {
    if (status !== "authenticated" || !ADMIN_EMAILS.includes(session?.user?.email || '')) return;
    const interval = setInterval(() => {
      fetchBookings(false);
    }, 7000);
    return () => clearInterval(interval);
  }, [status, session, notifyEnabled, notifyFilter, barbers]);

  const handleNotifyEnabledChange = (val: boolean) => {
    setNotifyEnabled(val);
    localStorage.setItem("admin_notify_enabled", val ? "true" : "false");
  };

  const handleNotifyFilterChange = (val: string) => {
    setNotifyFilter(val);
    localStorage.setItem("admin_notify_filter", val);
  };

  const saveSettings = async () => {
    setSavingSettings(true);
    await fetch("/api/admin/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ 
        phone: settings.phone, 
        email: settings.email, 
        address: settings.address,
        time_slots: settings.time_slots,
        days_off: settings.days_off,
        admin_notify_only_liliya: settings.admin_notify_only_liliya,
        admin_push_filter: settings.admin_push_filter,
        hero_title: settings.hero_title,
        hero_description: settings.hero_description
      })
    });
    setSavingSettings(false);
    alert("Налаштування збережено!");
  };

  if (status === "loading") return <div style={{ paddingTop: '160px', textAlign: 'center' }}>Завантаження...</div>;

  const filteredByBarber = bookingFilter === "all" 
    ? bookings 
    : bookings.filter(b => {
        const bId = String(b.barberid || b.barberId);
        if (bookingFilter === "lilya") {
          return barbers.find(x => String(x.id) === bId)?.name?.toLowerCase().includes('ліл') || bId.toLowerCase().includes('lilya');
        }
        return bId === bookingFilter;
      });

  const filteredBookings = !searchQuery.trim() 
    ? filteredByBarber
    : filteredByBarber.filter(b => {
        const query = searchQuery.toLowerCase().trim();
        const ticketId = String(b.id);
        const customerName = String(b.customername || b.customerName || '').toLowerCase();
        const phone = String(b.customerphone || '').toLowerCase();
        const email = String(b.customeremail || b.customerEmail || '').toLowerCase();
        
        return ticketId.includes(query) || customerName.includes(query) || phone.includes(query) || email.includes(query);
      });

  return (
    <main>
      {/* Toast Popup for New Bookings */}
      {toastMessage && (
        <div style={{
          position: 'fixed',
          top: '90px',
          right: '24px',
          background: 'var(--text-primary)',
          color: 'var(--bg-dark)',
          padding: '16px 24px',
          borderRadius: '12px',
          boxShadow: '0 10px 30px rgba(0,0,0,0.5)',
          zIndex: 99999,
          fontWeight: '600',
          display: 'flex',
          alignItems: 'center',
          gap: '12px'
        }}>
          <span>🔔 {toastMessage}</span>
          <button 
            onClick={() => setToastMessage(null)} 
            style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', fontSize: '18px' }}
          >
            ✕
          </button>
        </div>
      )}

      <div className="container" style={{ paddingTop: '140px', paddingBottom: '100px', minHeight: '85vh' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '32px', flexWrap: 'wrap', gap: '16px' }}>
          <h1 style={{ fontFamily: 'var(--font-serif)', fontSize: '42px' }}>Панель Адміністратора</h1>
          <div style={{ fontSize: '14px', color: 'var(--text-secondary)' }}>Акаунт: {session?.user?.email}</div>
        </div>

        {/* TOP TAB BAR */}
        <div style={{ display: 'flex', gap: '10px', marginBottom: '36px', overflowX: 'auto', paddingBottom: '8px', borderBottom: '1px solid var(--border-dark)' }}>
          <button 
            onClick={() => setActiveTab("bookings")}
            style={{ 
              padding: '12px 20px', 
              borderRadius: '8px', 
              background: activeTab === "bookings" ? 'var(--text-primary)' : 'transparent', 
              color: activeTab === "bookings" ? 'var(--bg-dark)' : 'var(--text-primary)',
              border: '1px solid var(--border-dark)',
              cursor: 'pointer',
              fontWeight: activeTab === "bookings" ? '600' : '400'
            }}
          >
            📋 Журнал Записів ({bookings.length})
          </button>

          <button 
            onClick={() => setActiveTab("notifications")}
            style={{ 
              padding: '12px 20px', 
              borderRadius: '8px', 
              background: activeTab === "notifications" ? 'var(--text-primary)' : 'transparent', 
              color: activeTab === "notifications" ? 'var(--bg-dark)' : 'var(--text-primary)',
              border: '1px solid var(--border-dark)',
              cursor: 'pointer',
              fontWeight: activeTab === "notifications" ? '600' : '400'
            }}
          >
            🔔 Звукові Сповіщення
          </button>

          <button 
            onClick={() => setActiveTab("barbers")}
            style={{ 
              padding: '12px 20px', 
              borderRadius: '8px', 
              background: activeTab === "barbers" ? 'var(--text-primary)' : 'transparent', 
              color: activeTab === "barbers" ? 'var(--bg-dark)' : 'var(--text-primary)',
              border: '1px solid var(--border-dark)',
              cursor: 'pointer',
              fontWeight: activeTab === "barbers" ? '600' : '400'
            }}
          >
            ✂️ Майстри ({barbers.length})
          </button>

          <button 
            onClick={() => setActiveTab("services")}
            style={{ 
              padding: '12px 20px', 
              borderRadius: '8px', 
              background: activeTab === "services" ? 'var(--text-primary)' : 'transparent', 
              color: activeTab === "services" ? 'var(--bg-dark)' : 'var(--text-primary)',
              border: '1px solid var(--border-dark)',
              cursor: 'pointer',
              fontWeight: activeTab === "services" ? '600' : '400'
            }}
          >
            💰 Прайс ({services.length})
          </button>

          <button 
            onClick={() => setActiveTab("gallery")}
            style={{ 
              padding: '12px 20px', 
              borderRadius: '8px', 
              background: activeTab === "gallery" ? 'var(--text-primary)' : 'transparent', 
              color: activeTab === "gallery" ? 'var(--bg-dark)' : 'var(--text-primary)',
              border: '1px solid var(--border-dark)',
              cursor: 'pointer',
              fontWeight: activeTab === "gallery" ? '600' : '400'
            }}
          >
            📸 Галерея ({gallery.length})
          </button>

          <button 
            onClick={() => setActiveTab("settings")}
            style={{ 
              padding: '12px 20px', 
              borderRadius: '8px', 
              background: activeTab === "settings" ? 'var(--text-primary)' : 'transparent', 
              color: activeTab === "settings" ? 'var(--bg-dark)' : 'var(--text-primary)',
              border: '1px solid var(--border-dark)',
              cursor: 'pointer',
              fontWeight: activeTab === "settings" ? '600' : '400'
            }}
          >
            ⚙️ Налаштування
          </button>
        </div>

        {/* ═══ TAB 1: BOOKINGS JOURNAL ═══ */}
        {activeTab === "bookings" && (
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '24px', flexWrap: 'wrap', gap: '16px' }}>
              <h2 style={{ fontSize: '24px' }}>Список онлайн-записів</h2>
              
              <div style={{ display: 'flex', gap: '12px', alignItems: 'center', flexWrap: 'wrap' }}>
                <input 
                  type="text"
                  placeholder="Пошук (Талон, Ім'я, Телефон)..."
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                  style={{ 
                    padding: '8px 12px', 
                    borderRadius: '6px', 
                    background: 'var(--bg-dark)', 
                    color: 'white',
                    border: '1px solid var(--border-dark)',
                    minWidth: '200px',
                    flex: '1 1 auto'
                  }}
                />
                <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                  <span style={{ fontSize: '13px', color: 'var(--text-secondary)' }}>Фільтр за майстром:</span>
                  <select 
                    value={bookingFilter}
                    onChange={e => setBookingFilter(e.target.value)}
                    style={{ 
                      padding: '8px 12px', 
                      borderRadius: '6px', 
                      background: 'var(--bg-dark)', 
                      color: 'white',
                      border: '1px solid var(--border-dark)'
                    }}
                  >
                    <option value="all">Усі майстри</option>
                    <option value="lilya">Тільки Ліля (Топ-Барбер)</option>
                    {barbers.map(b => (
                      <option key={b.id} value={b.id}>{b.name} ({b.title})</option>
                    ))}
                  </select>
                  <button 
                    onClick={() => fetchBookings(false)} 
                    className="btn-outline" 
                    style={{ padding: '8px 16px', fontSize: '12px', whiteSpace: 'nowrap' }}
                  >
                    🔄 Оновити
                  </button>
                </div>
              </div>
            </div>

            {filteredBookings.length === 0 ? (
              <div style={{ padding: '60px 20px', textAlign: 'center', border: '1px solid var(--border-dark)', borderRadius: '12px', color: 'var(--text-secondary)' }}>
                Записів поки що немає.
              </div>
            ) : (
              <div style={{ overflowX: 'auto', paddingBottom: '16px' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', minWidth: '950px' }}>
                  <thead>
                    <tr style={{ borderBottom: '1px solid var(--border-dark)', color: 'var(--text-secondary)', fontSize: '13px' }}>
                      <th style={{ padding: '12px 16px' }}>ID</th>
                      <th style={{ padding: '12px 16px' }}>Клієнт</th>
                      <th style={{ padding: '12px 16px' }}>Контакти</th>
                      <th style={{ padding: '12px 16px' }}>Майстер</th>
                      <th style={{ padding: '12px 16px' }}>Послуга</th>
                      <th style={{ padding: '12px 16px' }}>Дата / Час</th>
                      <th style={{ padding: '12px 16px' }}>Статус</th>
                      <th style={{ padding: '12px 16px' }}>Дії</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredBookings.map((b, idx) => {
                      const barberIdStr = String(b.barberid || b.barberId);
                      const barberObj = barbers.find(x => String(x.id) === barberIdStr);
                      const barberName = barberObj ? `${barberObj.name} (${barberObj.title})` : barberIdStr;
                      return (
                        <tr key={b.id} style={{ borderBottom: '1px solid var(--border-dark)', fontSize: '14px' }}>
                          <td style={{ padding: '16px' }}>#{b.id}</td>
                          <td style={{ padding: '16px' }}>
                            <div style={{ fontWeight: 600 }}>{b.customername || b.customerName}</div>
                          </td>
                          <td style={{ padding: '16px' }}>
                            <div style={{ fontSize: '13px' }}>{b.customerphone || '—'}</div>
                            <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>{b.customeremail || b.customerEmail}</div>
                          </td>
                          <td style={{ padding: '16px', fontWeight: 500 }}>{barberName}</td>
                          <td style={{ padding: '16px' }}>
                            <div>{b.servicename || b.serviceName || "Стрижка"}</div>
                            <div style={{ color: 'var(--text-secondary)', fontSize: '12px' }}>{b.serviceprice || b.servicePrice || '—'} (⏱ {b.duration || 60}хв)</div>
                          </td>
                          <td style={{ padding: '16px' }}>
                            <div style={{ fontWeight: 600 }}>{b.date}</div>
                            <div style={{ color: 'var(--text-secondary)', fontSize: '13px' }}>о {b.timeslot || b.timeSlot} {b.endtime || b.endTime ? `(до ${b.endtime || b.endTime})` : ''}</div>
                          </td>
                          <td style={{ padding: '16px' }}>
                            <span style={{ background: b.status === 'active' ? '#2e7d32' : '#d32f2f', color: 'white', padding: '4px 8px', borderRadius: '4px', fontSize: '11px', textTransform: 'uppercase' }}>
                              {b.status}
                            </span>
                          </td>
                          <td style={{ padding: '16px' }}>
                            <button 
                              onClick={async () => {
                                if(confirm('Ви впевнені, що хочете видалити цей запис?')) {
                                  await fetch(`/api/admin/bookings?id=${b.id}`, { method: 'DELETE' });
                                  fetchBookings(false);
                                }
                              }}
                              style={{ background: 'transparent', border: '1px solid #d32f2f', color: '#d32f2f', padding: '6px 12px', borderRadius: '4px', cursor: 'pointer', fontSize: '12px' }}
                            >
                              Скасувати
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* ═══ TAB 2: NOTIFICATIONS & SOUND ═══ */}
        {activeTab === "notifications" && (
          <div style={{ maxWidth: '650px', margin: '0 auto', padding: '32px', border: '1px solid var(--border-dark)', borderRadius: '16px', background: 'rgba(255,255,255,0.02)' }}>
            <h2 style={{ fontSize: '26px', marginBottom: '16px', fontFamily: 'var(--font-serif)' }}>Звукові сповіщення про записи</h2>
            <p style={{ color: 'var(--text-secondary)', marginBottom: '32px', fontSize: '15px' }}>
              Налаштуйте, для яких майстрів та коли панель адміністратора відтворюватиме звук і показуватиме спливаюче повідомлення при появі нових записів.
            </p>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
              {/* Toggle Enable/Disable */}
              <label style={{ display: 'flex', alignItems: 'center', gap: '12px', cursor: 'pointer', padding: '16px', border: '1px solid var(--border-dark)', borderRadius: '10px' }}>
                <input 
                  type="checkbox" 
                  checked={notifyEnabled} 
                  onChange={e => handleNotifyEnabledChange(e.target.checked)}
                  style={{ width: '20px', height: '20px', cursor: 'pointer' }} 
                />
                <div>
                  <div style={{ fontWeight: 600, fontSize: '16px' }}>Увімкнути звукові сповіщення</div>
                  <div style={{ fontSize: '13px', color: 'var(--text-secondary)' }}>Звук лунатиме, коли відкрита вкладка адміністратора і клієнт створює запис</div>
                </div>
              </label>

              {/* Filter */}
              <div style={{ padding: '20px', border: '1px solid var(--border-dark)', borderRadius: '10px', opacity: notifyEnabled ? 1 : 0.5 }}>
                <div style={{ fontWeight: 600, marginBottom: '16px', fontSize: '16px' }}>Для кого відтворювати звук:</div>
                
                <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '10px', cursor: 'pointer' }}>
                    <input 
                      type="radio" 
                      name="notifyFilter" 
                      checked={notifyFilter === "all"} 
                      onChange={() => handleNotifyFilterChange("all")} 
                    />
                    <span>Всі майстри (будь-який новий запис)</span>
                  </label>

                  {barbers.map(b => {
                    const isLilya = b.name.toLowerCase().includes('ліл') || b.name.toLowerCase().includes('лил') || b.title.toLowerCase().includes('топ');
                    return (
                      <label key={b.id} style={{ display: 'flex', alignItems: 'center', gap: '10px', cursor: 'pointer' }}>
                        <input 
                          type="radio" 
                          name="notifyFilter" 
                          checked={notifyFilter === String(b.id)} 
                          onChange={() => handleNotifyFilterChange(String(b.id))} 
                        />
                        <span style={isLilya ? { fontWeight: '600', color: '#f5c542' } : {}}>
                          {isLilya ? '★ ' : ''}Тільки майстер: {b.name} ({b.title})
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>

              {/* Test button */}
              <div style={{ display: 'flex', gap: '16px', marginTop: '12px' }}>
                <button 
                  onClick={() => {
                    playNotificationSound();
                    setToastMessage("🎵 Тестове сповіщення: звук працює ідеально!");
                    setTimeout(() => setToastMessage(null), 4000);
                  }}
                  className="btn-primary"
                  style={{ flex: 1, padding: '16px 20px', fontSize: '15px' }}
                >
                  🎵 ПЕРЕВІРИТИ ЗВУК
                </button>
              </div>
            </div>

            {/* ─── SERVER PUSH NOTIFICATIONS ─── */}
            <h2 style={{ fontSize: '26px', marginTop: '48px', marginBottom: '16px', fontFamily: 'var(--font-serif)' }}>Системні Web Push Сповіщення</h2>
            <p style={{ color: 'var(--text-secondary)', marginBottom: '32px', fontSize: '15px' }}>
              Тут ви можете налаштувати, кому будуть приходити Push-сповіщення (в рядку стану на телефон/ПК) при нових записах.
            </p>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
              
              {/* Enable Push Button */}
              <div style={{ padding: '20px', border: '1px solid var(--text-primary)', borderRadius: '10px', background: 'rgba(229, 193, 88, 0.05)' }}>
                <div style={{ fontWeight: 600, marginBottom: '8px', fontSize: '16px', color: 'var(--text-primary)' }}>1. Увімкнути сповіщення на цьому пристрої</div>
                <div style={{ fontSize: '13px', color: 'var(--text-secondary)', marginBottom: '16px' }}>Надайте браузеру дозвіл надсилати вам повідомлення в рядок стану. Це потрібно зробити на кожному вашому пристрої.</div>
                
                <button 
                  onClick={async () => {
                    if (!('serviceWorker' in navigator) || !('PushManager' in window)) return alert('Ваш браузер не підтримує Push-сповіщення. Оновіть сторінку або браузер.');
                    try {
                      const reg = await navigator.serviceWorker.ready;
                      let sub = await reg.pushManager.getSubscription();
                      if (!sub) {
                        const padding = '='.repeat((4 - 'BIaIjCGcaiJfKgttkCJk7Go4UPfCn3yx2Czl02L5QHkEOwJ9b0r4nxB5QZ-HKWEzki5owK1D5bTaRorqtVftpqc'.length % 4) % 4);
                        const base64 = ('BIaIjCGcaiJfKgttkCJk7Go4UPfCn3yx2Czl02L5QHkEOwJ9b0r4nxB5QZ-HKWEzki5owK1D5bTaRorqtVftpqc' + padding).replace(/\-/g, '+').replace(/_/g, '/');
                        const rawData = window.atob(base64);
                        const outputArray = new Uint8Array(rawData.length);
                        for (let i = 0; i < rawData.length; ++i) { outputArray[i] = rawData.charCodeAt(i); }
                        sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: outputArray });
                      }
                      await fetch('/api/push/subscribe', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ subscription: sub, role: 'admin' }) });
                      alert('Дозвіл надано! Тепер ви отримуватимете системні Push-сповіщення.');
                    } catch(e) {
                      alert('Помилка! Можливо, ви відмовили у дозволі. Зайдіть в налаштування сайту в браузері і дозвольте сповіщення вручну.');
                    }
                  }}
                  className="btn-primary"
                  style={{ width: '100%', padding: '12px', fontSize: '14px', background: 'transparent', border: '1px solid var(--text-primary)', color: 'var(--text-primary)' }}
                >
                  🔔 ДАТИ ДОЗВІЛ НА СПОВІЩЕННЯ
                </button>
              </div>

              {/* Push Filter Settings */}
              <div style={{ padding: '20px', border: '1px solid var(--border-dark)', borderRadius: '10px' }}>
                <div style={{ fontWeight: 600, marginBottom: '16px', fontSize: '16px' }}>2. Для яких записів відправляти Push:</div>
                
                <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '10px', cursor: 'pointer' }}>
                    <input 
                      type="radio" 
                      name="serverPushFilter" 
                      checked={settings.admin_push_filter === 'all' || !settings.admin_push_filter} 
                      onChange={() => setSettings({...settings, admin_push_filter: 'all'})} 
                    />
                    <span>Для всіх майстрів (будь-який новий запис)</span>
                  </label>

                  {barbers.map(b => {
                    const isLilya = b.name.toLowerCase().includes('ліл') || b.name.toLowerCase().includes('лил') || b.title.toLowerCase().includes('топ');
                    return (
                      <label key={b.id} style={{ display: 'flex', alignItems: 'center', gap: '10px', cursor: 'pointer' }}>
                        <input 
                          type="radio" 
                          name="serverPushFilter" 
                          checked={settings.admin_push_filter === String(b.id)} 
                          onChange={() => setSettings({...settings, admin_push_filter: String(b.id)})} 
                        />
                        <span style={isLilya ? { fontWeight: '600', color: '#f5c542' } : {}}>
                          {isLilya ? '★ ' : ''}Тільки майстер: {b.name} ({b.title})
                        </span>
                      </label>
                    );
                  })}
                </div>
                
                <button 
                  onClick={saveSettings}
                  disabled={savingSettings}
                  className="btn-primary"
                  style={{ marginTop: '24px', padding: '12px 24px', width: '100%', fontWeight: 600 }}
                >
                  {savingSettings ? "Збереження..." : "ЗБЕРЕГТИ НАЛАШТУВАННЯ PUSH"}
                </button>
              </div>
            </div>

          </div>
        )}

        {/* ═══ TAB 3: BARBERS ═══ */}
        {activeTab === "barbers" && (
          <div>
            <h2 style={{ fontSize: '24px', marginBottom: '24px' }}>Майстри</h2>
            
            <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
              {barbers.map((b, index) => (
                <div key={b.id || index} style={{ padding: '24px', border: '1px solid var(--border-dark)', borderRadius: '12px' }}>
                  <div style={{ display: 'flex', gap: '16px', alignItems: 'center', marginBottom: '16px' }}>
                    <div style={{ position: 'relative', width: '60px', height: '60px' }}>
                      {b.image_base64 && <img src={b.image_base64} alt="Barber" style={{ width: '60px', height: '60px', borderRadius: '50%', objectFit: 'cover' }} />}
                      <label style={{ position: 'absolute', bottom: -5, right: -5, background: 'var(--bg-light)', color: 'var(--text-dark)', width: '24px', height: '24px', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', fontSize: '12px', border: '1px solid var(--bg-dark)' }}>
                        📷
                        <input type="file" accept="image/*" style={{ display: 'none' }} onChange={async (e) => {
                          if (e.target.files && e.target.files[0]) {
                            const formData = new FormData();
                            formData.append("file", e.target.files[0]);
                            try {
                              const res = await fetch("/api/admin/upload", { method: "POST", body: formData });
                              const data = await res.json();
                              if (data.success) {
                                const newBarbers = [...barbers];
                                newBarbers[index].image_base64 = data.url;
                                setBarbers(newBarbers);
                              }
                            } catch (err) {}
                          }
                        }} />
                      </label>
                    </div>
                    <div style={{ flex: 1 }}>
                      <input type="text" placeholder="Ім'я" value={b.name} onChange={e => { const nb = [...barbers]; nb[index].name = e.target.value; setBarbers(nb); }} style={{ width: '100%', padding: '8px', marginBottom: '8px', background: 'transparent', border: '1px solid var(--border-dark)', color: 'white', borderRadius: '4px' }} />
                      <input type="text" placeholder="Посада" value={b.title} onChange={e => { const nb = [...barbers]; nb[index].title = e.target.value; setBarbers(nb); }} style={{ width: '100%', padding: '8px', marginBottom: '8px', background: 'transparent', border: '1px solid var(--border-dark)', color: 'white', borderRadius: '4px' }} />
                      {(() => {
                        const daysOffArray: string[] = (b.days_off || '').split(',').map((s: string) => s.trim()).filter((s: string) => s !== '');
                        
                        const toggleWeekday = (day: string) => {
                          const isSelected = daysOffArray.includes(day);
                          const newArray = isSelected ? daysOffArray.filter((d: string) => d !== day) : [...daysOffArray, day];
                          const nb = [...barbers]; nb[index].days_off = newArray.join(', '); setBarbers(nb);
                        };
                        
                        const removeDay = (day: string) => {
                          const nb = [...barbers]; nb[index].days_off = daysOffArray.filter((d: string) => d !== day).join(', '); setBarbers(nb);
                        };

                        return (
                          <div style={{ marginTop: '16px', background: 'rgba(255,255,255,0.03)', padding: '12px', borderRadius: '8px', border: '1px solid var(--border-dark)' }}>
                            <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '8px' }}>Регулярні вихідні дні (не працює по:):</div>
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginBottom: '16px' }}>
                              {WEEKDAYS.map((day: string) => {
                                const isSelected = daysOffArray.includes(day);
                                return (
                                  <label key={day} style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '11px', cursor: 'pointer', background: isSelected ? 'var(--text-primary)' : 'transparent', color: isSelected ? 'var(--bg-dark)' : 'var(--text-secondary)', padding: '4px 8px', borderRadius: '4px', border: '1px solid var(--border-dark)', transition: '0.2s' }}>
                                    <input type="checkbox" checked={isSelected} onChange={() => toggleWeekday(day)} style={{ display: 'none' }} />
                                    {day}
                                  </label>
                                )
                              })}
                            </div>
                            <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '8px' }}>Разові вихідні (відпустка, лікарняний тощо):</div>
                            <div style={{ display: 'flex', gap: '8px', marginBottom: '12px' }}>
                              <input type="date" id={`date-${index}`} onClick={(e) => (e.target as any).showPicker?.()} style={{ padding: '6px', background: 'transparent', border: '1px solid var(--border-dark)', color: 'white', borderRadius: '4px', fontSize: '12px', flex: 1, cursor: 'pointer' }} />
                              <button className="btn-outline" style={{ padding: '6px 12px', fontSize: '10px' }} onClick={() => {
                                const input = document.getElementById(`date-${index}`) as HTMLInputElement;
                                if (input && input.value && !daysOffArray.includes(input.value)) {
                                  const nb = [...barbers]; nb[index].days_off = [...daysOffArray, input.value].join(', '); setBarbers(nb);
                                  input.value = '';
                                }
                              }}>+ Додати</button>
                            </div>
                            {daysOffArray.filter((d: string) => !WEEKDAYS.includes(d)).length > 0 && (
                              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                                {daysOffArray.filter((d: string) => !WEEKDAYS.includes(d)).map((d: string) => (
                                  <span key={d} style={{ background: 'var(--border-dark)', padding: '4px 8px', borderRadius: '4px', fontSize: '11px', display: 'flex', alignItems: 'center', gap: '6px', color: 'var(--text-primary)' }}>
                                    {d} <span style={{ cursor: 'pointer', opacity: 0.7 }} onClick={() => removeDay(d)}>✕</span>
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })()}
                        {(() => {
                          const allPossibleSlots = [];
                          for (let h = 10; h <= 19; h++) {
                            allPossibleSlots.push(`${h}:00`);
                            allPossibleSlots.push(`${h}:30`);
                          }
                          
                          const barberSlotsStr = b.time_slots || "";
                          const currentSlots = barberSlotsStr 
                            ? barberSlotsStr.split(',').map((s: string) => s.trim()).filter(Boolean) 
                            : allPossibleSlots;
                          
                          const toggleSlot = (slot: string) => {
                             let newSlots = [...currentSlots];
                             if (newSlots.includes(slot)) {
                               newSlots = newSlots.filter(s => s !== slot);
                             } else {
                               newSlots.push(slot);
                               newSlots.sort();
                             }
                             const nb = [...barbers]; 
                             nb[index].time_slots = newSlots.join(', '); 
                             setBarbers(nb);
                          };
                          
                          return (
                            <div style={{ marginTop: '16px', background: 'rgba(255,255,255,0.03)', padding: '12px', borderRadius: '8px', border: '1px solid var(--border-dark)' }}>
                              <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '8px' }}>Робочий час (зелені - відкрито, закреслені - закрито):</div>
                              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                                {allPossibleSlots.map(slot => {
                                  const isActive = currentSlots.includes(slot);
                                  return (
                                    <div 
                                      key={slot}
                                      onClick={() => toggleSlot(slot)}
                                      style={{ 
                                        padding: '6px 10px', 
                                        fontSize: '11px', 
                                        borderRadius: '4px', 
                                        cursor: 'pointer',
                                        border: '1px solid',
                                        borderColor: isActive ? '#2e7d32' : 'var(--border-dark)',
                                        background: isActive ? 'rgba(46, 125, 50, 0.2)' : 'transparent',
                                        color: isActive ? '#4caf50' : 'var(--text-secondary)',
                                        transition: '0.2s',
                                        textDecoration: isActive ? 'none' : 'line-through',
                                        opacity: isActive ? 1 : 0.4
                                      }}
                                    >
                                      {slot}
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          );
                        })()}
                    </div>
                  </div>
                  
                  <div style={{ display: 'flex', gap: '8px' }}>
                    <button className="btn-primary" style={{ padding: '8px 16px', fontSize: '10px', flex: 1 }} onClick={async () => {
                      await fetch("/api/admin/barbers", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) });
                      alert("Збережено!");
                      fetch("/api/admin/barbers").then(r => r.json()).then(data => setBarbers(data.barbers || []));
                    }}>Зберегти</button>
                    {b.id ? (
                      <button className="btn-outline" style={{ padding: '8px 16px', fontSize: '10px' }} onClick={async () => {
                        if (confirm("Видалити майстра?")) {
                          await fetch("/api/admin/barbers?id=" + b.id, { method: "DELETE" });
                          setBarbers(barbers.filter(x => x.id !== b.id));
                        }
                      }}>Видалити</button>
                    ) : (
                      <button className="btn-outline" style={{ padding: '8px 16px', fontSize: '10px' }} onClick={() => {
                        const nb = [...barbers];
                        nb.splice(index, 1);
                        setBarbers(nb);
                      }}>Скасувати</button>
                    )}
                  </div>
                </div>
              ))}
              
              <button className="btn-outline" onClick={() => setBarbers([...barbers, { name: '', title: '', image_base64: null }])}>
                + Додати майстра
              </button>
            </div>
          </div>
        )}

        {/* ═══ TAB 4: SERVICES & PRICE ═══ */}
        {activeTab === "services" && (
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '24px' }}>
              <h2 style={{ fontSize: '24px' }}>Прайс (Послуги та час процедур)</h2>
              <button className="btn-primary" style={{ padding: '10px 20px', fontSize: '12px' }} onClick={() => setServices([...services, { name: '', price: '', description: '', duration: 60, category: 'haircuts', barber_id: 'all', image_url: '/gallery/gallery_1.jpg' }])}>
                + Додати послугу
              </button>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))', gap: '24px' }}>
              {services.map((s, index) => (
                <div key={s.id || index} style={{ padding: '24px', border: '1px solid var(--border-dark)', borderRadius: '12px', display: 'flex', flexDirection: 'column', gap: '12px', background: 'rgba(255,255,255,0.02)' }}>
                  <div style={{ display: 'flex', gap: '10px' }}>
                    <div style={{ flex: 2 }}>
                      <label style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>Назва послуги</label>
                      <input type="text" placeholder="Назва" value={s.name} onChange={e => { const ns = [...services]; ns[index].name = e.target.value; setServices(ns); }} style={{ width: '100%', padding: '8px', background: 'transparent', border: '1px solid var(--border-dark)', color: 'white', borderRadius: '4px' }} />
                    </div>
                    <div style={{ flex: 1 }}>
                      <label style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>Ціна</label>
                      <input type="text" placeholder="Ціна" value={s.price} onChange={e => { const ns = [...services]; ns[index].price = e.target.value; setServices(ns); }} style={{ width: '100%', padding: '8px', background: 'transparent', border: '1px solid var(--border-dark)', color: 'white', borderRadius: '4px' }} />
                    </div>
                  </div>

                  <div style={{ display: 'flex', gap: '10px' }}>
                    <div style={{ flex: 1 }}>
                      <label style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>Тривалість (хвилин)</label>
                      <select value={s.duration || 60} onChange={e => { const ns = [...services]; ns[index].duration = parseInt(e.target.value, 10) || 60; setServices(ns); }} style={{ width: '100%', padding: '8px', background: 'var(--bg-dark)', border: '1px solid var(--border-dark)', color: 'white', borderRadius: '4px' }}>
                        <option value={30}>30 хвилин</option>
                        <option value={60}>60 хвилин</option>
                        <option value={90}>90 хвилин</option>
                        <option value={120}>120 хвилин</option>
                        <option value={150}>150 хвилин</option>
                        <option value={180}>180 хвилин</option>
                      </select>
                    </div>
                    <div style={{ flex: 1 }}>
                      <label style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>Категорія</label>
                      <select value={s.category || 'haircuts'} onChange={e => { const ns = [...services]; ns[index].category = e.target.value; setServices(ns); }} style={{ width: '100%', padding: '8px', background: 'var(--bg-dark)', border: '1px solid var(--border-dark)', color: 'white', borderRadius: '4px' }}>
                        <option value="premium">Преміум та комплекси</option>
                        <option value="haircuts">Стрижки чоловічі</option>
                        <option value="beard">Борода + Гоління</option>
                        <option value="additional">Додатково</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>Майстер (Для якого барбера ця ціна/послуга)</label>
                    <select value={s.barber_id || 'all'} onChange={e => { const ns = [...services]; ns[index].barber_id = e.target.value; setServices(ns); }} style={{ width: '100%', padding: '8px', background: 'var(--bg-dark)', border: '1px solid var(--border-dark)', color: 'white', borderRadius: '4px' }}>
                      <option value="all">Усі майстри (загальний прайс)</option>
                      {barbers.map(b => (
                        <option key={b.id} value={b.id}>{b.name} ({b.title})</option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>Опис послуги</label>
                    <textarea placeholder="Опис" value={s.description} onChange={e => { const ns = [...services]; ns[index].description = e.target.value; setServices(ns); }} style={{ width: '100%', padding: '8px', background: 'transparent', border: '1px solid var(--border-dark)', color: 'white', borderRadius: '4px', minHeight: '50px' }} />
                  </div>
                  
                  <div style={{ display: 'flex', gap: '8px', marginTop: '8px' }}>
                    <button className="btn-primary" style={{ padding: '8px 16px', fontSize: '11px', flex: 1 }} onClick={async () => {
                      await fetch("/api/admin/services", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(s) });
                      alert("Збережено!");
                      fetch("/api/admin/services").then(r => r.json()).then(data => setServices(data.services || []));
                    }}>Зберегти</button>
                    {s.id ? (
                      <button className="btn-outline" style={{ padding: '8px 16px', fontSize: '11px' }} onClick={async () => {
                        if (confirm("Видалити послугу?")) {
                          await fetch("/api/admin/services?id=" + s.id, { method: "DELETE" });
                          setServices(services.filter(x => x.id !== s.id));
                        }
                      }}>Видалити</button>
                    ) : (
                      <button className="btn-outline" style={{ padding: '8px 16px', fontSize: '11px' }} onClick={() => {
                        const ns = [...services];
                        ns.splice(index, 1);
                        setServices(ns);
                      }}>Скасувати</button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ═══ TAB 4.5: GALLERY ═══ */}
        {activeTab === "gallery" && (
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '24px' }}>
              <h2 style={{ fontSize: '24px' }}>Галерея ({gallery.length})</h2>
              
              <label className="btn-primary" style={{ padding: '8px 16px', fontSize: '13px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '8px' }}>
                <span>+ Додати медіа</span>
                <input type="file" accept="image/*,video/mp4" style={{ display: 'none' }} onChange={async (e) => {
                  if (e.target.files && e.target.files[0]) {
                    const file = e.target.files[0];
                    const isVideo = file.type.startsWith('video');
                    const formData = new FormData();
                    formData.append("file", file);
                    try {
                      const res = await fetch("/api/admin/upload", { method: "POST", body: formData });
                      const data = await res.json();
                      if (data.success) {
                        const title = prompt("Введіть заголовок:");
                        const subtitle = prompt("Введіть опис:");
                        
                        await fetch("/api/admin/gallery", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({
                            type: isVideo ? "video" : "image",
                            src: data.url,
                            title: title,
                            subtitle: subtitle
                          })
                        });
                        
                        // Reload gallery
                        fetch("/api/gallery").then(r => r.json()).then(gData => setGallery(gData.gallery || []));
                      }
                    } catch (err) {
                      alert("Помилка при завантаженні");
                    }
                  }
                }} />
              </label>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: '16px' }}>
              {gallery.map(item => (
                <div key={item.id} style={{ position: 'relative', border: '1px solid var(--border-dark)', borderRadius: '12px', overflow: 'hidden', aspectRatio: item.type === 'video' ? '9/16' : '4/5', background: '#000' }}>
                  {item.type === 'image' ? (
                    <img src={item.src} alt={item.title} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                  ) : (
                    <video src={item.src} muted loop autoPlay style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                  )}
                  
                  <div style={{ position: 'absolute', bottom: 0, left: 0, right: 0, background: 'rgba(0,0,0,0.8)', padding: '12px' }}>
                    <div style={{ fontSize: '13px', fontWeight: 'bold' }}>{item.title || 'Без назви'}</div>
                    <div style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>{item.subtitle}</div>
                    
                    <button 
                      onClick={async () => {
                        if (confirm("Видалити це медіа?")) {
                          await fetch("/api/admin/gallery", {
                            method: "DELETE",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ id: item.id })
                          });
                          fetch("/api/gallery").then(r => r.json()).then(gData => setGallery(gData.gallery || []));
                        }
                      }}
                      style={{ marginTop: '8px', width: '100%', padding: '6px', background: 'rgba(255,0,0,0.2)', border: '1px solid rgba(255,0,0,0.5)', color: '#ff6b6b', borderRadius: '4px', cursor: 'pointer', fontSize: '11px' }}
                    >
                      Видалити
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ═══ TAB 5: SETTINGS ═══ */}
        {activeTab === "settings" && (
          <div>
            <h2 style={{ fontSize: '24px', marginBottom: '24px' }}>Контакти на сайті</h2>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', maxWidth: '600px' }}>
              <div>
                <label style={{ display: 'block', fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '8px' }}>Телефон</label>
                <input 
                  type="text" 
                  value={settings.phone} 
                  onChange={e => setSettings({...settings, phone: e.target.value})}
                  style={{ width: '100%', padding: '16px', background: 'transparent', border: '1px solid var(--border-dark)', color: 'white', borderRadius: '8px' }}
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '8px' }}>Email</label>
                <input 
                  type="text" 
                  value={settings.email} 
                  onChange={e => setSettings({...settings, email: e.target.value})}
                  style={{ width: '100%', padding: '16px', background: 'transparent', border: '1px solid var(--border-dark)', color: 'white', borderRadius: '8px' }}
                />
              </div>
              
              <h2 style={{ fontSize: '24px', margin: '24px 0 8px 0' }}>Головна сторінка</h2>
              <div>
                <label style={{ display: 'block', fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '8px' }}>Заголовок головної сторінки (можна використовувати &lt;br/&gt; і &lt;em&gt;текст&lt;/em&gt;)</label>
                <input 
                  type="text" 
                  value={settings.hero_title} 
                  onChange={e => setSettings({...settings, hero_title: e.target.value})}
                  style={{ width: '100%', padding: '16px', background: 'transparent', border: '1px solid var(--border-dark)', color: 'white', borderRadius: '8px' }}
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '8px' }}>Опис головної сторінки</label>
                <textarea 
                  value={settings.hero_description} 
                  onChange={e => setSettings({...settings, hero_description: e.target.value})}
                  style={{ width: '100%', padding: '16px', background: 'transparent', border: '1px solid var(--border-dark)', color: 'white', borderRadius: '8px', minHeight: '80px' }}
                />
              </div>
              <div className="input-group">
                <label className="input-label" style={{ color: 'var(--text-secondary)', marginBottom: '8px', display: 'block' }}>Адреса</label>
                <input type="text" value={settings.address} onChange={e => setSettings({...settings, address: e.target.value})} style={{ width: '100%', padding: '16px', background: 'transparent', border: '1px solid var(--border-dark)', color: 'white' }} />
              </div>

              <div className="input-group" style={{ marginTop: '32px' }}>
                <h3 style={{ fontSize: '18px', marginBottom: '16px' }}>Графік роботи</h3>
                
                <label className="input-label" style={{ color: 'var(--text-secondary)', marginBottom: '8px', display: 'block' }}>Доступні години для запису (через кому)</label>
                <input 
                  type="text" 
                  value={settings.time_slots} 
                  onChange={e => setSettings({...settings, time_slots: e.target.value})} 
                  placeholder="10:00, 11:00, 12:00, 13:00, 14:00, 15:00, 16:00, 17:00, 18:00, 19:00"
                  style={{ width: '100%', padding: '16px', background: 'transparent', border: '1px solid var(--border-dark)', color: 'white', marginBottom: '16px' }} 
                />

                <label className="input-label" style={{ color: 'var(--text-secondary)', marginBottom: '8px', display: 'block' }}>Глобальні вихідні (для всього салону, формат YYYY-MM-DD)</label>
                <input 
                  type="text" 
                  value={settings.days_off} 
                  onChange={e => setSettings({...settings, days_off: e.target.value})} 
                  placeholder="2026-07-20, 2026-07-21"
                  style={{ width: '100%', padding: '16px', background: 'transparent', border: '1px solid var(--border-dark)', color: 'white' }} 
                />
              </div>

              <button className="btn-primary" onClick={saveSettings} style={{ marginTop: '24px', width: '100%' }} disabled={savingSettings}>
                {savingSettings ? 'ЗБЕРЕЖЕННЯ...' : 'ЗБЕРЕГТИ НАЛАШТУВАННЯ'}
              </button>
            </div>
          </div>
        )}

      </div>
    </main>
  );
}

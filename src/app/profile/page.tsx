"use client";
import { useSession, signOut } from "next-auth/react";
import { useEffect, useState } from "react";
import { redirect } from "next/navigation";
import Link from "next/link";
import { IconImage, IconClock } from "@/components/Icons";

const STATUS_LABEL: Record<string, { text: string; cls: string }> = {
  active: { text: 'Заплановано', cls: 'info' },
  completed: { text: 'Виконано', cls: 'ok' },
  no_show: { text: 'Не відбувся', cls: 'danger' },
  cancelled: { text: 'Скасовано', cls: 'muted' },
};

export default function ProfilePage() {
  const { data: session, status } = useSession();
  const [bookings, setBookings] = useState<any[]>([]);
  const [stats, setStats] = useState({ visits: 0, spent: 0, upcoming: 0 });
  const [staffLink, setStaffLink] = useState<{ href: string; label: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [customAvatar, setCustomAvatar] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [theme, setTheme] = useState("classic");
  const [installPrompt, setInstallPrompt] = useState<any>(null);
  const [isInstalled, setIsInstalled] = useState(false);

  useEffect(() => {
    const savedTheme = localStorage.getItem("eleven-theme") || "classic";
    setTheme(savedTheme);

    if (window.matchMedia('(display-mode: standalone)').matches || (window.navigator as any).standalone === true) {
      setIsInstalled(true);
    }

    const handleAppInstalled = () => {
      setIsInstalled(true);
      setInstallPrompt(null);
    };
    window.addEventListener('appinstalled', handleAppInstalled);

    const handleBeforeInstallPrompt = (e: any) => {
      e.preventDefault();
      setInstallPrompt(e);
    };
    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);

    return () => {
      window.removeEventListener('appinstalled', handleAppInstalled);
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    };
  }, []);

  const changeTheme = (newTheme: string) => {
    setTheme(newTheme);
    localStorage.setItem("eleven-theme", newTheme);
    document.documentElement.classList.remove("theme-wood", "theme-warm");
    if (newTheme === "dark-wood") {
      document.documentElement.classList.add("theme-wood");
    } else if (newTheme === "warm-luxury") {
      document.documentElement.classList.add("theme-warm");
    }
    window.dispatchEvent(new Event("eleven-theme-change"));
  };

  const handleInstallClick = async () => {
    if (!installPrompt) return;
    installPrompt.prompt();
    const { outcome } = await installPrompt.userChoice;
    if (outcome === 'accepted') {
      setInstallPrompt(null);
    }
  };

  useEffect(() => {
    if (status === "unauthenticated") {
      redirect("/");
    }
    if (status === "authenticated" && session?.user?.email) {
      // Fetch bookings (сервер бере email виключно із захищеної сесії)
      fetch("/api/bookings/user")
        .then(res => res.json())
        .then(data => {
          setBookings(data.bookings || []);
          if (data.stats) setStats(data.stats);
          setLoading(false);
        })
        .catch(() => setLoading(false));

      // Fetch custom avatar
      fetch("/api/profile/avatar")
        .then(res => res.json())
        .then(data => {
          if (data.avatarUrl) setCustomAvatar(data.avatarUrl);
        });

      // Співробітникам показуємо вхід у їхній розділ — роль визначає сервер
      fetch("/api/staff/session")
        .then(res => res.json())
        .then(data => {
          if (!data.signedIn) return setStaffLink(null);
          const adminPerms = ['bookings.view.all', 'clients.view', 'payroll.view.all', 'inventory.view'];
          if (data.permissions?.some((p: string) => adminPerms.includes(p))) {
            setStaffLink({ href: '/admin', label: 'Панель керування' });
          } else if (data.permissions?.length) {
            setStaffLink({ href: '/staff', label: 'Мій кабінет співробітника' });
          }
        })
        .catch(() => setStaffLink(null));
    }
  }, [status, session]);

  const handleAvatarUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files || e.target.files.length === 0) return;
    setUploading(true);
    const formData = new FormData();
    formData.append("file", e.target.files[0]);

    try {
      const res = await fetch("/api/profile/avatar", {
        method: "POST",
        body: formData,
      });
      const data = await res.json();
      if (data.success) {
        setCustomAvatar(data.avatarUrl);
      }
    } catch (err) {
      console.error(err);
    } finally {
      setUploading(false);
    }
  };

  if (status === "loading" || loading) {
    return <div style={{ paddingTop: '160px', textAlign: 'center', color: 'var(--text-secondary)' }}>Завантаження...</div>;
  }

  const displayAvatar = customAvatar || session?.user?.image;

  return (
    <main>
      <div className="container" style={{ paddingTop: '160px', paddingBottom: '100px', minHeight: '80vh' }}>
        <h1 style={{ fontFamily: 'var(--font-serif)', fontSize: '48px', marginBottom: '40px' }}>Профіль</h1>
        
        <div className="grid-2">
          {/* User Info */}
          <div>
            <div style={{ padding: '32px', border: '1px solid var(--border-dark)', borderRadius: '16px', background: 'rgba(255,255,255,0.02)' }}>
              
              <div style={{ position: 'relative', width: '80px', height: '80px', marginBottom: '20px' }}>
                {displayAvatar && (
                  <img src={displayAvatar} alt="Avatar" style={{ width: '80px', height: '80px', borderRadius: '50%', objectFit: 'cover' }} />
                )}
                <label style={{
                  position: 'absolute', bottom: 0, right: -10, background: 'var(--accent)', color: 'var(--on-accent)',
                  width: '28px', height: '28px', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center',
                  cursor: 'pointer', border: '2px solid var(--bg-base)', opacity: uploading ? 0.5 : 1
                }} title={uploading ? 'Завантаження…' : 'Змінити фото'}>
                  {uploading ? <IconClock size={14} /> : <IconImage size={14} />}
                  <input type="file" accept="image/*" style={{ display: 'none' }} onChange={handleAvatarUpload} disabled={uploading} />
                </label>
              </div>

              <h2 style={{ fontSize: '24px', marginBottom: '8px' }}>{session?.user?.name}</h2>
              <p style={{ color: 'var(--text-secondary)', marginBottom: '32px' }}>{session?.user?.email}</p>
              
              {staffLink && (
                <Link href={staffLink.href} style={{ display: 'block', width: '100%', marginBottom: '16px' }}>
                  <button className="btn-primary" style={{ width: '100%' }}>{staffLink.label}</button>
                </Link>
              )}

              <button 
                onClick={() => signOut({ callbackUrl: '/' })} 
                className="btn-outline"
                style={{ width: '100%', marginBottom: '32px' }}
              >
                <span>Вийти з акаунту</span>
              </button>

              <div style={{ padding: '24px', background: 'rgba(255, 255, 255, 0.03)', borderRadius: '16px', border: '1px solid var(--border-dark)', marginBottom: '32px' }}>
                <h4 style={{ fontSize: '14px', textTransform: 'uppercase', letterSpacing: '1px', marginBottom: '16px', color: 'var(--text-secondary)' }}>Налаштування</h4>
                
                <div style={{ marginBottom: '24px' }}>
                  <div style={{ fontSize: '13px', fontWeight: '600', marginBottom: '12px', color: 'var(--text-primary)' }}>Оберіть стиль та атмосферу інтерфейсу:</div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '12px' }}>
                    <div 
                      onClick={() => changeTheme('classic')}
                      style={{ 
                        padding: '16px 12px', 
                        borderRadius: '14px', 
                        border: theme === 'classic' ? '2px solid white' : '1px solid var(--border-dark)', 
                        background: theme === 'classic' ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.3)', 
                        color: 'white', 
                        cursor: 'pointer',
                        textAlign: 'center',
                        transition: 'all 0.3s'
                      }}
                    >
                      <div style={{ height: '26px', borderRadius: '8px', marginBottom: '10px', background: 'linear-gradient(135deg, #0B0B0C, #D4AF57)' }} />
                      <div style={{ fontSize: '13px', fontWeight: '700', marginBottom: '4px' }}>Класична</div>
                      <div style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>Графіт і латунь</div>
                    </div>
                    
                    <div 
                      onClick={() => changeTheme('dark-wood')}
                      style={{ 
                        padding: '16px 12px', 
                        borderRadius: '14px', 
                        border: theme === 'dark-wood' ? '2px solid #BFAEA4' : '1px solid var(--border-dark)', 
                        background: theme === 'dark-wood' ? 'rgba(191,174,164,0.15)' : 'rgba(0,0,0,0.3)', 
                        color: 'white', 
                        cursor: 'pointer',
                        textAlign: 'center',
                        transition: 'all 0.3s'
                      }}
                    >
                      <div style={{ height: '26px', borderRadius: '8px', marginBottom: '10px', background: 'linear-gradient(135deg, #0C0907, #D9A441)' }} />
                      <div style={{ fontSize: '13px', fontWeight: '700', marginBottom: '4px' }}>Темне дерево</div>
                      <div style={{ fontSize: '11px', color: '#BFAEA4' }}>Благородне дерево</div>
                    </div>
                    
                    <div 
                      onClick={() => changeTheme('warm-luxury')}
                      style={{ 
                        padding: '16px 12px', 
                        borderRadius: '14px', 
                        border: theme === 'warm-luxury' ? '2px solid #E5C158' : '1px solid var(--border-dark)', 
                        background: theme === 'warm-luxury' ? 'rgba(229,193,88,0.15)' : 'rgba(0,0,0,0.3)', 
                        color: 'white', 
                        cursor: 'pointer',
                        textAlign: 'center',
                        transition: 'all 0.3s',
                        boxShadow: theme === 'warm-luxury' ? '0 0 20px rgba(229,193,88,0.2)' : 'none'
                      }}
                    >
                      <div style={{ height: '26px', borderRadius: '8px', marginBottom: '10px', background: 'linear-gradient(135deg, #100C09, #E5C158)' }} />
                      <div style={{ fontSize: '13px', fontWeight: '700', color: '#E5C158', marginBottom: '4px' }}>Тепла Caramel</div>
                      <div style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>Преміальна атмосфера</div>
                    </div>
                  </div>
                </div>

                {!isInstalled && installPrompt && (
                  <div>
                    <div style={{ fontSize: '12px', marginBottom: '8px' }}>Додаток</div>
                    <button 
                      onClick={handleInstallClick} 
                      className="btn-primary"
                      style={{ width: '100%', fontSize: '12px', padding: '8px' }}
                    >
                      Встановити веб-додаток
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Bookings */}
          <div>
            <h3 style={{ fontFamily: 'var(--font-serif)', fontSize: '28px', marginBottom: '24px' }}>Твої візити</h3>

            {stats.visits > 0 && (
              <div className="stat-grid" style={{ marginBottom: '28px' }}>
                <div className="stat">
                  <div className="stat-label">Візитів</div>
                  <div className="stat-value">{stats.visits}</div>
                </div>
                <div className="stat">
                  <div className="stat-label">Витрачено</div>
                  <div className="stat-value accent">{Math.round(stats.spent).toLocaleString('uk-UA')} грн</div>
                </div>
              </div>
            )}

            {bookings.length === 0 ? (
              <div className="empty-state">
                У вас ще немає записів.
                <br />
                <br />
                <Link href="/" style={{ color: 'var(--accent-strong)' }}>Записатися зараз</Link>
              </div>
            ) : (
              bookings.map((b: any) => {
                const label = STATUS_LABEL[b.status] || STATUS_LABEL.active;
                return (
                  <div key={b.id} className="booking-item">
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', alignItems: 'flex-start' }}>
                      <div className="booking-item-date">
                        {new Date(b.date).toLocaleDateString('uk-UA', { weekday: 'long', day: 'numeric', month: 'long' })} о {b.timeSlot}
                      </div>
                      <span className={`badge ${label.cls}`}>{label.text}</span>
                    </div>
                    <div className="booking-item-barber" style={{ marginBottom: '8px' }}>
                      {b.serviceName}
                      {b.barberName ? ` · ${b.barberName}` : ''}
                    </div>
                    <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                      <span className="chip">Талон #{b.id}</span>
                      {b.servicePrice && <span className="chip accent">{b.servicePrice}</span>}
                      {b.rating && <span className="chip accent">Ваша оцінка: {b.rating}</span>}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </main>
  );
}

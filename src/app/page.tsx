"use client";

import { useState, useEffect, useRef } from "react";
import { format, addDays } from "date-fns";
import { uk } from "date-fns/locale";
import { useSession, signIn } from "next-auth/react";

interface Barber {
  id: string;
  name: string;
  title: string;
  image_base64: string | null;
  days_off?: string;
};

function useFadeIn() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          el.classList.add("visible");
          observer.unobserve(el);
        }
      },
      { threshold: 0.15 }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return ref;
}

export default function Home() {
  const { data: session } = useSession();
  
  const [barbers, setBarbers] = useState<Barber[]>([]);
  const [selectedBarber, setSelectedBarber] = useState("");
  const [selectedDate, setSelectedDate] = useState("");
  const [availableSlots, setAvailableSlots] = useState<{time: string, available: boolean}[]>([]);
  const [selectedSlot, setSelectedSlot] = useState("");
  const [daysOff, setDaysOff] = useState<string[]>([]);
  const [isPromoOpen, setIsPromoOpen] = useState(false);
  const [services, setServices] = useState<any[]>([]);
  const [selectedService, setSelectedService] = useState<any | null>(null);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [message, setMessage] = useState<{type: "error"|"success", text: string} | null>(null);
  const [cancelId, setCancelId] = useState<number | null>(null);
  const [activeBookings, setActiveBookings] = useState<any[]>([]);

  const [isVerified, setIsVerified] = useState(false);
  const [verifyCode, setVerifyCode] = useState("");
  const [isCheckingVerify, setIsCheckingVerify] = useState(true);
  
  const [heroTitle, setHeroTitle] = useState("Твій стиль.<br/><em>Твої правила.</em>");
  const [heroDescription, setHeroDescription] = useState("Не ховайся від світу. Дивись йому прямо в очі. Запишись онлайн за 1 хвилину.");

  const bookingRef = useFadeIn();

  const dates = Array.from({ length: 14 }, (_, i) => format(addDays(new Date(), i), 'yyyy-MM-dd'));

  useEffect(() => {
    // Fetch barbers from DB
    fetch("/api/admin/barbers")
      .then(r => r.json())
      .then(data => {
        if (data.barbers && data.barbers.length > 0) {
          setBarbers(data.barbers);
        }
      });
      
    // Fetch settings
    fetch("/api/admin/settings")
      .then(r => r.json())
      .then(data => {
        if (data.days_off) {
          const disabledDays = data.days_off.split(',').map((d: string) => d.trim()).filter(Boolean);
          setDaysOff(disabledDays);
        }
        if (data.hero_title) setHeroTitle(data.hero_title);
        if (data.hero_description) setHeroDescription(data.hero_description);
      });
  }, []);

  useEffect(() => {
    fetch("/api/services?barberId=" + (selectedBarber || "all"))
      .then(r => r.json())
      .then(data => {
        const list = data.services || [];
        setServices(list);
        if (!selectedService && list.length > 0) {
          setSelectedService(list[0]);
        }
      })
      .catch(() => {});
  }, [selectedBarber]);

  const fetchUserBookings = async () => {
    if (!session?.user?.email) return;
    try {
      const res = await fetch("/api/bookings?action=user_bookings&email=" + session.user.email);
      const data = await res.json();
      if (data.bookings) setActiveBookings(data.bookings);
    } catch(e) {}
  };

  const checkVerification = async () => {
    if (!session?.user?.email) return;
    try {
      const res = await fetch("/api/user/status?email=" + session.user.email);
      const data = await res.json();
      if (data.isVerified) {
        setIsVerified(true);
      } else {
        setVerifyCode(data.code);
        setIsVerified(false);
      }
    } catch(e) {} finally {
      setIsCheckingVerify(false);
    }
  };

  useEffect(() => {
    if (session?.user?.email) {
      checkVerification();
      fetchUserBookings();
    }
  }, [session]);

  useEffect(() => {
    let interval: any;
    if (session?.user?.email && !isVerified && !isCheckingVerify) {
      interval = setInterval(() => {
        checkVerification();
      }, 3000);
    }
    return () => clearInterval(interval);
  }, [session, isVerified, isCheckingVerify]);

  useEffect(() => {
    if (selectedBarber && selectedDate) {
      const duration = selectedService?.duration || 60;
      fetch("/api/bookings?action=slots&barberId=" + selectedBarber + "&date=" + selectedDate + "&duration=" + duration)
        .then(res => res.json())
        .then(data => {
          if (data.availableSlots) {
            setAvailableSlots(data.availableSlots);
            setSelectedSlot("");
          }
        });
    } else {
      setAvailableSlots([]);
    }
  }, [selectedBarber, selectedDate, selectedService]);

  const handleBooking = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedBarber || !selectedDate || !selectedSlot) {
      setMessage({ type: "error", text: "Выберите все поля" });
      return;
    }

    setIsSubmitting(true);
    setMessage(null);

    try {
      const res = await fetch("/api/bookings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          barberId: selectedBarber,
          date: selectedDate,
          timeSlot: selectedSlot,
          customerName: session?.user?.name || 'Customer',
          customerEmail: session?.user?.email,
          serviceId: selectedService?.id || null,
          serviceName: selectedService?.name || 'Стрижка',
          servicePrice: selectedService?.price || '',
          duration: selectedService?.duration || 60
        })
      });
      const data = await res.json();
      if (!res.ok) {
        setMessage({ type: "error", text: data.error || "Ошибка" });
      } else {
        setMessage({ type: "success", text: "Вы успешно записаны!" });
        
        // Оновлюємо доступні слоти після запису
        const duration = selectedService?.duration || 60;
        fetch("/api/bookings?action=slots&barberId=" + selectedBarber + "&date=" + selectedDate + "&duration=" + duration)
          .then(res => res.json())
          .then(data => {
            if (data.availableSlots) {
              setAvailableSlots(data.availableSlots);
            }
          });
          
        setSelectedSlot("");
        fetchUserBookings();
      }
    } catch (error) {
      setMessage({ type: "error", text: "Ошибка сети" });
    } finally {
      setIsSubmitting(false);
    }
  };

  const confirmCancel = async () => {
    if (!cancelId) return;
    try {
      const res = await fetch("/api/bookings/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: cancelId, customerEmail: session?.user?.email })
      });
      if (res.ok) {
        fetchUserBookings();
        setMessage({ type: "success", text: "Запис скасовано." });
        
        // Оновлюємо доступні слоти, якщо користувач зараз дивиться на якийсь день
        if (selectedBarber && selectedDate) {
          const duration = selectedService?.duration || 60;
          fetch("/api/bookings?action=slots&barberId=" + selectedBarber + "&date=" + selectedDate + "&duration=" + duration)
            .then(r => r.json())
            .then(data => {
              if (data.availableSlots) setAvailableSlots(data.availableSlots);
            });
        }
      }
    } catch(e) {}
    setCancelId(null);
  };

  const cancelBooking = (id: number) => {
    setCancelId(id);
  };

  return (
    <main>
      {/* ═══ HERO ═══ */}
      <div className="container">
        <section className="hero">

          <div className="hero-eyebrow">Eleven Barbershop · Україна</div>
          <h1 dangerouslySetInnerHTML={{ __html: heroTitle }} />
          <p className="hero-description">
            {heroDescription}
          </p>
          <div className="hero-cta" style={{ display: 'flex', gap: '16px', flexWrap: 'wrap', justifyContent: 'center' }}>
            <button
              onClick={() => document.getElementById('booking')?.scrollIntoView({ behavior: 'smooth' })}
              className="btn-outline"
            >
              <span>ЗАПИСАТИСЬ ОНЛАЙН</span>
            </button>
          </div>
        </section>
      </div>

      {/* ═══ WAVE DIVIDER ═══ */}
      <div className="wave-container">
        <svg viewBox="0 0 2880 100" preserveAspectRatio="none" className="animated-wave" shapeRendering="geometricPrecision">
          <path fill="#ffffff" d="M0,50 C240,100 480,100 720,50 C960,0 1200,0 1440,50 C1680,100 1920,100 2160,50 C2400,0 2640,0 2880,50 L2880,100 L0,100 Z"></path>
        </svg>
      </div>

      {/* ═══ BOOKING ═══ */}
      <section id="booking" className="light-section">
        <div className="container">
          <div className="grid-2 fade-in-section" ref={bookingRef}>
            <div>
              <h2 className="booking-heading">Забронювати візит</h2>
              
              {!session ? (
                <div>
                  <p className="booking-subtext">
                    Для запису необхідно авторизуватись через Google. Це захищає систему від спаму та економить ваш час при бронюванні.
                  </p>
                  <button 
                    onClick={() => signIn("google")} 
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '12px',
                      background: '#FFFFFF',
                      color: '#120D0A',
                      border: '1px solid #E5E5E5',
                      padding: '16px 28px',
                      borderRadius: '12px',
                      fontSize: '14px',
                      fontWeight: '700',
                      letterSpacing: '0.5px',
                      cursor: 'pointer',
                      boxShadow: '0 4px 15px rgba(0,0,0,0.15)',
                      transition: 'all 0.2s ease',
                      width: '100%',
                      marginTop: '16px'
                    }}
                  >
                    <svg width="20" height="20" viewBox="0 0 24 24">
                      <path fill="#EA4335" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
                      <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.16v2.84C3.99 20.53 7.7 23 12 23z" />
                      <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.16C1.43 8.55 1 10.22 1 12s.43 3.45 1.16 4.93l3.68-2.84z" />
                      <path fill="#4285F4" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.16 7.07l3.68 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
                    </svg>
                    УВІЙТИ ЧЕРЕЗ GOOGLE
                  </button>
                </div>
              ) : isCheckingVerify ? (
                <div style={{ textAlign: 'center', padding: '40px 0', color: 'var(--text-secondary)' }}>Перевірка статусу акаунту...</div>
              ) : !isVerified ? (
                <div style={{ textAlign: 'center', padding: '40px 20px', border: '1px solid var(--border-dark)', borderRadius: '12px' }}>
                  <h3 style={{ marginBottom: '16px', fontFamily: 'var(--font-serif)', fontSize: '28px' }}>Захист від спаму</h3>
                  <p style={{ color: 'var(--text-secondary)', marginBottom: '32px', fontSize: '15px', lineHeight: '1.6' }}>
                    Для завершення реєстрації та відкриття доступу до запису, прив'яжіть свій Telegram. Це робиться лише один раз.
                  </p>
                  <a 
                    href={`https://t.me/ElevenSupportsBot?start=${verifyCode}`}
                    target="_blank"
                    className="btn-primary"
                    style={{ textDecoration: 'none', display: 'block', width: '100%', textAlign: 'center' }}
                  >
                    ПІДТВЕРДИТИ В TELEGRAM
                  </a>
                  <p style={{ fontSize: '12px', marginTop: '24px', color: 'var(--text-muted)' }}>
                    Після підтвердження в боті, ця сторінка оновиться автоматично.
                  </p>
                </div>
              ) : (
                <form onSubmit={handleBooking}>
                  {message && <div className={"message " + message.type}>{message.text}</div>}
                  
                  <div className="input-group">
                    <label className="input-label">Майстер</label>
                    <div className="date-picker-scroll">
                      {barbers.map(b => {
                        const isLilya = b.name.toLowerCase().includes('ліл') || b.name.toLowerCase().includes('лил') || b.title.toLowerCase().includes('топ');
                        return (
                          <div
                            key={b.id}
                            onClick={() => { setSelectedBarber(b.id); setSelectedDate(""); setSelectedSlot(""); setAvailableSlots([]); }}
                            style={{
                              flex: '0 0 auto',
                              minWidth: '110px',
                              padding: '12px 10px',
                              textAlign: 'center',
                              border: '1px solid',
                              borderColor: selectedBarber === b.id ? 'var(--text-primary)' : (isLilya ? '#E5C158' : 'var(--border-light)'),
                              background: selectedBarber === b.id ? 'var(--text-primary)' : 'rgba(255,255,255,0.03)',
                              color: selectedBarber === b.id ? 'var(--bg-dark)' : 'var(--text-primary)',
                              borderRadius: '12px',
                              cursor: 'pointer',
                              fontWeight: selectedBarber === b.id ? '600' : '400',
                              transition: 'all 0.3s ease',
                              fontSize: '14px',
                              display: 'flex',
                              flexDirection: 'column',
                              alignItems: 'center',
                              gap: '8px',
                              boxShadow: isLilya && selectedBarber !== b.id ? '0 0 10px rgba(229, 193, 88, 0.1)' : 'none'
                            }}
                          >
                            {b.image_base64 && <img src={b.image_base64} alt={b.name} style={{ width: '48px', height: '48px', borderRadius: '50%', objectFit: 'cover', border: isLilya && selectedBarber !== b.id ? '2px solid #E5C158' : 'none' }} />}
                            <div>
                              <div style={{ fontWeight: 500, color: isLilya && selectedBarber !== b.id ? '#E5C158' : 'inherit' }}>
                                {isLilya ? '★ ' : ''}{b.name}
                              </div>
                              <div style={{ fontSize: '10px', color: selectedBarber === b.id ? 'inherit' : (isLilya ? '#d4b353' : 'var(--text-secondary)'), marginTop: '2px', textTransform: 'uppercase', letterSpacing: '0.5px' }}>{b.title}</div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {selectedBarber && (
                    <div className="input-group">
                      <label className="input-label">Процедура (Послуга та тривалість)</label>
                      <div style={{ 
                        display: 'flex', 
                        flexDirection: 'column', 
                        gap: '8px', 
                        maxHeight: '320px', 
                        overflowY: 'auto',
                        paddingRight: '6px'
                      }} className="custom-scrollbar">
                        {services.map(s => {
                          const isSelected = selectedService?.id === s.id;
                          return (
                            <div
                              key={s.id}
                              onClick={() => { setSelectedService(s); setSelectedDate(""); setSelectedSlot(""); setAvailableSlots([]); }}
                              style={{
                                padding: '16px',
                                border: '1px solid',
                                borderColor: isSelected ? 'var(--text-primary)' : 'rgba(255,255,255,0.06)',
                                background: isSelected ? 'var(--text-primary)' : 'rgba(255,255,255,0.02)',
                                color: isSelected ? 'var(--bg-dark)' : 'var(--text-primary)',
                                borderRadius: '12px',
                                cursor: 'pointer',
                                transition: 'all 0.2s',
                                display: 'flex',
                                flexDirection: 'column',
                                gap: '10px'
                              }}
                            >
                              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px' }}>
                                <div style={{ fontWeight: isSelected ? 700 : 500, fontSize: '15px', lineHeight: 1.3, wordBreak: 'break-word' }}>
                                  {s.name}
                                </div>
                                <div style={{ 
                                  fontSize: '11px', 
                                  background: isSelected ? 'rgba(0,0,0,0.1)' : 'rgba(255,255,255,0.08)', 
                                  padding: '4px 8px', 
                                  borderRadius: '6px',
                                  whiteSpace: 'nowrap',
                                  flexShrink: 0,
                                  fontWeight: 600
                                }}>
                                  ⏱ {s.duration || 60} хв
                                </div>
                              </div>
                              
                              {s.description && (
                                <div style={{ fontSize: '12px', color: isSelected ? 'inherit' : 'rgba(255,255,255,0.7)', lineHeight: 1.4 }}>
                                  {s.description.length > 90 ? s.description.slice(0, 90) + '...' : s.description}
                                </div>
                              )}
                              
                              <div style={{ fontWeight: 600, fontSize: '14px', color: isSelected ? 'inherit' : '#E5C158', marginTop: '2px' }}>
                                {s.price}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                  
                  <div className="input-group">
                    <label className="input-label">Дата</label>
                    <div className="date-picker-scroll">
                      {dates.map(dStr => {
                        const dObj = new Date(dStr);
                        const dayName = format(dObj, "E", { locale: uk });
                        const fullDayName = format(dObj, "EEEE", { locale: uk }).toLowerCase();
                        const dayNum = format(dObj, "d");
                        const monthName = format(dObj, "MMM", { locale: uk });
                        const isSelected = selectedDate === dStr;
                        
                        let isDayOff = daysOff.includes(dStr);
                        
                        if (selectedBarber && !isDayOff) {
                          const barberData = barbers.find(b => b.id === selectedBarber);
                          if (barberData && barberData.days_off) {
                            const bOff = barberData.days_off.toLowerCase().replace(/['ʼ’]/g, '');
                            const checkDay = fullDayName.replace(/['ʼ’]/g, '');
                            if (bOff.includes(dStr) || bOff.includes(checkDay)) {
                              isDayOff = true;
                            }
                          }
                        }
                        
                        return (
                          <div 
                            key={dStr} 
                            onClick={() => selectedBarber && !isDayOff && setSelectedDate(dStr)}
                            className={`date-card ${!selectedBarber || isDayOff ? 'disabled' : ''} ${isSelected ? 'selected' : ''}`}
                          >
                            <span className="date-card-month">{monthName}</span>
                            <span className="date-card-num">{dayNum}</span>
                            <span className="date-card-day">{dayName}</span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                  
                  {availableSlots.length > 0 && (
                    <div className="input-group">
                      <label className="input-label">Час</label>
                      <div className="time-slots">
                        {availableSlots.map(slot => (
                          <div key={slot.time} onClick={() => slot.available && setSelectedSlot(slot.time)} 
                               className={"time-slot " + (!slot.available ? "disabled " : "") + (selectedSlot === slot.time ? "selected" : "")}>
                            {slot.time}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                  
                  <button type="submit" className="btn-primary" style={{ marginTop: '24px' }} disabled={isSubmitting}>
                    {isSubmitting ? 'ОБРОБКА...' : 'ПІДТВЕРДИТИ'}
                  </button>
                </form>
              )}
            </div>

            {session && (
              <div className="bookings-sidebar">
                <h3>Ваші записи</h3>
                {activeBookings.length === 0 ? (
                  <p style={{ color: 'var(--text-secondary)' }}>У вас поки що немає активних записів.</p>
                ) : (
                  activeBookings.map((b, i) => (
                    <div key={i} className="booking-item">
                      <div style={{ fontSize: '11px', color: 'var(--text-secondary)', marginBottom: '8px', textTransform: 'uppercase', letterSpacing: '1px' }}>
                        ТАЛОН: <span style={{ color: 'var(--text-primary)', fontWeight: 'bold', fontSize: '13px' }}>#{b.id}</span>
                      </div>
                      <div className="booking-item-date">{b.date} о {b.timeSlot}</div>
                      <div className="booking-item-barber">
                        Барбер: {barbers.find(x => String(x.id) === String(b.barberId))?.name || b.barberId}
                      </div>
                      <button onClick={() => cancelBooking(b.id)} className="btn-outline" style={{ padding: '10px 20px', fontSize: '10px' }}>
                        <span>Скасувати</span>
                      </button>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* CUSTOM CANCEL MODAL */}
      {cancelId && (
        <div style={{
          position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
          background: 'rgba(0,0,0,0.8)', display: 'flex', alignItems: 'center', justifyContent: 'center',
          zIndex: 9999, padding: '20px'
        }}>
          <div style={{
            background: 'var(--bg-light)', padding: '32px', borderRadius: '16px',
            maxWidth: '400px', width: '100%', textAlign: 'center', color: 'var(--text-dark)'
          }}>
            <h3 style={{ fontFamily: 'var(--font-serif)', fontSize: '24px', marginBottom: '16px' }}>Скасувати візит?</h3>
            <p style={{ color: 'var(--text-secondary)', marginBottom: '32px' }}>Ви впевнені, що хочете скасувати цей запис? Цю дію неможливо відмінити.</p>
            <div style={{ display: 'flex', gap: '12px' }}>
              <button 
                onClick={() => setCancelId(null)} 
                className="btn-outline" 
                style={{ flex: 1, padding: '16px 0', borderColor: 'var(--text-dark)', color: 'var(--text-dark)' }}
              >
                <span>Ні, залишити</span>
              </button>
              <button 
                onClick={confirmCancel} 
                className="btn-primary" 
                style={{ flex: 1, padding: '16px 0' }}
              >
                Так, скасувати
              </button>
            </div>
          </div>
        </div>
      )}

    </main>
  );
}

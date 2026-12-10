"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { IconClock } from "@/components/Icons";

interface Service {
  id: number;
  name: string;
  price: string;
  duration?: number;
  category?: string;
  barber_id?: string;
  description?: string;
}

interface Barber {
  id: string;
  name: string;
  title: string;
  image_base64: string;
}

const DEFAULT_SERVICES: Service[] = [
  // ПРЕМІУМ ТА КОМПЛЕКСИ
  { id: 1, name: "PREMIUM: [СТРИЖКА + БОРОДА + УКЛАДКА + SPA]", price: "1500 ГРН", duration: 90, category: "premium", barber_id: "all", description: "Повний королівський догляд." },
  { id: 2, name: "PREMIUM+ [РОЗШИРЕНИЙ SPA ДОГЛЯД]", price: "1700 ГРН", duration: 120, category: "premium", barber_id: "all", description: "Максимальний комплекс із релакс-масажем." },
  { id: 3, name: "КОРОЛІВСЬКЕ ГОЛІННЯ ГОЛОВИ І БОРОДИ", price: "1200 ГРН", duration: 75, category: "premium", barber_id: "all", description: "Гарячі рушники, небезпечна бритва." },
  { id: 4, name: "SPA ДЛЯ ОБЛИЧЧЯ", price: "600-700 ГРН", duration: 30, category: "premium", barber_id: "all", description: "Очищення, скрабування, зволоження та тонус шкіри." },

  // СТРИЖКИ ЧОЛОВІЧІ (Майстер)
  { id: 5, name: "ЧОЛОВІЧА СТРИЖКА [Майстер]", price: "600 ГРН", duration: 45, category: "haircuts", barber_id: "all", description: "Класична або сучасна стрижка з миттям та укладкою." },
  { id: 6, name: "ЧОЛОВІЧА СТРИЖКА НОЖИЦЯМИ [Майстер]", price: "650 ГРН", duration: 60, category: "haircuts", barber_id: "all", description: "Повністю ножична техніка." },
  { id: 7, name: "СТРИЖКА ПІД ОДНУ НАСАДКУ [Майстер]", price: "500 ГРН", duration: 30, category: "haircuts", barber_id: "all", description: "Швидка та точна стрижка машиною." },
  { id: 8, name: "ЧОЛОВІЧА СТРИЖКА + БОРОДА [Майстер]", price: "800 ГРН", duration: 60, category: "haircuts", barber_id: "all", description: "Комплексний догляд за зачіскою та бородою." },
  
  // СТРИЖКИ ЧОЛОВІЧІ (Топ/Барбер)
  { id: 9, name: "ЧОЛОВІЧА СТРИЖКА [Топ-Барбер]", price: "700 ГРН", duration: 45, category: "haircuts", barber_id: "all", description: "Класична або сучасна стрижка з миттям та укладкою від топ-майстра." },
  { id: 10, name: "ЧОЛОВІЧА СТРИЖКА НОЖИЦЯМИ [Топ-Барбер]", price: "800 ГРН", duration: 60, category: "haircuts", barber_id: "all", description: "Повністю ножична техніка від топ-майстра." },
  { id: 11, name: "ЧОЛОВІЧА СТРИЖКА + БОРОДА [Топ-Барбер]", price: "1000 ГРН", duration: 60, category: "haircuts", barber_id: "all", description: "Комплексний догляд за зачіскою та бородою від топ-майстра." },
  { id: 12, name: "СТРИЖКА + БОРОДА + КОРОЛІВСЬКЕ ГОЛІННЯ", price: "1200 ГРН", duration: 75, category: "haircuts", barber_id: "all", description: "Стрижка та традиційне гоління з розпарюванням." },
  { id: 13, name: "СТРИЖКА [ТАТО + СИН]", price: "1100 ГРН", duration: 90, category: "haircuts", barber_id: "all", description: "Спільний візит та стиль для батька і сина." },

  // БОРОДА + ГОЛІННЯ
  { id: 14, name: "МОДЕЛЮВАННЯ БОРОДИ", price: "400 ГРН", duration: 30, category: "beard", barber_id: "all", description: "Форма, контур та догляд преміальною олією." },
  { id: 15, name: "КАМУФЛЯЖ БОРОДИ", price: "550-650 ГРН", duration: 30, category: "beard", barber_id: "all", description: "Тонування сивини та природна густота." },
  { id: 16, name: "КАМУФЛЯЖ ГОЛОВИ", price: "600-700 ГРН", duration: 45, category: "beard", barber_id: "all", description: "Природне маскування сивини на волоссі." },
  { id: 17, name: "ГОЛІННЯ ШЕЙВЕРОМ", price: "450 ГРН", duration: 30, category: "beard", barber_id: "all", description: "Ідеально гладке гоління." },
  { id: 18, name: "КОРОЛІВСЬКЕ ГОЛІННЯ ГОЛОВИ", price: "700 ГРН", duration: 45, category: "beard", barber_id: "all", description: "Традиційне гоління голови небезпечною бритвою." },

  // ДОДАТКОВО
  { id: 19, name: "ДИТЯЧА СТРИЖКА [Майстер]", price: "500 ГРН", duration: 45, category: "additional", barber_id: "all", description: "Для юних джентльменів до 12 років." },
  { id: 20, name: "ДИТЯЧА СТРИЖКА [Топ-Барбер]", price: "600 ГРН", duration: 45, category: "additional", barber_id: "all", description: "Для юних джентльменів до 12 років від топ-майстра." },
  { id: 21, name: "ОКАНТОВКА | КОРЕКЦІЯ", price: "250 ГРН", duration: 20, category: "additional", barber_id: "all", description: "Оновлення контуру стрижки або бороди." },
  { id: 22, name: "WAX | ДЕПІЛЯЦІЯ [ВУСА, ШИЯ, ВУХА]", price: "200-250 ГРН", duration: 15, category: "additional", barber_id: "all", description: "Видалення небажаного волосся гарячим воском." }
];

const CATEGORIES = [
  { id: "haircuts", title: "СТРИЖКИ ЧОЛОВІЧІ", subtitle: "Бездоганна техніка та сучасні форми" },
  { id: "beard", title: "БОРОДА ТА ГОЛІННЯ", subtitle: "Традиції небезпечної бритви та моделювання" },
  { id: "premium", title: "ПРЕМІУМ ТА КОМПЛЕКСИ", subtitle: "Повний релакс та королівський догляд" },
  { id: "additional", title: "ДОДАТКОВІ ПОСЛУГИ", subtitle: "Деталі, що формують завершений образ" }
];

export default function PricePage() {
  const [services, setServices] = useState<Service[]>(DEFAULT_SERVICES);
  const [barbers, setBarbers] = useState<Barber[]>([]);
  const [selectedBarber, setSelectedBarber] = useState<string>("all");
  const [selectedCategory, setSelectedCategory] = useState<string>("all");

  useEffect(() => {
    Promise.all([
      fetch("/api/services").then(r => r.json()),
      fetch("/api/admin/barbers").then(r => r.json())
    ]).then(([sData, bData]) => {
      if (sData.services && sData.services.length > 0) {
        setServices(sData.services);
      }
      setBarbers(bData.barbers || []);
    }).catch(() => {
      // Залишаємо DEFAULT_SERVICES
    });
  }, []);

  const getServicesForCategory = (catId: string) => {
    return services.filter(s => {
      const matchesBarber = selectedBarber === "all" || s.barber_id === "all" || s.barber_id === selectedBarber;
      const matchesCat = s.category === catId;
      return matchesBarber && matchesCat;
    });
  };

  return (
    <main>
      <div className="container" style={{ paddingTop: '150px', paddingBottom: '80px' }}>
        <section className="page-hero" style={{ textAlign: 'center', marginBottom: '40px' }}>
          <div style={{ fontSize: '12px', textTransform: 'uppercase', letterSpacing: '2px', color: 'var(--text-secondary)', marginBottom: '8px' }}>
            Eleven Barbershop · Меню послуг
          </div>
          <h1 style={{ fontFamily: 'var(--font-serif)', fontSize: '52px', marginBottom: '16px' }}>
            Прайс-лист та Тривалість
          </h1>
          <p style={{ fontSize: '18px', color: 'var(--text-secondary)', maxWidth: '640px', margin: '0 auto' }}>
            Повний перелік процедур, час виконання та вартість. Оберіть майстра, щоб переглянути персональний прайс.
          </p>
        </section>

        {/* BARBER FILTER PILLS */}
        {barbers.length > 0 && (
          <div style={{ marginBottom: '32px' }}>
            <div style={{ fontSize: '13px', color: 'var(--text-secondary)', marginBottom: '12px', textAlign: 'center', textTransform: 'uppercase', letterSpacing: '1px' }}>
              Фільтр за майстром:
            </div>
            <div style={{ display: 'flex', justifyContent: 'center', gap: '10px', flexWrap: 'wrap' }}>
              <button
                onClick={() => setSelectedBarber("all")}
                style={{
                  padding: '10px 20px',
                  borderRadius: '30px',
                  fontSize: '14px',
                  background: selectedBarber === "all" ? 'var(--text-primary)' : 'rgba(255,255,255,0.05)',
                  color: selectedBarber === "all" ? 'var(--bg-dark)' : 'var(--text-primary)',
                  border: selectedBarber === "all" ? '1px solid var(--text-primary)' : '1px solid var(--border-dark)',
                  cursor: 'pointer',
                  fontWeight: selectedBarber === "all" ? '700' : '500',
                  transition: 'all 0.2s'
                }}
              >
                Усі майстри
              </button>
              {barbers.map(b => (
                <button
                  key={b.id}
                  onClick={() => setSelectedBarber(String(b.id))}
                  style={{
                    padding: '8px 18px',
                    borderRadius: '30px',
                    fontSize: '14px',
                    background: selectedBarber === String(b.id) ? 'var(--text-primary)' : 'rgba(255,255,255,0.05)',
                    color: selectedBarber === String(b.id) ? 'var(--bg-dark)' : 'var(--text-primary)',
                    border: selectedBarber === String(b.id) ? '1px solid var(--text-primary)' : '1px solid var(--border-dark)',
                    cursor: 'pointer',
                    fontWeight: selectedBarber === String(b.id) ? '700' : '500',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                    transition: 'all 0.2s'
                  }}
                >
                  {b.image_base64 && <img src={b.image_base64} alt={b.name} style={{ width: '22px', height: '22px', borderRadius: '50%', objectFit: 'cover' }} />}
                  <span>{b.name} ({b.title})</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* LUXURY GLASSMORPHIC CATEGORY FILTER CAPSULE */}
        <div style={{ marginBottom: '48px', display: 'flex', justifyContent: 'center' }}>
          <div style={{
            display: "inline-flex",
            alignItems: "center",
            background: "rgba(255, 255, 255, 0.04)",
            border: "1px solid rgba(229, 193, 88, 0.3)",
            borderRadius: "50px",
            padding: "6px",
            gap: "6px",
            boxShadow: "0 8px 32px rgba(0, 0, 0, 0.4)",
            backdropFilter: "blur(16px)",
            maxWidth: "100%",
            overflowX: "auto"
          }}>
            {[
              { id: "all", label: "Весь прайс" },
              ...CATEGORIES.map(c => ({ id: c.id, label: c.title }))
            ].map(cat => {
              const isActive = selectedCategory === cat.id;
              return (
                <button
                  key={cat.id}
                  onClick={() => setSelectedCategory(cat.id)}
                  style={{
                    padding: "10px 22px",
                    borderRadius: "40px",
                    background: isActive ? "linear-gradient(135deg, #E5C158 0%, #C69C4E 100%)" : "transparent",
                    color: isActive ? "#120D0A" : "var(--text-secondary)",
                    border: "none",
                    cursor: "pointer",
                    fontSize: "13px",
                    fontWeight: isActive ? "700" : "500",
                    letterSpacing: "0.5px",
                    whiteSpace: "nowrap",
                    transition: "all 0.3s cubic-bezier(0.2, 0.8, 0.2, 1)",
                    boxShadow: isActive ? "0 4px 15px rgba(229, 193, 88, 0.4)" : "none"
                  }}
                  onMouseEnter={(e) => {
                    if (!isActive) {
                      e.currentTarget.style.color = "#FFF8ED";
                      e.currentTarget.style.background = "rgba(255, 255, 255, 0.06)";
                    }
                  }}
                  onMouseLeave={(e) => {
                    if (!isActive) {
                      e.currentTarget.style.color = "var(--text-secondary)";
                      e.currentTarget.style.background = "transparent";
                    }
                  }}
                >
                  {cat.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* RESTYLED ELEVEN BARBERSHOP MENU LIST */}
        <div style={{ maxWidth: '960px', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '48px' }}>
          {CATEGORIES.filter(cat => selectedCategory === "all" || selectedCategory === cat.id).map(cat => {
            const catServices = getServicesForCategory(cat.id);
            if (catServices.length === 0) return null;

            return (
              <div key={cat.id} style={{ background: 'rgba(255,255,255,0.02)', border: '1px solid var(--border-dark)', borderRadius: '20px', padding: '32px', boxShadow: '0 10px 40px rgba(0,0,0,0.2)' }}>
                {/* CATEGORY HEADER BANNER */}
                <div style={{ borderBottom: '1px solid rgba(229, 193, 88, 0.25)', paddingBottom: '16px', marginBottom: '24px' }}>
                  <h2 style={{ fontFamily: 'var(--font-serif)', fontSize: '28px', color: 'var(--text-primary)', margin: 0 }}>
                    {cat.title}
                  </h2>
                  <p style={{ color: 'var(--text-secondary)', fontSize: '14px', margin: '4px 0 0 0' }}>
                    {cat.subtitle}
                  </p>
                </div>

                {/* SERVICE ITEMS TABLE / LIST */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                  {catServices.map((s, index) => (
                    <div
                      key={s.id || index}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        flexWrap: 'wrap',
                        gap: '16px',
                        padding: '16px 20px',
                        borderRadius: '12px',
                        background: 'rgba(255,255,255,0.03)',
                        border: '1px solid rgba(255,255,255,0.05)',
                        transition: 'all 0.2s ease'
                      }}
                    >
                      {/* Left: Name + Description */}
                      <div style={{ flex: '1 1 300px' }}>
                        <div style={{ fontSize: '16px', fontWeight: 700, color: 'var(--text-primary)', letterSpacing: '0.3px' }}>
                          {s.name}
                        </div>
                        {s.description && (
                          <div style={{ fontSize: '13px', color: 'var(--text-secondary)', marginTop: '4px' }}>
                            {s.description}
                          </div>
                        )}
                      </div>

                      {/* Middle: Duration Badge */}
                      <span className="chip accent">
                        <IconClock size={12} /> {s.duration || 60} хв
                      </span>

                      {/* Right: Price + Booking Button */}
                      <div style={{ display: 'flex', alignItems: 'center', gap: '20px' }}>
                        <div style={{ fontFamily: 'var(--font-serif)', fontSize: '22px', fontWeight: 700, color: 'var(--accent-strong)', minWidth: '120px', textAlign: 'right' }}>
                          {s.price}
                        </div>
                        <Link
                          href="/#booking"
                          style={{
                            textDecoration: 'none',
                            padding: '11px 22px',
                            borderRadius: '30px',
                            background: 'linear-gradient(135deg, var(--accent-strong), var(--accent))',
                            color: 'var(--on-accent)',
                            fontSize: '13px',
                            fontWeight: 700,
                            letterSpacing: '0.5px',
                            boxShadow: '0 4px 15px rgba(0,0,0,0.3)',
                            whiteSpace: 'nowrap'
                          }}
                        >
                          Записатись
                        </Link>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </main>
  );
}

"use client";

import { useState, useEffect, useRef, useId, Fragment, type ReactNode } from "react";
import Link from "next/link";
import { format, addDays } from "date-fns";
import { uk } from "date-fns/locale";
import { useSession, signIn } from "next-auth/react";
import {
  IconCalendar,
  IconCheck,
  IconClock,
  IconScissors,
  IconSnowflake,
  IconSparkles,
  IconStarFilled,
} from "@/components/Icons";

interface Barber {
  id: string;
  name: string;
  title: string;
  image_base64: string | null;
  days_off?: string;
}

interface DayAvailability {
  date: string;
  working: boolean;
  freeCount: number;
}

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
      { threshold: 0.1 }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return ref;
}

/** Безпечний рендер заголовка без dangerouslySetInnerHTML: підтримує лише <br/> та <em>…</em>. */
function renderSafeHeroTitle(raw: string): ReactNode {
  const tokens = String(raw || "").split(/(<br\s*\/?>|<em>[\s\S]*?<\/em>)/gi);
  return tokens.map((part, idx) => {
    if (!part) return null;
    if (/^<br\s*\/?>$/i.test(part)) return <br key={idx} />;
    const emMatch = part.match(/^<em>([\s\S]*?)<\/em>$/i);
    if (emMatch) {
      const inner = emMatch[1].replace(/<[^>]*>/g, "");
      return <em key={idx}>{inner}</em>;
    }
    return <Fragment key={idx}>{part.replace(/<[^>]*>/g, "")}</Fragment>;
  });
}

export default function Home() {
  const { data: session } = useSession();

  const [barbers, setBarbers] = useState<Barber[]>([]);
  const [selectedBarber, setSelectedBarber] = useState("");
  const [selectedDate, setSelectedDate] = useState("");
  const [calendarDays, setCalendarDays] = useState<Record<string, DayAvailability>>({});
  const [availableSlots, setAvailableSlots] = useState<{ time: string; available: boolean }[]>([]);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [slotDayOff, setSlotDayOff] = useState(false);
  const [selectedSlot, setSelectedSlot] = useState("");
  const [daysOff, setDaysOff] = useState<string[]>([]);
  const [services, setServices] = useState<any[]>([]);
  const [selectedService, setSelectedService] = useState<any | null>(null);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [message, setMessage] = useState<{ type: "error" | "success"; text: string } | null>(null);
  const [cancelId, setCancelId] = useState<number | null>(null);
  const [activeBookings, setActiveBookings] = useState<any[]>([]);

  const [isVerified, setIsVerified] = useState(false);
  const [verifyCode, setVerifyCode] = useState("");
  const [isCheckingVerify, setIsCheckingVerify] = useState(true);

  const [heroTitle, setHeroTitle] = useState("Твій стиль.<br/><em>Твої правила.</em>");
  const [heroDescription, setHeroDescription] = useState(
    "Не ховайся від світу. Дивись йому прямо в очі. Запишись онлайн за 1 хвилину."
  );
  const [festiveEnabled, setFestiveEnabled] = useState(true);

  const bookingRef = useFadeIn();
  const cancelDialogRef = useRef<HTMLDialogElement>(null);
  const cancelTitleId = useId();

  const dates = Array.from({ length: 14 }, (_, i) => format(addDays(new Date(), i), "yyyy-MM-dd"));

  useEffect(() => {
    fetch("/api/admin/barbers")
      .then((r) => r.json())
      .then((data) => {
        if (data.barbers && data.barbers.length > 0) {
          setBarbers(data.barbers);
        }
      })
      .catch(() => {});

    fetch("/api/admin/settings")
      .then((r) => r.json())
      .then((data) => {
        if (data.days_off) {
          const disabledDays = data.days_off
            .split(",")
            .map((d: string) => d.trim())
            .filter(Boolean);
          setDaysOff(disabledDays);
        }
        if (data.hero_title) setHeroTitle(data.hero_title);
        if (data.hero_description) setHeroDescription(data.hero_description);
        if (data.festive_theme) setFestiveEnabled(data.festive_theme === "new_year");
      })
      .catch(() => {});
  }, []);

  // Завантажуємо послуги та календар робочих днів обраного майстра
  useEffect(() => {
    if (!selectedBarber) {
      setServices([]);
      setSelectedService(null);
      setCalendarDays({});
      return;
    }

    fetch("/api/services?barberId=" + selectedBarber)
      .then((r) => r.json())
      .then((data) => {
        const list = data.services || [];
        setServices(list);
        setSelectedService(list.length > 0 ? list[0] : null);
      })
      .catch(() => {});

    fetch("/api/bookings?action=calendar_days&barberId=" + selectedBarber)
      .then((r) => r.json())
      .then((data) => {
        const map: Record<string, DayAvailability> = {};
        for (const d of data.days || []) map[d.date] = d;
        setCalendarDays(map);
      })
      .catch(() => setCalendarDays({}));
  }, [selectedBarber]);

  const fetchUserBookings = async () => {
    if (!session?.user?.email) return;
    try {
      const res = await fetch("/api/bookings?action=user_bookings");
      const data = await res.json();
      if (data.bookings) setActiveBookings(data.bookings);
    } catch {}
  };

  const checkVerification = async () => {
    if (!session?.user?.email) return;
    try {
      const res = await fetch("/api/user/status");
      const data = await res.json();
      if (data.isVerified) {
        setIsVerified(true);
      } else {
        setVerifyCode(data.code);
        setIsVerified(false);
      }
    } catch {
    } finally {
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
    let interval: ReturnType<typeof setInterval> | undefined;
    if (session?.user?.email && !isVerified && !isCheckingVerify) {
      interval = setInterval(() => {
        checkVerification();
      }, 3000);
    }
    return () => {
      if (interval) clearInterval(interval);
    };
  }, [session, isVerified, isCheckingVerify]);

  useEffect(() => {
    if (selectedBarber && selectedDate) {
      const duration = selectedService?.duration || 60;
      setLoadingSlots(true);
      setSlotDayOff(false);
      fetch(
        `/api/bookings?action=slots&barberId=${selectedBarber}&date=${selectedDate}&duration=${duration}`
      )
        .then((res) => res.json())
        .then((data) => {
          setAvailableSlots(data.availableSlots || []);
          setSlotDayOff(!!data.dayOff);
          setSelectedSlot("");
        })
        .catch(() => setAvailableSlots([]))
        .finally(() => setLoadingSlots(false));
    } else {
      setAvailableSlots([]);
      setSlotDayOff(false);
    }
  }, [selectedBarber, selectedDate, selectedService]);

  // Синхронізуємо нативний <dialog> скасування + fallback light-dismiss для Safari
  useEffect(() => {
    const dialog = cancelDialogRef.current;
    if (!dialog) return;
    if (cancelId !== null) {
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [cancelId]);

  useEffect(() => {
    const dialog = cancelDialogRef.current;
    if (!dialog) return;
    const onClose = () => setCancelId(null);
    dialog.addEventListener("close", onClose);

    if (!("closedBy" in HTMLDialogElement.prototype)) {
      const outside = (e: PointerEvent) => {
        const r = dialog.getBoundingClientRect();
        return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
      };
      let pressedOutside = false;
      const onDown = (e: PointerEvent) => {
        pressedOutside = outside(e);
      };
      const onUp = (e: PointerEvent) => {
        if (pressedOutside && outside(e)) dialog.close();
      };
      dialog.addEventListener("pointerdown", onDown);
      dialog.addEventListener("pointerup", onUp);
      return () => {
        dialog.removeEventListener("close", onClose);
        dialog.removeEventListener("pointerdown", onDown);
        dialog.removeEventListener("pointerup", onUp);
      };
    }

    return () => dialog.removeEventListener("close", onClose);
  }, []);

  const handleBooking = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedBarber || !selectedDate || !selectedSlot) {
      setMessage({ type: "error", text: "Оберіть майстра, дату та зручний час." });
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
          customerName: session?.user?.name || "Customer",
          customerEmail: session?.user?.email,
          serviceId: selectedService?.id || null,
          serviceName: selectedService?.name || "Стрижка",
          servicePrice: selectedService?.price || "",
          duration: selectedService?.duration || 60,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMessage({ type: "error", text: data.error || "Помилка при бронюванні" });
      } else {
        setMessage({
          type: "success",
          text: "Ви успішно записані! Підтвердження вже надіслано в Telegram.",
        });

        const duration = selectedService?.duration || 60;
        fetch(
          `/api/bookings?action=slots&barberId=${selectedBarber}&date=${selectedDate}&duration=${duration}`
        )
          .then((r) => r.json())
          .then((d) => {
            if (d.availableSlots) setAvailableSlots(d.availableSlots);
          });

        setSelectedSlot("");
        fetchUserBookings();
      }
    } catch {
      setMessage({ type: "error", text: "Помилка мережі. Спробуйте ще раз." });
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
        body: JSON.stringify({ id: cancelId, customerEmail: session?.user?.email }),
      });
      if (res.ok) {
        fetchUserBookings();
        setMessage({ type: "success", text: "Запис скасовано. Час знову вільний." });

        if (selectedBarber && selectedDate) {
          const duration = selectedService?.duration || 60;
          fetch(
            `/api/bookings?action=slots&barberId=${selectedBarber}&date=${selectedDate}&duration=${duration}`
          )
            .then((r) => r.json())
            .then((data) => {
              if (data.availableSlots) setAvailableSlots(data.availableSlots);
            });
        }
      }
    } catch {}
    setCancelId(null);
  };

  const chosenBarberObj = barbers.find((b) => String(b.id) === String(selectedBarber));
  const stepDone = {
    barber: !!selectedBarber,
    service: !!selectedService,
    date: !!selectedDate,
    slot: !!selectedSlot,
  };

  return (
    <main>
      {/* ═══ HERO: LUXURY WINTER EDITION ═══ */}
      <div className="container">
        <section className={`hero hero-editorial ${festiveEnabled ? "hero-winter" : ""}`}>
          <div className="hero-ambient-glow" aria-hidden="true" />

          <div className={`hero-eyebrow ${festiveEnabled ? "festive-pill" : ""}`}>
            {festiveEnabled ? (
              <>
                <IconSnowflake size={13} />
                <span>Зимовий сезон · Святковий запис відкрито</span>
                <IconSparkles size={13} />
              </>
            ) : (
              <span>Eleven Barbershop · Україна</span>
            )}
          </div>

          <h1>{renderSafeHeroTitle(heroTitle)}</h1>

          <p className="hero-description">{heroDescription}</p>

          <div className="hero-cta hero-cta-row">
            <button
              type="button"
              onClick={() => document.getElementById("booking")?.scrollIntoView({ behavior: "smooth" })}
              className="btn-hero-gold"
            >
              <span>ЗАПИСАТИСЬ ОНЛАЙН</span>
            </button>
            <Link href="/price" className="btn-hero-ghost">
              ПЕРЕГЛЯНУТИ ПРАЙС
            </Link>
          </div>

          <div className="hero-highlights">
            <div className="hero-highlight-item">
              <IconScissors size={15} />
              <span>Топ-майстри та персональний підхід</span>
            </div>
            <div className="hero-highlight-item">
              <IconClock size={15} />
              <span>Бронювання за 1 хвилину</span>
            </div>
            <div className="hero-highlight-item">
              {festiveEnabled ? <IconSnowflake size={15} /> : <IconCalendar size={15} />}
              <span>{festiveEnabled ? "Святкова атмосфера та гаряча кава" : "Нагадування у Telegram за 2 години"}</span>
            </div>
          </div>
        </section>
      </div>

      {/* ═══ BOOKING STUDIO ═══ */}
      <section id="booking" className="light-section">
        <div className="container">
          <div className="booking-shell fade-in-section" ref={bookingRef}>
            <div className="booking-shell-head">
              <div>
                <div className="booking-kicker">
                  {festiveEnabled ? "✦ Святковий онлайн-запис" : "Онлайн-бронювання"}
                </div>
                <h2 className="booking-heading">Забронювати візит</h2>
              </div>

              {session && isVerified && (
                <div className="step-track" aria-label="Кроки бронювання">
                  <div className={`step-pill ${stepDone.barber ? "done" : "current"}`}>
                    <span>{stepDone.barber ? <IconCheck size={11} /> : "01"}</span> Майстер
                  </div>
                  <div className={`step-pill ${stepDone.service && stepDone.barber ? "done" : stepDone.barber ? "current" : ""}`}>
                    <span>{stepDone.service && stepDone.barber ? <IconCheck size={11} /> : "02"}</span> Послуга
                  </div>
                  <div className={`step-pill ${stepDone.date ? "done" : stepDone.barber ? "current" : ""}`}>
                    <span>{stepDone.date ? <IconCheck size={11} /> : "03"}</span> Дата
                  </div>
                  <div className={`step-pill ${stepDone.slot ? "done" : stepDone.date ? "current" : ""}`}>
                    <span>{stepDone.slot ? <IconCheck size={11} /> : "04"}</span> Час
                  </div>
                </div>
              )}
            </div>

            <div className="grid-2 booking-grid">
              <div>
                {!session ? (
                  <div className="booking-auth-card">
                    <p className="booking-subtext" style={{ marginBottom: "24px" }}>
                      Для запису авторизуйтесь через Google. Це захищає систему від спаму, зберігає історію ваших візитів
                      та дозволяє отримувати нагадування у Telegram.
                    </p>
                    <button
                      type="button"
                      onClick={() => signIn("google")}
                      className="btn-google"
                      style={{ maxWidth: "360px" }}
                    >
                      <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
                        <path
                          fill="#EA4335"
                          d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                        />
                        <path
                          fill="#34A853"
                          d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.16v2.84C3.99 20.53 7.7 23 12 23z"
                        />
                        <path
                          fill="#FBBC05"
                          d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.16C1.43 8.55 1 10.22 1 12s.43 3.45 1.16 4.93l3.68-2.84z"
                        />
                        <path
                          fill="#4285F4"
                          d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.16 7.07l3.68 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                        />
                      </svg>
                      УВІЙТИ ЧЕРЕЗ GOOGLE
                    </button>
                  </div>
                ) : isCheckingVerify ? (
                  <div style={{ textAlign: "center", padding: "48px 0", color: "var(--ink-soft)" }}>
                    Перевірка статусу акаунту…
                  </div>
                ) : !isVerified ? (
                  <div className="booking-verify-card">
                    <h3 style={{ marginBottom: "14px", fontFamily: "var(--font-serif)", fontSize: "28px" }}>
                      Захист від спаму
                    </h3>
                    <p style={{ color: "var(--ink-soft)", marginBottom: "28px", fontSize: "15px", lineHeight: "1.65" }}>
                      Для завершення реєстрації та відкриття доступу до запису привʼяжіть свій Telegram. Це робиться лише
                      один раз — далі бот надсилатиме підтвердження й нагадування за 2 години до візиту.
                    </p>
                    <a
                      href={`https://t.me/ElevenSupportsBot?start=${verifyCode}`}
                      target="_blank"
                      rel="noreferrer"
                      className="btn-primary"
                      style={{ textDecoration: "none", display: "block", width: "100%", textAlign: "center" }}
                    >
                      ПІДТВЕРДИТИ В TELEGRAM
                    </a>
                    <p style={{ fontSize: "12px", marginTop: "20px", color: "var(--ink-faint)" }}>
                      Після підтвердження в боті ця сторінка оновиться автоматично.
                    </p>
                  </div>
                ) : (
                  <form onSubmit={handleBooking}>
                    {message && <div className={"message " + message.type}>{message.text}</div>}

                    {/* ── 01. Майстер ── */}
                    <div className="input-group">
                      <label className="input-label">01 · Оберіть майстра</label>
                      <div className="barber-pick-grid">
                        {barbers.map((b) => {
                          const isTop =
                            b.name.toLowerCase().includes("ліл") ||
                            b.name.toLowerCase().includes("лил") ||
                            b.title.toLowerCase().includes("топ");
                          const isSelected = String(selectedBarber) === String(b.id);
                          return (
                            <button
                              type="button"
                              key={b.id}
                              onClick={() => {
                                setSelectedBarber(String(b.id));
                                setSelectedDate("");
                                setSelectedSlot("");
                                setAvailableSlots([]);
                              }}
                              className={`pick-card barber-pick-card ${isSelected ? "selected" : ""} ${
                                isTop ? "featured" : ""
                              }`}
                            >
                              {b.image_base64 ? (
                                <img
                                  src={b.image_base64}
                                  alt={b.name}
                                  className={`barber-pick-avatar ${isTop ? "top" : ""}`}
                                />
                              ) : (
                                <div className="barber-pick-avatar placeholder">{b.name.slice(0, 1)}</div>
                              )}
                              <div className="barber-pick-info">
                                <div className="pick-card-title" style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                                  {isTop && (
                                    <span style={{ color: "var(--accent)" }}>
                                      <IconStarFilled size={12} />
                                    </span>
                                  )}
                                  {b.name}
                                </div>
                                <div className="pick-card-meta">{b.title}</div>
                              </div>
                              {isSelected && (
                                <span className="barber-pick-check" aria-hidden="true">
                                  <IconCheck size={13} />
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* ── 02. Процедура ── */}
                    {selectedBarber && (
                      <div className="input-group">
                        <label className="input-label">02 · Процедура та вартість</label>
                        <div className="service-pick-list custom-scrollbar">
                          {services.map((s) => {
                            const isSelected = selectedService?.id === s.id;
                            return (
                              <button
                                type="button"
                                key={s.id}
                                onClick={() => {
                                  setSelectedService(s);
                                  setSelectedSlot("");
                                }}
                                className={`pick-card service-pick-card ${isSelected ? "selected" : ""}`}
                              >
                                <div className="service-pick-top">
                                  <div className="pick-card-title" style={{ textAlign: "left" }}>
                                    {s.name}
                                  </div>
                                  <span className="chip">
                                    <IconClock size={12} /> {s.duration || 60} хв
                                  </span>
                                </div>

                                {s.description && (
                                  <div className="pick-card-desc" style={{ textAlign: "left" }}>
                                    {s.description.length > 96 ? s.description.slice(0, 96) + "…" : s.description}
                                  </div>
                                )}

                                <div className="service-pick-foot">
                                  <span className="pick-card-price">{s.price}</span>
                                  {isSelected && <span className="service-pick-chosen">Обрано ✓</span>}
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* ── 03. Дата ── */}
                    <div className="input-group">
                      <label className="input-label">03 · Дата візиту</label>
                      <div className="date-picker-scroll">
                        {dates.map((dStr) => {
                          const dObj = new Date(`${dStr}T12:00:00`);
                          const dayName = format(dObj, "E", { locale: uk });
                          const fullDayName = format(dObj, "EEEE", { locale: uk }).toLowerCase();
                          const dayNum = format(dObj, "d");
                          const monthName = format(dObj, "MMM", { locale: uk });
                          const isSelected = selectedDate === dStr;

                          const serverDay = calendarDays[dStr];
                          let isDayOff = daysOff.includes(dStr);
                          if (serverDay) {
                            isDayOff = !serverDay.working;
                          } else if (selectedBarber && !isDayOff) {
                            const barberData = barbers.find((b) => String(b.id) === String(selectedBarber));
                            if (barberData?.days_off) {
                              const bOff = barberData.days_off.toLowerCase().replace(/['ʼ’]/g, "");
                              const checkDay = fullDayName.replace(/['ʼ’]/g, "");
                              if (bOff.includes(dStr) || bOff.includes(checkDay)) isDayOff = true;
                            }
                          }

                          const disabled = !selectedBarber || isDayOff;

                          return (
                            <button
                              type="button"
                              key={dStr}
                              disabled={disabled}
                              onClick={() => !disabled && setSelectedDate(dStr)}
                              className={`date-card ${disabled ? "disabled" : ""} ${isSelected ? "selected" : ""}`}
                            >
                              <span className="date-card-month">{monthName}</span>
                              <span className="date-card-num">{dayNum}</span>
                              <span className="date-card-day">{dayName}</span>
                              {selectedBarber && serverDay && (
                                <span className="date-card-avail">
                                  {!serverDay.working
                                    ? "вих"
                                    : serverDay.freeCount > 0
                                    ? `${serverDay.freeCount} вільн.`
                                    : "зайнято"}
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* ── 04. Час ── */}
                    {selectedBarber && selectedDate && (
                      <div className="input-group">
                        <label className="input-label">04 · Вільні години</label>
                        {loadingSlots ? (
                          <div className="slots-notice">Завантажуємо вільний час…</div>
                        ) : slotDayOff ? (
                          <div className="slots-notice">Цього дня майстер не працює. Оберіть іншу дату.</div>
                        ) : availableSlots.filter((s) => s.available).length === 0 ? (
                          <div className="slots-notice">
                            На {selectedDate} усі години вже зайняті. Оберіть, будь ласка, іншу дату.
                          </div>
                        ) : (
                          <div className="time-slots">
                            {availableSlots.map((slot) => (
                              <button
                                type="button"
                                key={slot.time}
                                disabled={!slot.available}
                                onClick={() => slot.available && setSelectedSlot(slot.time)}
                                className={
                                  "time-slot " +
                                  (!slot.available ? "disabled " : "") +
                                  (selectedSlot === slot.time ? "selected" : "")
                                }
                              >
                                {slot.time}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    <button
                      type="submit"
                      className="btn-primary"
                      style={{ marginTop: "8px" }}
                      disabled={isSubmitting || !selectedBarber || !selectedDate || !selectedSlot}
                    >
                      {isSubmitting
                        ? "ОБРОБКА…"
                        : selectedSlot
                        ? `ПІДТВЕРДИТИ ЗАПИС НА ${selectedSlot}`
                        : "ОБЕРІТЬ МАЙСТРА, ДАТУ Й ЧАС"}
                    </button>
                  </form>
                )}
              </div>

              {/* ── Права колонка: Живий талон + Активні записи ── */}
              <div className="bookings-sidebar">
                {session && isVerified && (
                  <div className="ticket-preview">
                    <div className="ticket-preview-head">
                      <span>{festiveEnabled ? "❄ Ваш талон" : "Ваш вибір"}</span>
                      <span className="ticket-brand">ELEVEN</span>
                    </div>
                    <div className="ticket-rows">
                      <div className="ticket-row">
                        <span>Майстер</span>
                        <strong>{chosenBarberObj ? chosenBarberObj.name : "Не обрано"}</strong>
                      </div>
                      <div className="ticket-row">
                        <span>Послуга</span>
                        <strong>{selectedService ? selectedService.name : "Не обрано"}</strong>
                      </div>
                      <div className="ticket-row">
                        <span>Дата й час</span>
                        <strong>
                          {selectedDate
                            ? `${format(new Date(`${selectedDate}T12:00:00`), "d MMM", { locale: uk })}${
                                selectedSlot ? ` о ${selectedSlot}` : ""
                              }`
                            : "Не обрано"}
                        </strong>
                      </div>
                      <div className="ticket-row ticket-row-total">
                        <span>Вартість</span>
                        <strong style={{ color: "var(--accent-strong)" }}>
                          {selectedService?.price || "—"}
                        </strong>
                      </div>
                    </div>
                  </div>
                )}

                {session && (
                  <div style={{ marginTop: isVerified ? "28px" : "0" }}>
                    <h3>Ваші записи</h3>
                    {activeBookings.length === 0 ? (
                      <p style={{ color: "var(--ink-soft)", fontSize: "14.5px" }}>
                        У вас поки що немає активних записів.
                      </p>
                    ) : (
                      activeBookings.map((b, i) => (
                        <div key={i} className="booking-item">
                          <div className="booking-item-ticket">
                            ТАЛОН <span>#{b.id}</span>
                          </div>
                          <div className="booking-item-date">
                            {b.date} о {b.timeSlot}
                          </div>
                          <div className="booking-item-barber">
                            Майстер: {barbers.find((x) => String(x.id) === String(b.barberId))?.name || b.barberId}
                          </div>
                          {b.serviceName && (
                            <div style={{ fontSize: "13px", color: "var(--ink-soft)", marginBottom: "14px" }}>
                              {b.serviceName}
                              {b.servicePrice ? ` · ${b.servicePrice}` : ""}
                            </div>
                          )}
                          <button
                            type="button"
                            onClick={() => setCancelId(b.id)}
                            className="btn-outline"
                            style={{ padding: "10px 18px", fontSize: "10px" }}
                          >
                            <span>Скасувати запис</span>
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                )}

                {!session && (
                  <div className="ticket-preview">
                    <div className="ticket-preview-head">
                      <span>{festiveEnabled ? "✦ Святковий графік" : "Інформація"}</span>
                      <span className="ticket-brand">ELEVEN</span>
                    </div>
                    <p style={{ color: "var(--ink-soft)", fontSize: "14px", lineHeight: 1.7 }}>
                      Обирайте зручний день та улюбленого майстра онлайн. Перед візитом наш Telegram-бот дбайливо
                      нагадає про запис та надішле маршрут на карті.
                    </p>
                    <div style={{ marginTop: "16px", display: "flex", gap: "8px", flexWrap: "wrap" }}>
                      <Link href="/price" className="mini-btn" style={{ textDecoration: "none" }}>
                        Прайс-лист →
                      </Link>
                      <Link href="/team" className="mini-btn" style={{ textDecoration: "none" }}>
                        Команда →
                      </Link>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ═══ НАТИВНИЙ <dialog> ПІДТВЕРДЖЕННЯ СКАСУВАННЯ ═══ */}
      <dialog
        ref={cancelDialogRef}
        className="native-dialog"
        aria-labelledby={cancelTitleId}
        {...({ closedby: "any" } as any)}
      >
        <div style={{ textAlign: "center" }}>
          <h1 id={cancelTitleId} className="modal-title" style={{ marginBottom: "12px" }}>
            Скасувати візит?
          </h1>
          <p style={{ color: "var(--ink-soft)", marginBottom: "28px", fontSize: "14.5px", lineHeight: 1.6 }}>
            Ви впевнені, що хочете скасувати цей запис? Цей час знову стане доступним для інших клієнтів.
          </p>
          <div style={{ display: "flex", gap: "12px" }}>
            <button
              type="button"
              autoFocus
              onClick={() => cancelDialogRef.current?.close()}
              className="btn-outline"
              style={{ flex: 1, padding: "14px 0" }}
            >
              Ні, залишити
            </button>
            <button
              type="button"
              onClick={confirmCancel}
              className="btn-primary"
              style={{ flex: 1, padding: "14px 0" }}
            >
              Так, скасувати
            </button>
          </div>
        </div>
      </dialog>
    </main>
  );
}

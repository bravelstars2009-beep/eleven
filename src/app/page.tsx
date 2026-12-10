"use client";

import { useState, useEffect, useRef, useId, useMemo, useCallback, Fragment, type ReactNode } from "react";
import Link from "next/link";
import { format, addDays } from "date-fns";
import { uk } from "date-fns/locale";
import { useSession, signIn } from "next-auth/react";
import {
  IconCalendar,
  IconCheck,
  IconClock,
  IconClose,
  IconScissors,
  IconSnowflake,
  IconSparkles,
  IconStarFilled,
  IconTelegram,
} from "@/components/Icons";

interface Barber {
  id: string;
  name: string;
  title: string;
  image_base64: string | null;
  days_off?: string;
}

interface ServiceItem {
  id: number;
  name: string;
  price: string;
  duration?: number;
  category?: string;
  description?: string;
  barber_id?: string;
}

interface DayAvailability {
  date: string;
  working: boolean;
  freeCount: number;
}

interface ClientProfile {
  name: string;
  email: string;
  displayContact: string;
  phone: string | null;
  verified: boolean;
  authType: "google" | "telegram";
}

interface PendingTelegramBooking {
  token: string;
  botUrl: string;
  barberName: string;
  serviceName: string;
  servicePrice: string;
  duration: number;
  date: string;
  timeSlot: string;
  status: "pending" | "awaiting_phone";
}

const EXTRA_GROUPS: { key: string; label: string }[] = [
  { key: "beard", label: "Борода та гоління" },
  { key: "premium", label: "Преміум та SPA" },
  { key: "additional", label: "Корекція та догляд" },
];

function isPrimaryHaircut(s: ServiceItem): boolean {
  const cat = (s.category || "haircuts").toLowerCase();
  const name = (s.name || "").toLowerCase();
  return cat === "haircuts" || name.includes("дитяч");
}

function sortPrimaryHaircuts(list: ServiceItem[]): ServiceItem[] {
  return [...list].sort((a, b) => {
    // Спочатку базові стрижки обраного майстра, потім загальні комплекси («тато + син», «королівське гоління»)
    const aSpec = a.barber_id && a.barber_id !== "all" ? 0 : 1;
    const bSpec = b.barber_id && b.barber_id !== "all" ? 0 : 1;
    if (aSpec !== bSpec) return aSpec - bSpec;
    const aKid = (a.name || "").toLowerCase().includes("дитяч") ? 1 : 0;
    const bKid = (b.name || "").toLowerCase().includes("дитяч") ? 1 : 0;
    if (aKid !== bKid) return aKid - bKid;
    return a.id - b.id;
  });
}

const WEEKDAYS_LOWER = ["понеділок", "вівторок", "середа", "четвер", "пятниця", "субота", "неділя"];

function hasAllWeekdaysOff(daysOffStr?: string): boolean {
  if (!daysOffStr) return false;
  const norm = daysOffStr.toLowerCase().replace(/['ʼ’]/g, "");
  return WEEKDAYS_LOWER.every((w) => norm.includes(w));
}

/** Помʼякшує КАПСЛОК у назвах послуг для легкого читання, не чіпаючи абревіатури (SPA, PREMIUM, WAX). */
function formatServiceTitle(raw: string): string {
  const s = String(raw || "").trim();
  if (!s) return "Послуга";
  const letters = s.replace(/[^A-Za-zА-Яа-яІіЇїЄєҐґ]/g, "");
  const uppers = letters.replace(/[^A-ZА-ЯІЇЄҐ]/g, "");
  // Якщо текст уже змішаного регістру — залишаємо як є
  if (letters.length > 0 && uppers.length / letters.length < 0.7) {
    return s;
  }
  const keepUpper = new Set(["SPA", "PREMIUM", "PREMIUM+", "WAX", "VIP", "ELEVEN"]);
  const cleaned = s
    .replace(/:\s*\[([^\]]+)\]/g, ": $1")
    .replace(/\s*\[([^\]]+)\]/g, " ($1)")
    .replace(/\s*\|\s*/g, " · ")
    .toLowerCase();

  let firstCapDone = false;
  return cleaned
    .split(/(\s+)/)
    .map((tok) => {
      if (/^\s+$/.test(tok)) return tok;
      const bare = tok.replace(/^[(["«]+|[)\]"»,.:;!?]+$/g, "");
      const upperBare = bare.toUpperCase();
      if (keepUpper.has(upperBare)) {
        return tok.replace(bare, upperBare);
      }
      if (!firstCapDone && /[a-zа-яіїєґ]/.test(tok)) {
        firstCapDone = true;
        return tok.replace(/[a-zа-яіїєґ]/, (ch) => ch.toUpperCase());
      }
      return tok;
    })
    .join("");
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
      { threshold: 0.08 }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return ref;
}

/** Підключає fallback light-dismiss для <dialog closedby="any"> у Safari. */
function useDialogLightDismiss(ref: React.RefObject<HTMLDialogElement | null>, onClose: () => void) {
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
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
  }, [ref, onClose]);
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

  const [client, setClient] = useState<ClientProfile | null>(null);
  const [activeBookings, setActiveBookings] = useState<any[]>([]);

  const [barbers, setBarbers] = useState<Barber[]>([]);
  const [selectedBarber, setSelectedBarber] = useState("");
  const [services, setServices] = useState<ServiceItem[]>([]);
  const [serviceTab, setServiceTab] = useState<"haircuts" | "extra">("haircuts");
  const [selectedService, setSelectedService] = useState<ServiceItem | null>(null);

  const [selectedDate, setSelectedDate] = useState("");
  const [calendarDays, setCalendarDays] = useState<Record<string, DayAvailability>>({});
  const [calendarLoaded, setCalendarLoaded] = useState(false);
  const [availableSlots, setAvailableSlots] = useState<{ time: string; available: boolean }[]>([]);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [slotDayOff, setSlotDayOff] = useState(false);
  const [selectedSlot, setSelectedSlot] = useState("");
  const [daysOff, setDaysOff] = useState<string[]>([]);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [message, setMessage] = useState<{ type: "error" | "success"; text: string } | null>(null);
  const [cancelId, setCancelId] = useState<number | null>(null);
  const [tgPending, setTgPending] = useState<PendingTelegramBooking | null>(null);

  const [heroTitle, setHeroTitle] = useState("Твій стиль.<br/><em>Твої правила.</em>");
  const [heroDescription, setHeroDescription] = useState(
    "Не ховайся від світу. Дивись йому прямо в очі. Запишись онлайн за 1 хвилину."
  );
  const [festiveEnabled, setFestiveEnabled] = useState(true);

  const bookingRef = useFadeIn();
  const cancelDialogRef = useRef<HTMLDialogElement>(null);
  const tgDialogRef = useRef<HTMLDialogElement>(null);
  const cancelTitleId = useId();
  const tgTitleId = useId();

  const dates = useMemo(
    () => Array.from({ length: 14 }, (_, i) => format(addDays(new Date(), i), "yyyy-MM-dd")),
    []
  );

  // Завантаження поточного клієнта (Telegram-кука або Google-сесія) та його активних записів
  const refreshClient = useCallback(async () => {
    try {
      const res = await fetch("/api/client/me", { cache: "no-store" });
      const data = await res.json();
      if (data.signedIn && data.client) {
        setClient(data.client);
        setActiveBookings(data.bookings || []);
      } else {
        setClient(null);
        setActiveBookings([]);
      }
    } catch {
      setClient(null);
      setActiveBookings([]);
    }
  }, []);

  useEffect(() => {
    refreshClient();
    const onChanged = () => refreshClient();
    window.addEventListener("eleven-client-changed", onChanged);
    return () => window.removeEventListener("eleven-client-changed", onChanged);
  }, [refreshClient, session]);

  // Завантаження майстрів та налаштувань (автовибір першого доступного майстра)
  useEffect(() => {
    fetch("/api/admin/barbers")
      .then((r) => r.json())
      .then((data) => {
        const list: Barber[] = data.barbers || [];
        if (list.length > 0) {
          setBarbers(list);
          // Автоматично обираємо першого майстра з відкритим графіком (щоб одразу було видно вільні години)
          const firstOpen = list.find((b) => !hasAllWeekdaysOff(b.days_off)) || list[0];
          setSelectedBarber((prev) => prev || String(firstOpen.id));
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

  // Завантаження послуг та календаря робочих днів обраного майстра + автовибір найближчої дати
  useEffect(() => {
    if (!selectedBarber) {
      setServices([]);
      setSelectedService(null);
      setCalendarDays({});
      setCalendarLoaded(false);
      return;
    }

    let cancelled = false;
    setCalendarLoaded(false);

    fetch("/api/services?barberId=" + encodeURIComponent(selectedBarber))
      .then((r) => r.json())
      .then((data) => {
        if (cancelled) return;
        const list: ServiceItem[] = data.services || [];
        setServices(list);

        // Спочатку відкриваємо «Стрижки» (з основними стрижками на початку списку)
        const haircuts = sortPrimaryHaircuts(list.filter(isPrimaryHaircut));
        if (haircuts.length > 0) {
          setServiceTab("haircuts");
          setSelectedService(haircuts[0]);
        } else {
          setServiceTab("extra");
          setSelectedService(list[0] || null);
        }
      })
      .catch(() => {});

    fetch("/api/bookings?action=calendar_days&barberId=" + encodeURIComponent(selectedBarber))
      .then((r) => r.json())
      .then((data) => {
        if (cancelled) return;
        const daysList: DayAvailability[] = data.days || [];
        const map: Record<string, DayAvailability> = {};
        for (const d of daysList) map[d.date] = d;
        setCalendarDays(map);
        setCalendarLoaded(true);

        // Автовибір найближчого робочого дня з вільними годинами
        const bestDay =
          daysList.find((d) => d.working && d.freeCount > 0) ||
          daysList.find((d) => d.working) ||
          null;
        setSelectedDate(bestDay ? bestDay.date : "");
      })
      .catch(() => {
        if (!cancelled) {
          setCalendarDays({});
          setCalendarLoaded(true);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [selectedBarber]);

  // Розподіл на 2 чисті вкладки: «Стрижки» та «Додатково» (згруповане за підрозділами)
  const primaryServices = useMemo(
    () => sortPrimaryHaircuts(services.filter(isPrimaryHaircut)),
    [services]
  );

  const extraServices = useMemo(
    () => services.filter((s) => !isPrimaryHaircut(s)),
    [services]
  );

  const extraGroups = useMemo(() => {
    const knownKeys = new Set(EXTRA_GROUPS.map((g) => g.key));
    const groups = EXTRA_GROUPS.map((g) => ({
      key: g.key,
      label: g.label,
      items: extraServices.filter((s) => (s.category || "additional") === g.key),
    })).filter((g) => g.items.length > 0);

    const otherItems = extraServices.filter((s) => !knownKeys.has(s.category || "additional"));
    if (otherItems.length > 0) {
      groups.push({ key: "other", label: "Інше", items: otherItems });
    }
    return groups;
  }, [extraServices]);

  const selectedInExtra = !!selectedService && !isPrimaryHaircut(selectedService);

  // Завантаження вільних годин
  const refreshSlots = useCallback(
    async (barberId: string, date: string, duration: number) => {
      if (!barberId || !date) {
        setAvailableSlots([]);
        setSlotDayOff(false);
        return;
      }
      setLoadingSlots(true);
      setSlotDayOff(false);
      try {
        const res = await fetch(
          `/api/bookings?action=slots&barberId=${encodeURIComponent(barberId)}&date=${encodeURIComponent(
            date
          )}&duration=${duration}`,
          { cache: "no-store" }
        );
        const data = await res.json();
        setAvailableSlots(data.availableSlots || []);
        setSlotDayOff(!!data.dayOff);
      } catch {
        setAvailableSlots([]);
      } finally {
        setLoadingSlots(false);
      }
    },
    []
  );

  useEffect(() => {
    setSelectedSlot("");
    if (selectedBarber && selectedDate) {
      refreshSlots(selectedBarber, selectedDate, selectedService?.duration || 60);
    } else {
      setAvailableSlots([]);
      setSlotDayOff(false);
    }
  }, [selectedBarber, selectedDate, selectedService, refreshSlots]);

  // Синхронізація нативного <dialog> скасування
  useEffect(() => {
    const dialog = cancelDialogRef.current;
    if (!dialog) return;
    if (cancelId !== null) {
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [cancelId]);

  const handleCloseCancel = useCallback(() => setCancelId(null), []);
  useDialogLightDismiss(cancelDialogRef, handleCloseCancel);

  // Синхронізація нативного <dialog> підтвердження в Telegram
  useEffect(() => {
    const dialog = tgDialogRef.current;
    if (!dialog) return;
    if (tgPending !== null) {
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [tgPending]);

  const handleCloseTg = useCallback(() => setTgPending(null), []);
  useDialogLightDismiss(tgDialogRef, handleCloseTg);

  // Опитування статусу підтвердження чернетки в Telegram + миттєва перевірка при поверненні з Telegram
  useEffect(() => {
    if (!tgPending?.token) return;
    let cancelled = false;
    const token = tgPending.token;

    const poll = async () => {
      if (cancelled) return;
      try {
        const res = await fetch(`/api/bookings/tg-poll?token=${encodeURIComponent(token)}`, {
          cache: "no-store",
        });
        const data = await res.json();
        if (cancelled) return;

        if (data.status === "confirmed") {
          setTgPending(null);
          setSelectedSlot("");
          setMessage({
            type: "success",
            text: `Запис #${data.bookingId} підтверджено! Талон надіслано в Telegram, а цей пристрій запамʼятано — наступний запис буде в 1 клік.`,
          });
          await refreshClient();
          window.dispatchEvent(new Event("eleven-client-changed"));
          if (selectedBarber && selectedDate) {
            refreshSlots(selectedBarber, selectedDate, selectedService?.duration || 60);
          }
        } else if (data.status === "failed") {
          setTgPending(null);
          setMessage({
            type: "error",
            text: data.error || "Не вдалося завершити запис. Оберіть інший час.",
          });
          if (data.signedIn) {
            await refreshClient();
            window.dispatchEvent(new Event("eleven-client-changed"));
          }
          if (selectedBarber && selectedDate) {
            refreshSlots(selectedBarber, selectedDate, selectedService?.duration || 60);
          }
        } else if (data.status === "awaiting_phone") {
          setTgPending((prev) => (prev ? { ...prev, status: "awaiting_phone" } : null));
        } else if (data.status === "expired") {
          setTgPending(null);
          setMessage({
            type: "error",
            text: "Час підтвердження минув (15 хв). Натисніть «Записатись» ще раз.",
          });
        }
      } catch {
        // retry on next tick
      }
    };

    const timer = setInterval(poll, 2000);
    const onResume = () => {
      if (document.visibilityState !== "hidden") poll();
    };
    window.addEventListener("focus", onResume);
    document.addEventListener("visibilitychange", onResume);

    return () => {
      cancelled = true;
      clearInterval(timer);
      window.removeEventListener("focus", onResume);
      document.removeEventListener("visibilitychange", onResume);
    };
  }, [tgPending?.token, refreshClient, refreshSlots, selectedBarber, selectedDate, selectedService]);

  const submitBooking = async () => {
    if (!selectedBarber || !selectedDate || !selectedSlot) {
      setMessage({ type: "error", text: "Оберіть майстра, дату та зручний час." });
      return;
    }

    setIsSubmitting(true);
    setMessage(null);

    try {
      // Якщо пристрій уже підтверджено (Telegram-кука або верифікований Google) — миттєвий запис у 1 клік!
      if (client?.verified) {
        const res = await fetch("/api/bookings", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            barberId: selectedBarber,
            date: selectedDate,
            timeSlot: selectedSlot,
            serviceId: selectedService?.id || null,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          setMessage({ type: "error", text: data.error || "Помилка при бронюванні" });
        } else {
          setMessage({
            type: "success",
            text: `Запис #${data.bookingId} підтверджено! Деталі вже надіслано в Telegram.`,
          });
          setSelectedSlot("");
          await Promise.all([
            refreshClient(),
            refreshSlots(selectedBarber, selectedDate, selectedService?.duration || 60),
          ]);
        }
        return;
      }

      // Перший візит з цього пристрою — створюємо 15-хвилинну чернетку для 1-клік підтвердження в Telegram
      const res = await fetch("/api/bookings/tg-start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          barberId: selectedBarber,
          date: selectedDate,
          timeSlot: selectedSlot,
          serviceId: selectedService?.id || null,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.token || !data.botUrl) {
        setMessage({ type: "error", text: data.error || "Не вдалося підготувати запис." });
      } else {
        setTgPending({
          token: data.token,
          botUrl: data.botUrl,
          barberName: data.barberName,
          serviceName: data.serviceName,
          servicePrice: data.servicePrice,
          duration: data.duration,
          date: data.date,
          timeSlot: data.timeSlot,
          status: "pending",
        });
      }
    } catch {
      setMessage({ type: "error", text: "Помилка мережі. Спробуйте ще раз." });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleBookingFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    submitBooking();
  };

  const confirmCancel = async () => {
    if (!cancelId) return;
    try {
      const res = await fetch("/api/bookings/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: cancelId }),
      });
      if (res.ok) {
        setMessage({ type: "success", text: "Запис скасовано. Час знову вільний." });
        await refreshClient();
        if (selectedBarber && selectedDate) {
          refreshSlots(selectedBarber, selectedDate, selectedService?.duration || 60);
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
  const anyWorkingDay = Object.values(calendarDays).some((d) => d.working);
  const canBook = !isSubmitting && !!selectedBarber && !!selectedDate && !!selectedSlot;
  const formattedSelectedService = selectedService ? formatServiceTitle(selectedService.name) : "";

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
              <IconTelegram size={15} />
              <span>Запис за 20 секунд через Telegram</span>
            </div>
            <div className="hero-highlight-item">
              {festiveEnabled ? <IconSnowflake size={15} /> : <IconCalendar size={15} />}
              <span>{festiveEnabled ? "Святкова атмосфера та гаряча кава" : "Нагадування у Telegram за 2 години"}</span>
            </div>
          </div>
        </section>
      </div>

      {/* ═══ BOOKING STUDIO (ВІДКРИТО ОДРАЗУ БЕЗ ЕКРАНУ ВХОДУ) ═══ */}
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
            </div>

            <div className="grid-2 booking-grid">
              <div>
                <form onSubmit={handleBookingFormSubmit}>
                  {message && <div className={"message " + message.type}>{message.text}</div>}

                  {client?.verified && (
                    <div className="client-recognized-bar">
                      <span className="client-recognized-left">
                        <span className="client-recognized-dot" aria-hidden="true" />
                        <span>
                          <strong>{client.name}</strong>
                          {client.displayContact ? ` · ${client.displayContact}` : ""}
                        </span>
                      </span>
                      <span style={{ fontSize: "12px", color: "var(--ok)", fontWeight: 600 }}>
                        Запис у 1 клік активний
                      </span>
                    </div>
                  )}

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
                              if (String(selectedBarber) === String(b.id)) return;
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

                  {/* ── 02. Процедура: 2 чисті вкладки «Стрижки» та «Додатково» ── */}
                  {selectedBarber && (
                    <div className="input-group">
                      <label className="input-label">02 · Оберіть процедуру</label>

                      {primaryServices.length > 0 && extraServices.length > 0 && (
                        <div className="svc-seg-bar" role="group" aria-label="Розділи послуг">
                          <button
                            type="button"
                            aria-pressed={serviceTab === "haircuts"}
                            className="svc-seg-btn"
                            onClick={() => setServiceTab("haircuts")}
                          >
                            <IconScissors size={14} />
                            <span>Стрижки</span>
                            <span className="svc-cat-count">{primaryServices.length}</span>
                            {selectedService && !selectedInExtra && serviceTab !== "haircuts" && (
                              <span className="svc-selected-dot" aria-label="Обрано послугу в цьому розділі" />
                            )}
                          </button>
                          <button
                            type="button"
                            aria-pressed={serviceTab === "extra"}
                            className="svc-seg-btn"
                            onClick={() => setServiceTab("extra")}
                          >
                            <IconSparkles size={14} />
                            <span>Додатково</span>
                            <span className="svc-cat-count">{extraServices.length}</span>
                            {selectedInExtra && serviceTab !== "extra" && (
                              <span className="svc-selected-dot" aria-label="Обрано послугу в цьому розділі" />
                            )}
                          </button>
                        </div>
                      )}

                      {serviceTab === "haircuts" && primaryServices.length > 0 ? (
                        <div className="service-pick-grid">
                          {primaryServices.map((s) => {
                            const isSelected = selectedService?.id === s.id;
                            return (
                              <button
                                type="button"
                                key={s.id}
                                onClick={() => {
                                  setSelectedService(s);
                                  setSelectedSlot("");
                                }}
                                className={`pick-card service-card-compact ${isSelected ? "selected" : ""}`}
                              >
                                <div className="service-pick-top">
                                  <div className="pick-card-title">{formatServiceTitle(s.name)}</div>
                                  {isSelected && (
                                    <span className="service-card-check" aria-hidden="true">
                                      <IconCheck size={12} />
                                    </span>
                                  )}
                                </div>

                                {s.description && <div className="pick-card-desc">{s.description}</div>}

                                <div className="service-card-meta-row">
                                  <span className="pick-card-price">{s.price}</span>
                                  <span className="service-dur-tag">
                                    <IconClock size={12} /> {s.duration || 60} хв
                                  </span>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      ) : (
                        <div className="svc-extra-groups">
                          {extraGroups.map((grp) => (
                            <div key={grp.key} className="svc-subgroup">
                              <div className="svc-subgroup-label">
                                <span>{grp.label}</span>
                              </div>
                              <div className="service-pick-grid">
                                {grp.items.map((s) => {
                                  const isSelected = selectedService?.id === s.id;
                                  return (
                                    <button
                                      type="button"
                                      key={s.id}
                                      onClick={() => {
                                        setSelectedService(s);
                                        setSelectedSlot("");
                                      }}
                                      className={`pick-card service-card-compact ${isSelected ? "selected" : ""}`}
                                    >
                                      <div className="service-pick-top">
                                        <div className="pick-card-title">{formatServiceTitle(s.name)}</div>
                                        {isSelected && (
                                          <span className="service-card-check" aria-hidden="true">
                                            <IconCheck size={12} />
                                          </span>
                                        )}
                                      </div>

                                      {s.description && <div className="pick-card-desc">{s.description}</div>}

                                      <div className="service-card-meta-row">
                                        <span className="pick-card-price">{s.price}</span>
                                        <span className="service-dur-tag">
                                          <IconClock size={12} /> {s.duration || 60} хв
                                        </span>
                                      </div>
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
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

                    {selectedBarber && calendarLoaded && !anyWorkingDay && (
                      <div className="slots-notice" style={{ marginTop: 12 }}>
                        У майстра <strong>{chosenBarberObj?.name}</strong> на найближчі 14 днів немає відкритих робочих днів.
                        Оберіть іншого майстра вище або звʼяжіться з нами.
                      </div>
                    )}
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
                          На {format(new Date(`${selectedDate}T12:00:00`), "d MMMM", { locale: uk })} усі години вже зайняті.
                          Оберіть, будь ласка, іншу дату.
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
                    style={{ marginTop: "8px", display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 10 }}
                    disabled={!canBook}
                  >
                    {isSubmitting ? (
                      "ОБРОБКА…"
                    ) : selectedSlot ? (
                      client?.verified ? (
                        `ЗАПИСАТИСЬ НА ${selectedSlot} (1 КЛІК)`
                      ) : (
                        <>
                          <IconTelegram size={17} />
                          <span>ЗАПИСАТИСЬ НА {selectedSlot} ЧЕРЕЗ TELEGRAM</span>
                        </>
                      )
                    ) : (
                      "ОБЕРІТЬ ВІЛЬНИЙ ЧАС ВИЩЕ"
                    )}
                  </button>
                </form>
              </div>

              {/* ── Права колонка: Живий талон + Активні записи ── */}
              <div className="bookings-sidebar">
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
                      <strong>{formattedSelectedService || "Не обрано"}</strong>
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

                  {canBook && (
                    <button
                      type="button"
                      onClick={submitBooking}
                      className="btn-primary"
                      style={{
                        width: "100%",
                        marginTop: "16px",
                        padding: "13px 16px",
                        fontSize: "11px",
                      }}
                    >
                      {client?.verified ? `ЗАПИСАТИСЬ НА ${selectedSlot}` : `ПІДТВЕРДИТИ НА ${selectedSlot}`}
                    </button>
                  )}
                </div>

                {client ? (
                  <div style={{ marginTop: "28px" }}>
                    <h3>Ваші записи</h3>
                    {activeBookings.length === 0 ? (
                      <p style={{ color: "var(--ink-soft)", fontSize: "14px" }}>
                        У вас поки що немає активних записів.
                      </p>
                    ) : (
                      activeBookings.map((b, i) => (
                        <div key={b.id || i} className="booking-item">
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
                              {formatServiceTitle(b.serviceName)}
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
                ) : (
                  <div
                    style={{
                      marginTop: "20px",
                      padding: "16px 18px",
                      borderRadius: "var(--radius)",
                      background: "rgba(255, 255, 255, 0.025)",
                      border: "1px solid var(--line)",
                    }}
                  >
                    <p style={{ color: "var(--ink-soft)", fontSize: "13.5px", lineHeight: 1.65, margin: 0 }}>
                      <strong style={{ color: "var(--ink)" }}>Без реєстрації та паролів.</strong> Після вибору часу
                      підтвердіть візит 1 кнопкою в Telegram — бот надішле талон і нагадає за 2 години до стрижки.
                    </p>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ═══ МОБІЛЬНА ПЛАВАЮЧА ПАНЕЛЬ ЗАПИСУ ═══ */}
      {canBook && !tgPending && cancelId === null && (
        <div className="mobile-book-bar" role="region" aria-label="Швидке підтвердження запису">
          <div className="mobile-book-bar-info">
            <div className="mobile-book-bar-title">{formattedSelectedService || "Стрижка"}</div>
            <div className="mobile-book-bar-meta">
              {format(new Date(`${selectedDate}T12:00:00`), "d MMM", { locale: uk })} · {selectedSlot}
              {selectedService?.price ? ` · ${selectedService.price}` : ""}
            </div>
          </div>
          <button type="button" className="mobile-book-bar-btn" onClick={submitBooking} disabled={isSubmitting}>
            {isSubmitting ? "…" : "Записатись →"}
          </button>
        </div>
      )}

      {/* ═══ НАТИВНИЙ <dialog> ПІДТВЕРДЖЕННЯ ЗАПИСУ В 1 КЛІК ЧЕРЕЗ TELEGRAM ═══ */}
      <dialog
        ref={tgDialogRef}
        className="native-dialog"
        aria-labelledby={tgTitleId}
        {...({ closedby: "any" } as any)}
      >
        {tgPending && (
          <div>
            <div className="tg-dialog-head">
              <div>
                <h1 id={tgTitleId} className="modal-title" style={{ marginBottom: 4 }}>
                  Підтвердіть запис
                </h1>
                <p style={{ color: "var(--ink-soft)", fontSize: "13.5px", lineHeight: 1.5, margin: 0 }}>
                  Натисніть кнопку нижче та «Start» у Telegram — пристрій запамʼятається на 90 днів.
                </p>
              </div>
              <button
                type="button"
                className="tg-dialog-close"
                onClick={() => tgDialogRef.current?.close()}
                aria-label="Закрити вікно підтвердження"
              >
                <IconClose size={16} />
              </button>
            </div>

            <div className="tg-summary-card">
              <div className="tg-summary-row">
                <span>Майстер</span>
                <strong>{tgPending.barberName}</strong>
              </div>
              <div className="tg-summary-row">
                <span>Послуга</span>
                <strong>{formatServiceTitle(tgPending.serviceName)}</strong>
              </div>
              <div className="tg-summary-row">
                <span>Дата й час</span>
                <strong>
                  {format(new Date(`${tgPending.date}T12:00:00`), "d MMMM", { locale: uk })} о {tgPending.timeSlot}
                </strong>
              </div>
              {tgPending.servicePrice && (
                <div className="tg-summary-row">
                  <span>Вартість</span>
                  <strong style={{ color: "var(--accent-strong)" }}>{tgPending.servicePrice}</strong>
                </div>
              )}
            </div>

            <a
              href={tgPending.botUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="btn-telegram"
              autoFocus
            >
              <IconTelegram size={18} />
              <span>Підтвердити в Telegram</span>
            </a>

            <div className={`tg-status-pill ${tgPending.status === "awaiting_phone" ? "waiting-phone" : ""}`}>
              <span className="tg-pulse-dot" aria-hidden="true" />
              <span>
                {tgPending.status === "awaiting_phone"
                  ? "Натисніть «📱 Надіслати номер телефону» в боті (потрібно лише 1 раз)"
                  : "Очікуємо підтвердження у Telegram… Сторінка оновиться сама."}
              </span>
            </div>

            {!session && (
              <>
                <div className="tg-alt-divider">або</div>
                <button
                  type="button"
                  onClick={() => {
                    tgDialogRef.current?.close();
                    signIn("google");
                  }}
                  className="btn-google-subtle"
                >
                  Увійти через Google
                </button>
              </>
            )}
          </div>
        )}
      </dialog>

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

"use client";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  IconCalendar,
  IconCheck,
  IconClock,
  IconClose,
  IconLock,
  IconPhone,
  IconPlus,
  IconRefresh,
  IconTelegram,
  IconUnlock,
} from '@/components/Icons';

const MONTHS = [
  'Січень', 'Лютий', 'Березень', 'Квітень', 'Травень', 'Червень',
  'Липень', 'Серпень', 'Вересень', 'Жовтень', 'Листопад', 'Грудень',
];
const MONTHS_GEN = [
  'січня', 'лютого', 'березня', 'квітня', 'травня', 'червня',
  'липня', 'серпня', 'вересня', 'жовтня', 'листопада', 'грудня',
];
const WEEKDAY_HEADERS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Нд'];
const WEEKDAYS_FULL = ['Неділя', 'Понеділок', 'Вівторок', 'Середа', 'Четвер', "П'ятниця", 'Субота'];

const BLOCK_REASONS = [
  'Запис по телефону',
  'Обід / перерва',
  'Особисті справи',
  'Закрито майстром',
];

function localTodayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function shiftISO(iso: string, delta: number) {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + delta, 12, 0, 0));
  return dt.toISOString().slice(0, 10);
}

function shiftMonthISO(month: string, delta: number) {
  const [y, m] = month.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + delta, 1, 12, 0, 0));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
}

function monthTitle(month: string) {
  const [y, m] = month.split('-').map(Number);
  return `${MONTHS[(m || 1) - 1]} ${y}`;
}

function humanDate(iso: string) {
  const [y, m, d] = iso.split('-').map(Number);
  const wd = new Date(Date.UTC(y, (m || 1) - 1, d || 1, 12, 0, 0)).getUTCDay();
  return `${WEEKDAYS_FULL[wd]}, ${d} ${MONTHS_GEN[(m || 1) - 1] || ''} ${y}`;
}

export function CalendarTab({
  lockedBarberId,
  onBookingChanged,
}: {
  lockedBarberId?: string | null;
  onBookingChanged?: () => void;
}) {
  const [barberId, setBarberId] = useState<string>(lockedBarberId || '');
  const [selectedDate, setSelectedDate] = useState<string>(localTodayISO());
  const [month, setMonth] = useState<string>(localTodayISO().slice(0, 7));

  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [busySlot, setBusySlot] = useState<string | null>(null);
  const [busyDay, setBusyDay] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [blockReason, setBlockReason] = useState<string>(BLOCK_REASONS[0]);
  const [clickMode, setClickMode] = useState<'block' | 'phone'>('block');

  // Модальне вікно швидкого запису по телефону (native <dialog>)
  const [phoneModalSlot, setPhoneModalSlot] = useState<string | null>(null);
  const [phoneName, setPhoneName] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [phoneServiceId, setPhoneServiceId] = useState('');
  const [phoneDuration, setPhoneDuration] = useState(60);
  const [phoneNote, setPhoneNote] = useState('');
  const [savingPhone, setSavingPhone] = useState(false);

  const dialogRef = useRef<HTMLDialogElement>(null);
  const dialogTitleId = useId();

  const flash = (type: 'ok' | 'err', text: string) => {
    setFeedback({ type, text });
    setTimeout(() => {
      setFeedback((prev) => (prev?.text === text ? null : prev));
    }, 4000);
  };

  const load = useCallback(
    async (overrideBarber?: string, overrideDate?: string, overrideMonth?: string) => {
      setLoading(true);
      try {
        const bId = lockedBarberId || overrideBarber || barberId;
        const d = overrideDate || selectedDate;
        const m = overrideMonth || month;
        const params = new URLSearchParams({ date: d, month: m });
        if (bId) params.set('barberId', bId);
        const res = await fetch(`/api/admin/calendar?${params.toString()}`);
        if (!res.ok) return;
        const json = await res.json();
        setData(json);
        if (!bId && json.barberId) setBarberId(json.barberId);
      } finally {
        setLoading(false);
      }
    },
    [barberId, lockedBarberId, month, selectedDate]
  );

  useEffect(() => {
    load();
  }, [load]);

  // Відкриваємо / закриваємо нативний <dialog> + fallback light-dismiss для Safari
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (phoneModalSlot) {
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [phoneModalSlot]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleClose = () => setPhoneModalSlot(null);
    dialog.addEventListener('close', handleClose);

    if (!('closedBy' in HTMLDialogElement.prototype)) {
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
      dialog.addEventListener('pointerdown', onDown);
      dialog.addEventListener('pointerup', onUp);
      return () => {
        dialog.removeEventListener('close', handleClose);
        dialog.removeEventListener('pointerdown', onDown);
        dialog.removeEventListener('pointerup', onUp);
      };
    }

    return () => dialog.removeEventListener('close', handleClose);
  }, []);

  const mutate = async (payload: Record<string, any>) => {
    const activeBarberId = lockedBarberId || barberId || data?.barberId;
    if (!activeBarberId) return null;
    const res = await fetch('/api/admin/calendar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        barberId: activeBarberId,
        date: selectedDate,
        month,
        ...payload,
      }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      flash('err', json.error || 'Не вдалося зберегти');
      return null;
    }
    setData((prev: any) =>
      prev
        ? {
            ...prev,
            monthDays: json.monthDays ?? prev.monthDays,
            day: json.day ?? prev.day,
          }
        : prev
    );
    if (json.feedback) flash('ok', json.feedback);
    onBookingChanged?.();
    return json;
  };

  const handleToggleSlot = async (timeSlot: string) => {
    setBusySlot(timeSlot);
    try {
      await mutate({
        action: 'toggle_slot',
        timeSlot,
        reason: blockReason,
      });
    } finally {
      setBusySlot(null);
    }
  };

  const handleToggleDayOff = async () => {
    setBusyDay(true);
    try {
      await mutate({ action: 'toggle_day_off' });
    } finally {
      setBusyDay(false);
    }
  };

  const handleClearBlocks = async () => {
    setBusyDay(true);
    try {
      await mutate({ action: 'clear_blocks' });
    } finally {
      setBusyDay(false);
    }
  };

  const openPhoneModal = (slotTime: string) => {
    setPhoneModalSlot(slotTime);
    setPhoneName('');
    setPhoneNumber('');
    setPhoneNote('');
    const firstSvc = data?.services?.[0];
    if (firstSvc) {
      setPhoneServiceId(String(firstSvc.id));
      setPhoneDuration(Number(firstSvc.duration) || 60);
    } else {
      setPhoneServiceId('');
      setPhoneDuration(60);
    }
  };

  const submitPhoneBooking = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!phoneModalSlot) return;
    setSavingPhone(true);
    try {
      const svc = (data?.services || []).find((s: any) => String(s.id) === phoneServiceId);
      const res = await mutate({
        action: 'phone_booking',
        timeSlot: phoneModalSlot,
        customerName: phoneName.trim() || 'Запис по телефону',
        customerPhone: phoneNumber.trim(),
        serviceId: svc?.id || null,
        serviceName: svc?.name || 'Запис по телефону',
        servicePrice: svc?.price || '',
        duration: phoneDuration,
        note: phoneNote.trim(),
      });
      if (res?.success) {
        setPhoneModalSlot(null);
      }
    } finally {
      setSavingPhone(false);
    }
  };

  const handleBookingStatus = async (bookingId: number, status: 'cancelled' | 'no_show') => {
    const label = status === 'cancelled' ? 'Скасувати цей запис і звільнити час?' : 'Позначити, що клієнт не прийшов?';
    if (!confirm(label)) return;
    await mutate({ action: 'booking_status', bookingId, status });
  };

  const selectDate = (iso: string) => {
    setSelectedDate(iso);
    const m = iso.slice(0, 7);
    if (m !== month) setMonth(m);
  };

  const today = data?.today || localTodayISO();
  const barbers: any[] = data?.barbers || [];
  const day = data?.day;
  const monthDays: any[] = data?.monthDays || [];

  // Побудова сітки місяця (з понеділка по неділю)
  const calendarCells = useMemo(() => {
    if (!monthDays.length) return [];
    // weekdayIndex: 0 = Нд, 1 = Пн ... 6 = Сб -> перетворюємо в Mon=0..Sun=6
    const firstMonIdx = (monthDays[0].weekdayIndex + 6) % 7;
    const blanks = Array.from({ length: firstMonIdx }, () => null);
    return [...blanks, ...monthDays];
  }, [monthDays]);

  const activeBookings = (day?.bookings || []).filter((b: any) => b.status === 'active');
  const blockedCount = (day?.blockedSlots || []).filter((b: any) => b.kind === 'block').length;
  const freeCount = (day?.slots || []).filter((s: any) => s.status === 'free').length;

  return (
    <div className="cal-wrap">
      {feedback && (
        <div className={`cal-banner ${feedback.type}`}>
          <span>{feedback.text}</span>
          <button type="button" onClick={() => setFeedback(null)} aria-label="Закрити">
            <IconClose size={14} />
          </button>
        </div>
      )}

      {/* ─── Панель вибору майстра та швидких дат ─── */}
      <div className="card" style={{ marginBottom: 18 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
          {data?.canSwitchBarber !== false && barbers.length > 0 ? (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              {barbers.map((b) => {
                const active = String(b.id) === String(barberId || data?.barberId);
                return (
                  <button
                    key={b.id}
                    type="button"
                    className={`cal-barber-pill ${active ? 'active' : ''}`}
                    onClick={() => setBarberId(String(b.id))}
                  >
                    {b.image && <img src={b.image} alt="" className="cal-barber-avatar" />}
                    <span>{b.name}</span>
                    <span className="cal-barber-role">{b.title}</span>
                    {b.telegramLinked && (
                      <span title="Telegram підключено" style={{ color: active ? 'var(--on-accent)' : 'var(--accent)', display: 'inline-flex' }}>
                        <IconTelegram size={12} />
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="section-title" style={{ marginBottom: 0 }}>
              <IconCalendar size={17} /> Мій календар годин
            </div>
          )}

          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
            <button
              type="button"
              className={`mini-btn ${selectedDate === today ? 'active' : ''}`}
              onClick={() => selectDate(today)}
            >
              Сьогодні
            </button>
            <button
              type="button"
              className={`mini-btn ${selectedDate === shiftISO(today, 1) ? 'active' : ''}`}
              onClick={() => selectDate(shiftISO(today, 1))}
            >
              Завтра
            </button>
            <button
              type="button"
              className={`mini-btn ${selectedDate === shiftISO(today, 2) ? 'active' : ''}`}
              onClick={() => selectDate(shiftISO(today, 2))}
            >
              Післязавтра
            </button>
            <button type="button" className="mini-btn" onClick={() => load()} title="Оновити">
              <IconRefresh size={14} />
            </button>
          </div>
        </div>
      </div>

      {/* ─── Основна сітка: Місячний календар зліва + Керування днем справа ─── */}
      <div className="cal-grid">
        {/* ── Ліва колонка: Календар місяця ── */}
        <div className="card cal-month-card">
          <div className="cal-month-head">
            <button
              type="button"
              className="mini-btn"
              onClick={() => setMonth(shiftMonthISO(month, -1))}
              aria-label="Попередній місяць"
            >
              ←
            </button>
            <div className="cal-month-title">{monthTitle(month)}</div>
            <button
              type="button"
              className="mini-btn"
              onClick={() => setMonth(shiftMonthISO(month, 1))}
              aria-label="Наступний місяць"
            >
              →
            </button>
          </div>

          <div className="cal-weekdays">
            {WEEKDAY_HEADERS.map((wd, idx) => (
              <div key={wd} className={`cal-weekday ${idx >= 5 ? 'wknd' : ''}`}>
                {wd}
              </div>
            ))}
          </div>

          <div className="cal-days">
            {calendarCells.map((cell, idx) => {
              if (!cell) return <div key={`blank-${idx}`} className="cal-day-blank" />;
              const isSelected = cell.date === selectedDate;
              const isToday = cell.date === today;
              const isPast = cell.date < today;
              return (
                <button
                  key={cell.date}
                  type="button"
                  onClick={() => selectDate(cell.date)}
                  className={[
                    'cal-day',
                    isSelected ? 'selected' : '',
                    isToday ? 'today' : '',
                    !cell.working ? 'off' : '',
                    isPast && !isSelected ? 'past' : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                >
                  <span className="cal-day-num">{cell.day}</span>
                  <div className="cal-day-dots">
                    {!cell.working && <span className="cal-dot-off">вих</span>}
                    {cell.bookingsCount > 0 && (
                      <span className="cal-dot-book" title={`Записів: ${cell.bookingsCount}`}>
                        {cell.bookingsCount}
                      </span>
                    )}
                    {cell.blockedCount > 0 && (
                      <span className="cal-dot-lock" title={`Закритих годин: ${cell.blockedCount}`}>
                        <IconLock size={9} />
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>

          <div className="cal-legend">
            <span><i className="cal-leg-dot book" /> Записи</span>
            <span><i className="cal-leg-dot lock" /> Закриті години</span>
            <span><i className="cal-leg-dot off" /> Вихідний</span>
          </div>
        </div>

        {/* ── Права колонка: Слоти та записи обраної дати ── */}
        <div className="cal-day-panel">
          {loading && !day ? (
            <div className="empty-state">Завантаження розкладу…</div>
          ) : !day ? (
            <div className="empty-state">Спочатку додайте майстра в розділі «Майстри».</div>
          ) : (
            <>
              <div className="card">
                <div className="cal-day-head">
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                      <h2 className="cal-day-title">{humanDate(day.date)}</h2>
                      <span className={`badge ${day.working ? 'ok' : 'danger'}`}>
                        {day.working ? 'Робочий день' : 'Вихідний'}
                      </span>
                    </div>
                    <div className="cell-sub" style={{ marginTop: 6 }}>
                      Майстер: <strong style={{ color: 'var(--ink)' }}>{day.barberName}</strong> · Вільних годин:{' '}
                      <strong style={{ color: 'var(--ok)' }}>{freeCount}</strong> · Записів:{' '}
                      <strong style={{ color: 'var(--accent-strong)' }}>{activeBookings.length}</strong> · Закрито вручну:{' '}
                      <strong style={{ color: 'var(--danger)' }}>{blockedCount}</strong>
                    </div>
                  </div>

                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="mini-btn"
                      onClick={() => selectDate(shiftISO(selectedDate, -1))}
                      title="Попередній день"
                    >
                      ← День
                    </button>
                    <button
                      type="button"
                      className="mini-btn"
                      onClick={() => selectDate(shiftISO(selectedDate, 1))}
                      title="Наступний день"
                    >
                      День →
                    </button>
                    <button
                      type="button"
                      className={`mini-btn ${day.working ? 'danger' : 'ok'}`}
                      onClick={handleToggleDayOff}
                      disabled={busyDay}
                    >
                      {day.working ? 'Зробити вихідним (1 день)' : 'Відкрити цей день'}
                    </button>
                  </div>
                </div>

                {!day.working && (
                  <div className="cal-dayoff-box">
                    <div>
                      <strong>Цей день позначено як вихідний</strong> ({day.dayOffReason || 'за графіком'}).
                      Клієнти не можуть записатися на {day.date}.
                    </div>
                    <button type="button" className="mini-btn active" onClick={handleToggleDayOff} disabled={busyDay}>
                      Відкрити {day.date} для запису
                    </button>
                  </div>
                )}

                {/* Панель перемикання режиму кліку + причина блокування */}
                {day.working && (
                  <div className="cal-controls-bar">
                    <div className="cal-mode-switch" role="group" aria-label="Режим натискання на годину">
                      <button
                        type="button"
                        className={`cal-mode-btn ${clickMode === 'block' ? 'active' : ''}`}
                        onClick={() => setClickMode('block')}
                      >
                        <IconLock size={13} /> 1-клік: Закрити / відкрити годину
                      </button>
                      <button
                        type="button"
                        className={`cal-mode-btn ${clickMode === 'phone' ? 'active' : ''}`}
                        onClick={() => setClickMode('phone')}
                      >
                        <IconPhone size={13} /> Запис по телефону
                      </button>
                    </div>

                    {clickMode === 'block' && (
                      <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                        <select
                          className="field"
                          style={{ padding: '7px 10px', fontSize: 12.5, width: 'auto', minWidth: 165 }}
                          value={blockReason}
                          onChange={(e) => setBlockReason(e.target.value)}
                          aria-label="Причина закриття часу"
                        >
                          {BLOCK_REASONS.map((r) => (
                            <option key={r} value={r}>
                              {r}
                            </option>
                          ))}
                        </select>
                        {blockedCount > 0 && (
                          <button type="button" className="mini-btn" onClick={handleClearBlocks} disabled={busyDay}>
                            Зняти всі блоки ({blockedCount})
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* Сітка годин дня */}
                {day.working && (
                  <div className="cal-slots-grid">
                    {(day.slots || []).map((cell: any) => {
                      const isBusy = busySlot === cell.time;
                      const isBooked = cell.status === 'booked';
                      const isBlocked = cell.status === 'blocked';
                      const isOutside = cell.status === 'outside';

                      const handleClick = () => {
                        if (isBusy || isBooked) return;
                        if (clickMode === 'phone' && cell.status === 'free') {
                          openPhoneModal(cell.time);
                        } else {
                          handleToggleSlot(cell.time);
                        }
                      };

                      return (
                        <div key={cell.time} className={`cal-slot-tile ${cell.status} ${isBusy ? 'busy' : ''}`}>
                          <button
                            type="button"
                            className="cal-slot-main"
                            onClick={handleClick}
                            disabled={isBusy || isBooked}
                            title={
                              isBooked
                                ? `${cell.booking?.customerName} (${cell.booking?.serviceName})`
                                : isBlocked
                                ? `Закрито: ${cell.block?.reason || 'Закрито'}. Натисніть, щоб відкрити.`
                                : isOutside
                                ? 'Поза тижневим графіком. Натисніть, щоб відкрити додатково тільки на цю дату.'
                                : clickMode === 'phone'
                                ? 'Натисніть, щоб створити запис по телефону на цю годину'
                                : 'Натисніть, щоб закрити цю годину ТІЛЬКИ на цю дату'
                            }
                          >
                            <span className="cal-slot-time">{cell.time}</span>
                            <span className="cal-slot-state">
                              {isBooked ? (
                                <>
                                  {cell.booking?.source === 'phone' ? <IconPhone size={11} /> : <IconCheck size={11} />}
                                  <span className="cal-slot-who">{cell.booking?.customerName}</span>
                                </>
                              ) : isBlocked ? (
                                <>
                                  <IconLock size={11} /> Закрито
                                </>
                              ) : isOutside ? (
                                <>+ Відкрити</>
                              ) : (
                                <>
                                  <IconUnlock size={11} /> Вільно
                                </>
                              )}
                            </span>
                          </button>
                          {cell.status === 'free' && (
                            <button
                              type="button"
                              className="cal-slot-phone-quick"
                              onClick={() => openPhoneModal(cell.time)}
                              title={`Записати клієнта по телефону на ${cell.time}`}
                              aria-label={`Запис по телефону на ${cell.time}`}
                            >
                              <IconPlus size={12} />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {day.working && (
                  <p className="card-hint" style={{ marginTop: 14 }}>
                    Зміни тут діють <strong>виключно на {day.date}</strong> і не впливають на інші дні тижня.
                    Натисніть «+» у куті вільної години, щоб одразу додати запис по телефону з імʼям та тривалістю.
                  </p>
                )}
              </div>

              {/* ── Список записів на обраний день ── */}
              <div className="card" style={{ marginTop: 16 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginBottom: 14 }}>
                  <div className="section-title" style={{ marginBottom: 0 }}>
                    <IconClock size={16} /> Записи на {day.date}
                  </div>
                  {day.working && (
                    <button
                      type="button"
                      className="mini-btn active"
                      onClick={() => {
                        const firstFree = (day.slots || []).find((s: any) => s.status === 'free');
                        openPhoneModal(firstFree?.time || '12:00');
                      }}
                    >
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        <IconPhone size={13} /> Запис по телефону
                      </span>
                    </button>
                  )}
                </div>

                {activeBookings.length === 0 ? (
                  <div className="empty-state" style={{ padding: '28px 18px' }}>
                    На {day.date} активних записів немає.
                  </div>
                ) : (
                  <div style={{ display: 'grid', gap: 10 }}>
                    {activeBookings.map((bk: any) => (
                      <div key={bk.id} className="cal-booking-card">
                        <div className="cal-booking-time">
                          <strong>{bk.timeSlot}</strong>
                          <span>до {bk.endTime}</span>
                          <span>{bk.duration} хв</span>
                        </div>
                        <div style={{ flex: 1, minWidth: 180 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                            <strong style={{ fontSize: 15 }}>{bk.customerName}</strong>
                            <span
                              className={`badge ${
                                bk.source === 'phone' ? 'accent' : bk.source === 'widget' ? 'info' : 'ok'
                              }`}
                            >
                              {bk.source === 'phone'
                                ? 'По телефону'
                                : bk.source === 'widget'
                                ? 'Віджет'
                                : 'Онлайн'}
                            </span>
                            <span className="cell-sub">#{bk.id}</span>
                          </div>
                          <div className="cell-sub" style={{ marginTop: 4 }}>
                            {bk.serviceName}
                            {bk.servicePrice ? ` · ${bk.servicePrice}` : ''}
                          </div>
                          {bk.adminNote && <div className="cell-sub">📝 {bk.adminNote}</div>}
                        </div>
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                          {bk.customerPhone && (
                            <a href={`tel:${bk.customerPhone}`} className="mini-btn" style={{ textDecoration: 'none' }}>
                              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                                <IconPhone size={12} /> {bk.customerPhone}
                              </span>
                            </a>
                          )}
                          <button
                            type="button"
                            className="mini-btn danger"
                            onClick={() => handleBookingStatus(bk.id, 'cancelled')}
                          >
                            Скасувати
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {/* ─── Нативний <dialog> для запису по телефону ─── */}
      <dialog
        ref={dialogRef}
        className="native-dialog"
        aria-labelledby={dialogTitleId}
        {...({ closedby: 'any' } as any)}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
          <div>
            <h1 id={dialogTitleId} className="modal-title" style={{ margin: 0 }}>
              Запис по телефону
            </h1>
            <div className="modal-sub" style={{ marginBottom: 16 }}>
              {day?.barberName} · {humanDate(selectedDate)} о {phoneModalSlot}
            </div>
          </div>
          <button
            type="button"
            className="mini-btn"
            onClick={() => dialogRef.current?.close()}
            aria-label="Закрити вікно"
          >
            <IconClose size={14} />
          </button>
        </div>

        <form onSubmit={submitPhoneBooking}>
          <div className="form-row">
            <div className="form-field">
              <label>Час початку</label>
              <input
                className="field"
                type="time"
                value={phoneModalSlot || ''}
                onChange={(e) => setPhoneModalSlot(e.target.value)}
                required
              />
            </div>
            <div className="form-field">
              <label>Тривалість</label>
              <select
                className="field"
                value={phoneDuration}
                onChange={(e) => setPhoneDuration(Number(e.target.value))}
              >
                <option value={30}>30 хв</option>
                <option value={45}>45 хв</option>
                <option value={60}>60 хв (1 год)</option>
                <option value={75}>75 хв</option>
                <option value={90}>90 хв (1.5 год)</option>
                <option value={120}>120 хв (2 год)</option>
              </select>
            </div>
          </div>

          <div className="form-field" style={{ marginBottom: 14 }}>
            <label>Послуга (необовʼязково)</label>
            <select
              className="field"
              value={phoneServiceId}
              onChange={(e) => {
                setPhoneServiceId(e.target.value);
                const found = (data?.services || []).find((s: any) => String(s.id) === e.target.value);
                if (found?.duration) setPhoneDuration(Number(found.duration));
              }}
            >
              <option value="">Без привʼязки до послуги</option>
              {(data?.services || []).map((s: any) => (
                <option key={s.id} value={String(s.id)}>
                  {s.name} — {s.price} ({s.duration || 60} хв)
                </option>
              ))}
            </select>
          </div>

          <div className="form-row">
            <div className="form-field">
              <label>Імʼя клієнта</label>
              <input
                className="field"
                autoFocus
                placeholder="Напр.: Олександр (або залиште порожнім)"
                value={phoneName}
                onChange={(e) => setPhoneName(e.target.value)}
              />
            </div>
            <div className="form-field">
              <label>Телефон (необовʼязково)</label>
              <input
                className="field"
                type="tel"
                placeholder="+380 50 123 45 67"
                value={phoneNumber}
                onChange={(e) => setPhoneNumber(e.target.value)}
              />
            </div>
          </div>

          <div className="form-field" style={{ marginBottom: 18 }}>
            <label>Коментар (необовʼязково)</label>
            <input
              className="field"
              placeholder="Напр.: постійний клієнт, стрижка + борода"
              value={phoneNote}
              onChange={(e) => setPhoneNote(e.target.value)}
            />
          </div>

          <div style={{ display: 'flex', gap: 10 }}>
            <button
              type="button"
              className="btn-outline"
              style={{ flex: '0 0 auto', padding: '14px 18px' }}
              onClick={() => dialogRef.current?.close()}
            >
              Скасувати
            </button>
            <button type="submit" className="btn-primary" disabled={savingPhone}>
              {savingPhone ? 'Збереження…' : `Записати на ${phoneModalSlot}`}
            </button>
          </div>
        </form>
      </dialog>
    </div>
  );
}

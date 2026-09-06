"use client";
import { useEffect, useMemo, useState } from 'react';

/**
 * Віджет онлайн-запису для вставки на чужий сайт через iframe.
 *
 * Без Google-входу: у сторонньому фреймі він не працює, та й клієнт не стане
 * реєструватися заради стрижки. Достатньо імені й телефону.
 * Тема береться з ?theme=light|dark, акцент — з ?accent=%23C9A227.
 */

function todayISO() {
  return new Date().toISOString().slice(0, 10);
}

function humanDate(iso: string) {
  const d = new Date(`${iso}T00:00:00`);
  const days = ['Нд', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];
  const months = ['січ', 'лют', 'бер', 'кві', 'тра', 'чер', 'лип', 'сер', 'вер', 'жов', 'лис', 'гру'];
  return `${days[d.getDay()]}, ${d.getDate()} ${months[d.getMonth()]}`;
}

export default function WidgetPage() {
  const [theme, setTheme] = useState('dark');
  const [accent, setAccent] = useState('');

  const [barbers, setBarbers] = useState<any[]>([]);
  const [services, setServices] = useState<any[]>([]);
  const [salon, setSalon] = useState<any>({});

  const [barberId, setBarberId] = useState('');
  const [service, setService] = useState<any>(null);
  const [date, setDate] = useState(todayISO());
  const [slots, setSlots] = useState<{ time: string; available: boolean }[]>([]);
  const [slot, setSlot] = useState('');
  const [dayOff, setDayOff] = useState(false);
  const [loadingSlots, setLoadingSlots] = useState(false);

  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState<any>(null);

  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    setTheme(p.get('theme') === 'light' ? 'light' : 'dark');
    if (p.get('accent')) setAccent(p.get('accent') as string);
    if (p.get('barber')) setBarberId(p.get('barber') as string);
  }, []);

  useEffect(() => {
    fetch(`/api/widget?barberId=${barberId || 'all'}`)
      .then((r) => r.json())
      .then((d) => {
        setBarbers(d.barbers || []);
        setServices(d.services || []);
        setSalon(d.salon || {});
        if (!barberId && d.barbers?.length === 1) setBarberId(d.barbers[0].id);
      })
      .catch(() => setError('Не вдалося завантажити. Оновіть сторінку.'));
    // Список послуг залежить від майстра, тому перезапитуємо при його зміні
  }, [barberId]);

  useEffect(() => {
    if (!barberId || !date) {
      setSlots([]);
      return;
    }
    setLoadingSlots(true);
    setSlot('');
    const duration = service?.duration || 60;
    fetch(`/api/bookings?action=slots&barberId=${barberId}&date=${date}&duration=${duration}`)
      .then((r) => r.json())
      .then((d) => {
        setSlots(d.availableSlots || []);
        setDayOff(!!d.dayOff);
      })
      .catch(() => setSlots([]))
      .finally(() => setLoadingSlots(false));
  }, [barberId, date, service]);

  // Наступні 14 днів — довший горизонт у вузькому фреймі не читається
  const days = useMemo(
    () =>
      Array.from({ length: 14 }, (_, i) => {
        const d = new Date();
        d.setDate(d.getDate() + i);
        return d.toISOString().slice(0, 10);
      }),
    []
  );

  const submit = async () => {
    setSending(true);
    setError('');
    try {
      const res = await fetch('/api/widget', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          barberId,
          date,
          timeSlot: slot,
          name,
          phone,
          serviceId: service?.id || null,
          serviceName: service?.name || 'Стрижка',
          servicePrice: service?.price || '',
          duration: service?.duration || 60,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || 'Не вдалося записатися');
        return;
      }
      setDone({ ...json, date, slot, service: service?.name });
    } catch {
      setError('Немає звʼязку. Спробуйте ще раз.');
    } finally {
      setSending(false);
    }
  };

  const canSubmit = barberId && date && slot && name.trim().length > 1 && phone.replace(/\D/g, '').length >= 9;
  const barber = barbers.find((b) => String(b.id) === String(barberId));

  return (
    <div
      className={`wg wg-${theme}`}
      style={accent ? ({ ['--wg-accent' as any]: accent } as React.CSSProperties) : undefined}
    >
      {done ? (
        <div className="wg-done">
          <div className="wg-done-mark">✓</div>
          <h2>Записали</h2>
          <p className="wg-done-sub">
            {humanDate(done.date)} о {done.slot}
            {done.service ? ` · ${done.service}` : ''}
            {barber ? ` · ${barber.name}` : ''}
          </p>
          <p className="wg-hint">{done.message}</p>
          {salon.phone && <p className="wg-hint">Питання — {salon.phone}</p>}
          <button
            className="wg-btn ghost"
            onClick={() => {
              setDone(null);
              setSlot('');
              setName('');
              setPhone('');
            }}
          >
            Записати ще когось
          </button>
        </div>
      ) : (
        <>
          <div className="wg-step">
            <div className="wg-label">Майстер</div>
            <div className="wg-chips">
              {barbers.map((b) => (
                <button
                  key={b.id}
                  className={`wg-chip ${String(barberId) === String(b.id) ? 'on' : ''}`}
                  onClick={() => setBarberId(String(b.id))}
                >
                  {b.name}
                </button>
              ))}
              {!barbers.length && <div className="wg-hint">Завантаження…</div>}
            </div>
          </div>

          <div className="wg-step">
            <div className="wg-label">Послуга</div>
            <div className="wg-services">
              {services.map((s) => (
                <button
                  key={s.id}
                  className={`wg-service ${service?.id === s.id ? 'on' : ''}`}
                  onClick={() => setService(s)}
                >
                  <span className="wg-service-name">{s.name}</span>
                  <span className="wg-service-meta">
                    {s.price} · {s.duration} хв
                  </span>
                </button>
              ))}
              {!services.length && <div className="wg-hint">Оберіть майстра</div>}
            </div>
          </div>

          <div className="wg-step">
            <div className="wg-label">Дата</div>
            <div className="wg-days">
              {days.map((d) => (
                <button key={d} className={`wg-day ${date === d ? 'on' : ''}`} onClick={() => setDate(d)}>
                  {humanDate(d)}
                </button>
              ))}
            </div>
          </div>

          <div className="wg-step">
            <div className="wg-label">Час</div>
            {!barberId ? (
              <div className="wg-hint">Спершу оберіть майстра</div>
            ) : loadingSlots ? (
              <div className="wg-hint">Шукаємо вільні години…</div>
            ) : dayOff ? (
              <div className="wg-hint">Цього дня майстер не працює. Оберіть іншу дату.</div>
            ) : !slots.length ? (
              <div className="wg-hint">На цей день вільних годин немає.</div>
            ) : (
              <div className="wg-slots">
                {slots.map((s) => (
                  <button
                    key={s.time}
                    className={`wg-slot ${slot === s.time ? 'on' : ''}`}
                    disabled={!s.available}
                    onClick={() => setSlot(s.time)}
                  >
                    {s.time}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="wg-step">
            <div className="wg-label">Контакти</div>
            <input
              className="wg-input"
              placeholder="Як вас звати"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <input
              className="wg-input"
              type="tel"
              placeholder="+380 67 123 45 67"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
            />
          </div>

          {error && <div className="wg-error">{error}</div>}

          <button className="wg-btn" onClick={submit} disabled={!canSubmit || sending}>
            {sending ? 'Записуємо…' : slot ? `Записатися на ${slot}` : 'Оберіть час'}
          </button>

          {salon.address && <p className="wg-hint center">{salon.address}</p>}
        </>
      )}
    </div>
  );
}

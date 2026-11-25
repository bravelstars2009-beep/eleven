"use client";
import { useEffect, useState } from 'react';
import { IconPlus, IconTrash, IconImage, IconTelegram, IconCopy, IconCheck } from '@/components/Icons';

const WEEKDAYS = ['Понеділок', 'Вівторок', 'Середа', 'Четвер', "П'ятниця", 'Субота', 'Неділя'];

const DAYS_FOR_SLOTS = [
  { id: '1', label: 'Понеділок' },
  { id: '2', label: 'Вівторок' },
  { id: '3', label: 'Середа' },
  { id: '4', label: 'Четвер' },
  { id: '5', label: "П'ятниця" },
  { id: '6', label: 'Субота' },
  { id: '0', label: 'Неділя' },
];

const GRADES = [
  { id: 'junior', label: 'Молодший майстер', rate: 35 },
  { id: 'barber', label: 'Барбер', rate: 40 },
  { id: 'top', label: 'Топ-барбер', rate: 45 },
  { id: 'ambassador', label: 'Амбасадор', rate: 50 },
];

const ALL_SLOTS: string[] = [];
for (let h = 10; h <= 23; h++) {
  ALL_SLOTS.push(`${h}:00`, `${h}:30`);
}

export function BarbersTab({ barbers, setBarbers, onSaved }: { barbers: any[]; setBarbers: (b: any[]) => void; onSaved: () => void }) {
  const [savingId, setSavingId] = useState<number | string | null>(null);
  const [activeDayByBarber, setActiveDayByBarber] = useState<Record<number, string>>({});
  const [branches, setBranches] = useState<any[]>([]);
  const [botUsername, setBotUsername] = useState('ElevenSupportsBot');
  const [copiedId, setCopiedId] = useState<number | string | null>(null);
  const [testResult, setTestResult] = useState<Record<string, { ok: boolean; msg: string }>>({});

  useEffect(() => {
    fetch('/api/admin/branches')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setBranches(d?.branches || []))
      .catch(() => {});
    fetch('/api/admin/barbers')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.botUsername) setBotUsername(d.botUsername);
      })
      .catch(() => {});
  }, []);

  const patch = (index: number, changes: Record<string, any>) => {
    const next = [...barbers];
    next[index] = { ...next[index], ...changes };
    setBarbers(next);
  };

  const save = async (barber: any, index: number) => {
    const key = barber.id ?? `new-${index}`;
    setSavingId(key);
    const res = await fetch('/api/admin/barbers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(barber),
    });
    const json = await res.json().catch(() => ({}));
    setSavingId(null);
    if (res.ok && barber.id) {
      setTestResult((prev) => ({
        ...prev,
        [String(barber.id)]: {
          ok: true,
          msg: json.telegramLinked
            ? 'Збережено. Telegram підключено — сповіщення активні.'
            : 'Збережено. Щоб увімкнути сповіщення, майстер має відкрити посилання в боті.',
        },
      }));
    }
    onSaved();
  };

  const sendTest = async (barberId: number | string) => {
    setTestResult((prev) => ({ ...prev, [String(barberId)]: { ok: true, msg: 'Надсилаємо тест…' } }));
    const res = await fetch('/api/admin/barbers', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ barberId }),
    });
    const json = await res.json().catch(() => ({}));
    setTestResult((prev) => ({
      ...prev,
      [String(barberId)]: {
        ok: res.ok,
        msg: res.ok ? 'Тестове повідомлення надіслано в Telegram!' : json.error || 'Помилка відправки',
      },
    }));
  };

  const copyConnectLink = (barber: any) => {
    if (!barber.telegram_token) return;
    const url = `https://t.me/${botUsername}?start=barber_${barber.telegram_token}`;
    navigator.clipboard?.writeText(url);
    setCopiedId(barber.id);
    setTimeout(() => setCopiedId(null), 2500);
  };

  const remove = async (barber: any, index: number) => {
    if (barber.id) {
      if (!confirm('Видалити майстра?')) return;
      await fetch(`/api/admin/barbers?id=${barber.id}`, { method: 'DELETE' });
      onSaved();
    } else {
      setBarbers(barbers.filter((_, i) => i !== index));
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      {barbers.map((b, index) => {
        const daysOff: string[] = String(b.days_off || '').split(',').map((s) => s.trim()).filter(Boolean);
        let slotsJson: Record<string, string[]> = {};
        if (b.time_slots && String(b.time_slots).startsWith('{')) {
          try {
            slotsJson = JSON.parse(String(b.time_slots));
          } catch {}
        } else if (b.time_slots) {
          const legacy = String(b.time_slots).split(',').map((s) => s.trim()).filter(Boolean);
          slotsJson = { '1': legacy, '2': legacy, '3': legacy, '4': legacy, '5': legacy, '6': legacy, '0': legacy };
        } else {
          slotsJson = { '1': ALL_SLOTS, '2': ALL_SLOTS, '3': ALL_SLOTS, '4': ALL_SLOTS, '5': ALL_SLOTS, '6': ALL_SLOTS, '0': ALL_SLOTS };
        }

        const activeDay = activeDayByBarber[index] || '1';
        const slots = slotsJson[activeDay] || [];
        const connectUrl = b.telegram_token ? `https://t.me/${botUsername}?start=barber_${b.telegram_token}` : '';
        const tgFeedback = b.id ? testResult[String(b.id)] : null;

        return (
          <div className="card" key={b.id || `new-${index}`}>
            <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap' }}>
              <div style={{ position: 'relative', width: 72, height: 72, flexShrink: 0 }}>
                {b.image_base64 ? (
                  <img
                    src={b.image_base64}
                    alt=""
                    style={{ width: 72, height: 72, borderRadius: '50%', objectFit: 'cover', border: '1px solid var(--line)' }}
                  />
                ) : (
                  <div
                    style={{
                      width: 72,
                      height: 72,
                      borderRadius: '50%',
                      background: 'var(--surface-3)',
                      border: '1px solid var(--line)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      color: 'var(--ink-faint)',
                    }}
                  >
                    <IconImage size={22} />
                  </div>
                )}
                <label
                  style={{
                    position: 'absolute',
                    bottom: -4,
                    right: -4,
                    background: 'var(--accent)',
                    color: 'var(--on-accent)',
                    width: 26,
                    height: 26,
                    borderRadius: '50%',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    cursor: 'pointer',
                  }}
                  title="Завантажити фото"
                >
                  <IconImage size={13} />
                  <input
                    type="file"
                    accept="image/*"
                    style={{ display: 'none' }}
                    onChange={async (e) => {
                      if (!e.target.files?.[0]) return;
                      const formData = new FormData();
                      formData.append('file', e.target.files[0]);
                      const res = await fetch('/api/admin/upload', { method: 'POST', body: formData });
                      const data = await res.json();
                      if (data.success) patch(index, { image_base64: data.url });
                    }}
                  />
                </label>
              </div>

              <div style={{ flex: '1 1 320px', minWidth: 0 }}>
                <div className="form-row">
                  <div className="form-field">
                    <label>Імʼя</label>
                    <input className="field" value={b.name || ''} onChange={(e) => patch(index, { name: e.target.value })} />
                  </div>
                  <div className="form-field">
                    <label>Посада</label>
                    <input className="field" value={b.title || ''} onChange={(e) => patch(index, { title: e.target.value })} />
                  </div>
                </div>

                <div className="form-row">
                  <div className="form-field">
                    <label>Грейд</label>
                    <select
                      className="field"
                      value={b.grade || 'junior'}
                      onChange={(e) => {
                        const grade = GRADES.find((g) => g.id === e.target.value);
                        patch(index, { grade: e.target.value, commission_rate: grade?.rate ?? 35 });
                      }}
                    >
                      {GRADES.map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.label} — {g.rate}%
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="form-field">
                    <label>Ставка, %</label>
                    <input
                      className="field"
                      type="number"
                      step="0.5"
                      value={b.commission_rate ?? 35}
                      onChange={(e) => patch(index, { commission_rate: e.target.value })}
                    />
                  </div>
                  <div className="form-field">
                    <label>Оклад за місяць, грн</label>
                    <input
                      className="field"
                      type="number"
                      step="100"
                      placeholder="0 — тільки відсоток"
                      value={b.fixed_salary ?? 0}
                      onChange={(e) => patch(index, { fixed_salary: e.target.value })}
                    />
                  </div>
                  <div className="form-field">
                    <label>Відсоток із продажу товару, %</label>
                    <input
                      className="field"
                      type="number"
                      step="0.5"
                      placeholder="0 — без відсотка"
                      value={b.goods_commission_rate ?? 0}
                      onChange={(e) => patch(index, { goods_commission_rate: e.target.value })}
                    />
                    <span className="field-hint">
                      Окремо від ставки за послуги: скільки майстер отримує, продавши віск чи шампунь.
                    </span>
                  </div>
                  {branches.length > 1 && (
                    <div className="form-field">
                      <label>Філія</label>
                      <select
                        className="field"
                        value={b.branch_id ?? ''}
                        onChange={(e) => patch(index, { branch_id: e.target.value })}
                      >
                        {branches.map((br) => (
                          <option key={br.id} value={String(br.id)}>
                            {br.name}
                          </option>
                        ))}
                      </select>
                      <span className="field-hint">Визначає, до якої точки належать візити майстра.</span>
                    </div>
                  )}
                </div>

                {/* ─── Telegram-сповіщення та керування через бота ─── */}
                <div className="card" style={{ background: 'var(--surface-2)', marginBottom: 14, borderColor: b.telegram_id ? 'var(--accent-line)' : 'var(--line)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 10 }}>
                    <div className="section-title" style={{ marginBottom: 0, fontSize: 14 }}>
                      <IconTelegram size={15} /> Telegram-сповіщення та бот-календар
                    </div>
                    {b.telegram_id ? (
                      <span className="badge ok">✓ Підключено (ID: {b.telegram_id})</span>
                    ) : (
                      <span className="badge warn">Очікує підключення в боті</span>
                    )}
                  </div>

                  <p className="card-hint" style={{ marginBottom: 12 }}>
                    Вкажіть номер телефону або <code>@username</code> майстра. Коли майстер відкриє бота @{botUsername},
                    нові записи одразу приходитимуть у Telegram, і він зможе закривати години та додавати записи по телефону прямо в боті.
                  </p>

                  <div className="form-row" style={{ marginBottom: 10 }}>
                    <div className="form-field">
                      <label>Номер телефону в Telegram</label>
                      <input
                        className="field"
                        type="tel"
                        placeholder="+380 50 123 45 67"
                        value={b.telegram_phone || ''}
                        onChange={(e) => patch(index, { telegram_phone: e.target.value })}
                      />
                    </div>
                    <div className="form-field">
                      <label>@username у Telegram (необовʼязково)</label>
                      <input
                        className="field"
                        placeholder="@username"
                        value={b.telegram_username || ''}
                        onChange={(e) => patch(index, { telegram_username: e.target.value })}
                      />
                    </div>
                    <div className="form-field">
                      <label>Telegram Chat ID (підтягнеться сам)</label>
                      <input
                        className="field"
                        placeholder="Автоматично після запуску бота"
                        value={b.telegram_id || ''}
                        onChange={(e) => patch(index, { telegram_id: e.target.value })}
                      />
                    </div>
                  </div>

                  {b.id && (
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                      {connectUrl && (
                        <>
                          <button type="button" className="mini-btn active" onClick={() => copyConnectLink(b)}>
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                              {copiedId === b.id ? <IconCheck size={13} /> : <IconCopy size={13} />}
                              {copiedId === b.id ? 'Посилання скопійовано!' : 'Скопіювати посилання для майстра'}
                            </span>
                          </button>
                          <a
                            href={connectUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="mini-btn"
                            style={{ textDecoration: 'none' }}
                          >
                            Відкрити в Telegram ↗
                          </a>
                        </>
                      )}
                      {b.telegram_id && (
                        <button type="button" className="mini-btn ok" onClick={() => sendTest(b.id)}>
                          Надіслати тест у Telegram
                        </button>
                      )}
                    </div>
                  )}

                  {tgFeedback && (
                    <p
                      className="card-hint"
                      style={{ marginTop: 10, color: tgFeedback.ok ? 'var(--ok)' : 'var(--danger)' }}
                    >
                      {tgFeedback.msg}
                    </p>
                  )}
                </div>

                <p className="card-hint" style={{ marginBottom: 14 }}>
                  Оклад нараховується за календарний місяць. За коротший період у звіті береться
                  пропорційна частка: {Math.round(Number(b.fixed_salary ?? 0) / 2)} грн за півмісяця.
                </p>

                <label className="option-row" style={{ marginBottom: 16 }}>
                  <input
                    type="checkbox"
                    checked={b.deduct_materials !== false}
                    onChange={(e) => patch(index, { deduct_materials: e.target.checked })}
                  />
                  <div>
                    <div className="option-title">Спершу вирахувати матеріали</div>
                    <div className="option-hint">
                      Собівартість витратників знімається з чека, і лише від залишку рахується відсоток майстра.
                      Приклад: чек 1200 грн − 50 грн матеріалів = 1150 × {b.commission_rate ?? 35}% ={' '}
                      {Math.round((1150 * Number(b.commission_rate ?? 35)) / 100)} грн.
                    </div>
                  </div>
                </label>

                <div className="card" style={{ background: 'var(--surface-2)', marginBottom: 14 }}>
                  <div className="form-field">
                    <label>Регулярні вихідні (червоні — майстер НЕ працює щотижня в цей день)</label>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 14 }}>
                      {WEEKDAYS.map((day) => {
                        const on = daysOff.includes(day);
                        return (
                          <span
                            key={day}
                            className={`slot-toggle ${on ? 'off-danger' : ''}`}
                            onClick={() =>
                              patch(index, {
                                days_off: (on ? daysOff.filter((d) => d !== day) : [...daysOff, day]).join(', '),
                              })
                            }
                          >
                            {day}{on ? ' · вих' : ''}
                          </span>
                        );
                      })}
                    </div>

                    <label>Разові вихідні (відпустка, лікарняний — зручніше ставити у вкладці «Календар»)</label>
                    <div style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
                      <input
                        className="field"
                        type="date"
                        id={`dayoff-${index}`}
                        onClick={(e) => (e.target as HTMLInputElement).showPicker?.()}
                      />
                      <button
                        type="button"
                        className="mini-btn"
                        onClick={() => {
                          const input = document.getElementById(`dayoff-${index}`) as HTMLInputElement;
                          if (input?.value && !daysOff.includes(input.value)) {
                            patch(index, { days_off: [...daysOff, input.value].join(', ') });
                            input.value = '';
                          }
                        }}
                      >
                        <IconPlus size={14} />
                      </button>
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                      {daysOff
                        .filter((d) => !WEEKDAYS.includes(d))
                        .map((d) => (
                          <span key={d} className="tag">
                            {d}
                            <button
                              type="button"
                              onClick={() => patch(index, { days_off: daysOff.filter((x) => x !== d).join(', ') })}
                            >
                              ×
                            </button>
                          </span>
                        ))}
                    </div>
                  </div>
                </div>

                <div className="card" style={{ background: 'var(--surface-2)', marginBottom: 14 }}>
                  <div className="form-field">
                    <label>Шаблон робочих годин по днях тижня (зелені — відкриті для запису щотижня)</label>
                    <p className="card-hint" style={{ marginBottom: 10 }}>
                      Щоб закрити годину <strong>тільки на один конкретний день</strong> (наприклад, 12:30 сьогодні),
                      використовуйте вкладку <strong>«Календар»</strong> або Telegram-бота.
                    </p>
                    <div style={{ display: 'flex', gap: 6, marginBottom: 10, flexWrap: 'wrap' }}>
                      {DAYS_FOR_SLOTS.map((d) => (
                        <button
                          key={d.id}
                          type="button"
                          className={`mini-btn ${activeDay === d.id ? 'active' : ''}`}
                          onClick={() => setActiveDayByBarber({ ...activeDayByBarber, [index]: d.id })}
                        >
                          {d.label}
                        </button>
                      ))}
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                      {ALL_SLOTS.map((slot) => {
                        const on = slots.includes(slot);
                        return (
                          <span
                            key={slot}
                            className={`slot-toggle ${on ? 'on' : ''}`}
                            onClick={() => {
                              const next = on ? slots.filter((s) => s !== slot) : [...slots, slot].sort();
                              const newSlotsJson = { ...slotsJson, [activeDay]: next };
                              patch(index, { time_slots: JSON.stringify(newSlotsJson) });
                            }}
                          >
                            {slot}
                          </span>
                        );
                      })}
                    </div>
                  </div>
                </div>

                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                  <button
                    type="button"
                    className="btn-primary"
                    style={{ width: 'auto', padding: '12px 24px' }}
                    onClick={() => save(b, index)}
                  >
                    {savingId === (b.id ?? `new-${index}`) ? 'Збереження…' : 'Зберегти'}
                  </button>
                  <button type="button" className="mini-btn danger" onClick={() => remove(b, index)}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <IconTrash size={13} /> {b.id ? 'Видалити' : 'Скасувати'}
                    </span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })}

      <button
        type="button"
        className="mini-btn"
        onClick={() =>
          setBarbers([
            ...barbers,
            { name: '', title: '', image_base64: null, grade: 'junior', commission_rate: 35, deduct_materials: true },
          ])
        }
      >
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <IconPlus size={14} /> Додати майстра
        </span>
      </button>
    </div>
  );
}

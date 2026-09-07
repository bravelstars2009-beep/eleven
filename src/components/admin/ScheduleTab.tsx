"use client";
import { useCallback, useEffect, useRef, useState } from 'react';
import { IconRefresh, IconClose, IconCheck, IconAlert } from '@/components/Icons';

function money(n: number) {
  return `${Number(n || 0).toLocaleString('uk-UA', { maximumFractionDigits: 0 })} грн`;
}

function currentMonth() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function shiftMonth(month: string, delta: number) {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

const MONTHS = [
  'Січень', 'Лютий', 'Березень', 'Квітень', 'Травень', 'Червень',
  'Липень', 'Серпень', 'Вересень', 'Жовтень', 'Листопад', 'Грудень',
];

function monthLabel(month: string) {
  const [y, m] = month.split('-').map(Number);
  return `${MONTHS[m - 1]} ${y}`;
}

/**
 * Табель на місяць: майстри в рядках, дні в колонках.
 * Клік по клітинці перемикає робочий день і вихідний, довгий клік —
 * відкриває зміну з годинами. Ці дані читає форма запису на сайті.
 */
export function ScheduleTab() {
  const [month, setMonth] = useState(currentMonth());
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<any | null>(null);
  const today = new Date().toISOString().slice(0, 10);

  /**
   * На телефоні правої кнопки немає, тож години зміни відкриває довге
   * натискання. Прапорець потрібен, щоб після нього не спрацював ще й
   * звичайний клік і не перемкнув день у зворотний бік.
   */
  const longPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressFired = useRef(false);

  const openShift = (cell: any, row: any) =>
    setEditing({ ...cell, barberId: row.barberId, barberName: row.name, defaults: row });

  const startLongPress = (cell: any, row: any) => {
    longPressFired.current = false;
    longPressTimer.current = setTimeout(() => {
      longPressFired.current = true;
      openShift(cell, row);
    }, 500);
  };

  const cancelLongPress = () => {
    if (longPressTimer.current) clearTimeout(longPressTimer.current);
    longPressTimer.current = null;
  };

  useEffect(() => () => cancelLongPress(), []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/admin/schedule?month=${month}`);
      if (res.ok) setData(await res.json());
    } finally {
      setLoading(false);
    }
  }, [month]);

  useEffect(() => {
    load();
  }, [load]);

  const toggleDay = async (barberId: string, cell: any, defaults: { start: string; end: string }) => {
    await fetch('/api/admin/schedule', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        barberId,
        date: cell.date,
        working: !cell.working,
        start: defaults.start,
        end: defaults.end,
      }),
    });
    load();
  };

  const resetBarber = async (barberId: string, name: string) => {
    if (!confirm(`Прибрати всі ручні правки ${name} за ${monthLabel(month)}? Місяць повернеться до загального графіка майстра.`)) return;
    await fetch('/api/admin/schedule', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'reset', barberId, month }),
    });
    load();
  };

  const rows = data?.rows || [];

  return (
    <div>
      <div className="card" style={{ marginBottom: 18 }}>
        <div className="card-title">Як працює табель</div>
        <p className="card-hint">
          Клік по дню перемикає «працює / вихідний», клік по годинах — відкриває зміну з іншим
          часом. Незаповнені дні беруться з загального графіка майстра, який задається у розділі
          «Майстри». Форма запису на сайті читає саме цю таблицю: у вихідний день слоти не
          пропонуються, а в короткій зміні показуються лише її години.
        </p>
      </div>

      <div className="toolbar">
        <button className="mini-btn" onClick={() => setMonth(shiftMonth(month, -1))}>← Попередній</button>
        <div className="chip accent" style={{ fontSize: 14, padding: '8px 16px' }}>{monthLabel(month)}</div>
        <button className="mini-btn" onClick={() => setMonth(shiftMonth(month, 1))}>Наступний →</button>
        <button className="mini-btn" onClick={() => setMonth(currentMonth())}>Поточний місяць</button>
        <div style={{ flex: 1 }} />
        <button className="mini-btn" onClick={load}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <IconRefresh size={14} /> Оновити
          </span>
        </button>
      </div>

      {loading && !data ? (
        <div className="empty-state">Завантаження табеля…</div>
      ) : rows.length === 0 ? (
        <div className="empty-state">
          Спочатку додайте майстрів у розділі «Майстри» — тоді тут з'явиться їхній графік.
        </div>
      ) : (
        <>
          <div className="stat-grid">
            <div className="stat">
              <div className="stat-label">Робочих днів разом</div>
              <div className="stat-value">{rows.reduce((s: number, r: any) => s + r.totals.days, 0)}</div>
            </div>
            <div className="stat">
              <div className="stat-label">Годин у зміні</div>
              <div className="stat-value">{Math.round(rows.reduce((s: number, r: any) => s + r.totals.hours, 0))}</div>
            </div>
            <div className="stat">
              <div className="stat-label">Візитів за місяць</div>
              <div className="stat-value">{rows.reduce((s: number, r: any) => s + r.totals.visits, 0)}</div>
            </div>
            <div className="stat">
              <div className="stat-label">Виручка за місяць</div>
              <div className="stat-value accent">
                {money(rows.reduce((s: number, r: any) => s + r.totals.revenue, 0))}
              </div>
            </div>
          </div>

          <div className="table-wrap">
            <table className="data schedule-table" style={{ minWidth: 1100 }}>
              <thead>
                <tr>
                  <th style={{ position: 'sticky', left: 0, zIndex: 2, background: 'var(--surface-2)', minWidth: 170 }}>
                    Майстер
                  </th>
                  {(data.days || []).map((d: string) => {
                    const day = Number(d.slice(8, 10));
                    const wd = new Date(`${d}T00:00:00Z`).getUTCDay();
                    const weekend = wd === 0 || wd === 6;
                    return (
                      <th
                        key={d}
                        className={`sched-head ${weekend ? 'weekend' : ''} ${d === today ? 'today' : ''}`}
                        title={d}
                      >
                        {day}
                      </th>
                    );
                  })}
                  <th style={{ minWidth: 120 }}>Разом</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r: any) => (
                  <tr key={r.barberId}>
                    <td style={{ position: 'sticky', left: 0, zIndex: 1, background: 'var(--surface-1)' }}>
                      <div style={{ fontWeight: 600 }}>{r.name}</div>
                      <div className="cell-sub">{r.title}</div>
                      <button
                        className="mini-btn"
                        style={{ marginTop: 6, fontSize: 10.5, padding: '4px 8px' }}
                        onClick={() => resetBarber(r.barberId, r.name)}
                      >
                        Скинути місяць
                      </button>
                    </td>

                    {r.cells.map((cell: any) => (
                      <td key={cell.date} style={{ padding: 3, textAlign: 'center' }}>
                        <button
                          className={`sched-cell ${cell.working ? 'on' : 'off'} ${cell.custom ? 'custom' : ''} ${cell.date === today ? 'today' : ''}`}
                          title={`${cell.date}, ${cell.weekday}\n${cell.working ? `${cell.start}–${cell.end}` : 'вихідний'}${cell.visits ? `\nвізитів: ${cell.visits}` : ''}${cell.note ? `\n${cell.note}` : ''}`}
                          onClick={() => {
                            // Довге натискання вже відкрило вікно — короткий клік після нього ігноруємо
                            if (longPressFired.current) {
                              longPressFired.current = false;
                              return;
                            }
                            toggleDay(r.barberId, cell, { start: r.defaultStart, end: r.defaultEnd });
                          }}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            openShift(cell, r);
                          }}
                          onTouchStart={() => startLongPress(cell, r)}
                          onTouchEnd={cancelLongPress}
                          onTouchMove={cancelLongPress}
                          onTouchCancel={cancelLongPress}
                        >
                          {cell.working ? (cell.visits > 0 ? cell.visits : '') : '—'}
                        </button>
                      </td>
                    ))}

                    <td className="num">
                      <div style={{ fontWeight: 700 }}>{r.totals.days} дн.</div>
                      <div className="cell-sub">{r.totals.hours} год · {r.totals.visits} візитів</div>
                      <div className="cell-sub" style={{ color: 'var(--accent-strong)' }}>{money(r.totals.revenue)}</div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', marginTop: 14, fontSize: 12.5, color: 'var(--ink-faint)' }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
              <span className="sched-cell on" style={{ width: 22, height: 22, pointerEvents: 'none' }} /> робочий день
            </span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
              <span className="sched-cell off" style={{ width: 22, height: 22, pointerEvents: 'none' }} /> вихідний
            </span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
              <span className="sched-cell on custom" style={{ width: 22, height: 22, pointerEvents: 'none' }} /> задано вручну
            </span>
            <span>
              Цифра в клітинці — кількість візитів. Години зміни: правий клік мишею, на телефоні —
              довге натискання.
            </span>
          </div>
        </>
      )}

      {editing && (
        <ShiftModal
          cell={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            load();
          }}
        />
      )}
    </div>
  );
}

function ShiftModal({ cell, onClose, onSaved }: { cell: any; onClose: () => void; onSaved: () => void }) {
  const [working, setWorking] = useState(cell.working);
  const [start, setStart] = useState(cell.start || cell.defaults.defaultStart);
  const [end, setEnd] = useState(cell.end || cell.defaults.defaultEnd);
  const [note, setNote] = useState(cell.note || '');
  const [saving, setSaving] = useState(false);

  const save = async () => {
    setSaving(true);
    await fetch('/api/admin/schedule', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ barberId: cell.barberId, date: cell.date, working, start, end, note }),
    });
    setSaving(false);
    onSaved();
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 460 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
          <div>
            <div className="modal-title">{cell.barberName}</div>
            <div className="modal-sub">{cell.date}, {cell.weekday.toLowerCase()}</div>
          </div>
          <button className="mini-btn" onClick={onClose}><IconClose size={14} /></button>
        </div>

        <label className="option-row" style={{ marginBottom: 14 }}>
          <input type="checkbox" checked={working} onChange={(e) => setWorking(e.target.checked)} />
          <div>
            <div className="option-title">Робочий день</div>
            <div className="option-hint">Знято — слоти на сайті цього дня не пропонуються</div>
          </div>
        </label>

        {working && (
          <div className="form-row">
            <div className="form-field">
              <label>Початок зміни</label>
              <input className="field" type="time" value={start} onChange={(e) => setStart(e.target.value)} />
            </div>
            <div className="form-field">
              <label>Кінець зміни</label>
              <input className="field" type="time" value={end} onChange={(e) => setEnd(e.target.value)} />
            </div>
          </div>
        )}

        <div className="form-field" style={{ marginBottom: 18 }}>
          <label>Примітка</label>
          <input
            className="field"
            placeholder="Відпустка, навчання, підміна"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>

        {cell.visits > 0 && !working && (
          <div className="card" style={{ borderColor: 'var(--warn)', marginBottom: 16 }}>
            <div className="card-hint" style={{ display: 'flex', gap: 8 }}>
              <IconAlert size={14} />
              На цей день уже є {cell.visits} запис(ів). Вихідний не скасує їх — перенесіть або
              скасуйте записи в журналі.
            </div>
          </div>
        )}

        <button className="btn-primary" onClick={save} disabled={saving}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, justifyContent: 'center' }}>
            <IconCheck size={15} /> {saving ? 'Збереження…' : 'Зберегти зміну'}
          </span>
        </button>
      </div>
    </div>
  );
}

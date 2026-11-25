"use client";
import { useCallback, useEffect, useState } from 'react';
import {
  IconCalendar, IconWallet, IconBox, IconUsers, IconAlert,
  IconClock, IconPhone, IconPlus, IconCheck,
} from '@/components/Icons';

function money(n: number) {
  return `${Number(n || 0).toLocaleString('uk-UA', { maximumFractionDigits: 0 })} грн`;
}

const STATUS: Record<string, { text: string; cls: string }> = {
  active: { text: 'Чекаємо', cls: 'info' },
  completed: { text: 'Виконано', cls: 'ok' },
  no_show: { text: 'Не прийшов', cls: 'danger' },
  cancelled: { text: 'Скасовано', cls: 'muted' },
};

/**
 * Огляд дня. Головне питання, на яке має відповісти екран за дві секунди:
 * «що сьогодні відбувається і де від мене чекають дії».
 */
export function DashboardTab({
  onNavigate,
  branch = 'all',
}: {
  onNavigate: (tab: string) => void;
  branch?: string;
}) {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/admin/dashboard?branchId=${branch}`);
      if (res.ok) setData(await res.json());
    } finally {
      setLoading(false);
    }
  }, [branch]);

  useEffect(() => {
    load();
    const timer = setInterval(load, 60000);
    return () => clearInterval(timer);
  }, [load]);

  if (loading && !data) return <div className="empty-state">Збираємо огляд дня…</div>;

  const b = data?.bookings;
  const m = data?.money;
  const c = data?.clients;
  const schedule = data?.schedule || [];
  const now = data?.time || '';

  return (
    <div>
      <div className="stat-grid">
        {b && (
          <div className="stat">
            <div className="stat-label">Сьогодні записів</div>
            <div className="stat-value">{b.todayActive + b.todayDone}</div>
            <div className="stat-note">
              {b.todayDone} проведено · {b.todayActive} попереду
            </div>
          </div>
        )}
        {m && (
          <div className="stat">
            <div className="stat-label">Виручка за сьогодні</div>
            <div className="stat-value accent">{money(m.todayRevenue)}</div>
            <div className="stat-note">за місяць {money(m.monthRevenue)}</div>
          </div>
        )}
        {b && (
          <div className="stat">
            <div className="stat-label">Не закрито візитів</div>
            <div className={`stat-value ${b.pending ? 'danger' : 'ok'}`}>{b.pending}</div>
            <div className="stat-note">{b.pending ? 'без цього не буде зарплати' : 'усе проведено'}</div>
          </div>
        )}
        {c && (
          <div className="stat">
            <div className="stat-label">Рейтинг</div>
            <div className="stat-value accent">{c.rating || '—'}</div>
            <div className="stat-note">
              {c.reviews} відгуків · {c.total} клієнтів
            </div>
          </div>
        )}
      </div>

      {(b?.pending > 0 || data?.lowStockCount > 0) && (
        <div className="card" style={{ borderColor: 'var(--warn)', marginBottom: 18 }}>
          <div className="card-title" style={{ color: 'var(--warn)' }}>
            <IconAlert size={16} /> Потребує вашої уваги
          </div>
          <div style={{ display: 'grid', gap: 8, marginTop: 10 }}>
            {b?.pending > 0 && (
              <button className="quick-action" onClick={() => onNavigate('bookings')}>
                <span><IconCalendar size={16} /></span>
                {b.pending} минулих візит(ів) не проведено — зарплата й склад чекають
              </button>
            )}
            {data?.lowStockCount > 0 && (
              <button className="quick-action" onClick={() => onNavigate('inventory')}>
                <span><IconBox size={16} /></span>
                Закінчується: {data.lowStock.map((i: any) => i.name).join(', ')}
              </button>
            )}
          </div>
        </div>
      )}

      <div className="dash-grid">
        <div className="card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginBottom: 6 }}>
            <div className="section-title" style={{ marginBottom: 0 }}>
              <IconCalendar size={16} /> Розклад на сьогодні
            </div>
            <span className="chip">{now}</span>
          </div>
          <p className="card-hint" style={{ marginBottom: 12 }}>{data?.today}</p>

          {schedule.length === 0 ? (
            <div className="empty-state" style={{ padding: '34px 20px' }}>
              На сьогодні записів немає.
            </div>
          ) : (
            <div>
              {schedule.map((s: any) => {
                const st = STATUS[s.status] || STATUS.active;
                const past = s.timeSlot < now && s.status === 'active';
                return (
                  <div className="timeline-row" key={s.id}>
                    <div className="timeline-time">
                      {s.timeSlot}
                      <span>{s.duration} хв</span>
                    </div>
                    <div className="timeline-body">
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                        <div style={{ fontWeight: 600 }}>{s.customerName}</div>
                        <span className={`badge ${past ? 'warn' : st.cls}`}>
                          {past ? 'Час минув' : st.text}
                        </span>
                      </div>
                      <div className="cell-sub">
                        {s.serviceName}
                        {s.barberName ? ` · ${s.barberName}` : ''}
                        {s.servicePrice ? ` · ${s.servicePrice}` : ''}
                      </div>
                      {(s.tags.length > 0 || s.customerPhone) && (
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 7 }}>
                          {s.customerPhone && (
                            <a href={`tel:${s.customerPhone}`} className="chip" style={{ textDecoration: 'none' }}>
                              <IconPhone size={11} /> {s.customerPhone}
                            </a>
                          )}
                          {s.tags.slice(0, 3).map((t: string) => (
                            <span key={t} className="chip">{t}</span>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div style={{ display: 'grid', gap: 18 }}>
          <div className="card">
            <div className="section-title">Швидкі дії</div>
            <div className="quick-grid" style={{ marginTop: 12 }}>
              <button className="quick-action" onClick={() => onNavigate('calendar')}>
                <span><IconCalendar size={16} /></span> Календар / закрити час
              </button>
              <button className="quick-action" onClick={() => onNavigate('bookings')}>
                <span><IconCheck size={16} /></span> Провести візит
              </button>
              <button className="quick-action" onClick={() => onNavigate('finance')}>
                <span><IconWallet size={16} /></span> Операція по касі
              </button>
              <button className="quick-action" onClick={() => onNavigate('clients')}>
                <span><IconUsers size={16} /></span> Знайти клієнта
              </button>
            </div>
          </div>

          {data?.accounts?.length > 0 && (
            <div className="card">
              <div className="section-title">
                <IconWallet size={16} /> Каси
              </div>
              <div style={{ display: 'grid', gap: 10, marginTop: 12 }}>
                {data.accounts.map((a: any) => (
                  <div key={a.name} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                    <div>
                      <div style={{ fontWeight: 600, fontSize: 14 }}>{a.name}</div>
                      <div className="cell-sub">{a.shiftOpen ? 'зміна відкрита' : 'зміна закрита'}</div>
                    </div>
                    <div style={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{money(a.balance)}</div>
                  </div>
                ))}
              </div>
              <button className="mini-btn" style={{ marginTop: 14 }} onClick={() => onNavigate('finance')}>
                Відкрити касу
              </button>
            </div>
          )}

          {m && (
            <div className="card">
              <div className="section-title">Місяць</div>
              <div style={{ display: 'grid', gap: 9, marginTop: 12, fontSize: 14 }}>
                <Row label="Виручка" value={money(m.monthRevenue)} />
                <Row label="Нараховано майстрам" value={money(m.monthPayout)} />
                <Row label="Лишилось салону" value={money(m.monthRevenue - m.monthPayout)} accent />
                {c && <Row label="Нових клієнтів" value={String(c.newThisMonth)} />}
              </div>
            </div>
          )}

          {b && (
            <div className="card">
              <div className="section-title">
                <IconClock size={16} /> Попереду
              </div>
              <p className="card-hint" style={{ marginTop: 8 }}>
                {b.upcoming > 0
                  ? `${b.upcoming} записів на наступні дні.`
                  : 'На наступні дні записів ще немає.'}
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function Row({ label, value, accent }: { label: string; value: string; accent?: boolean }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
      <span style={{ color: 'var(--ink-soft)' }}>{label}</span>
      <span style={{ fontWeight: accent ? 700 : 500, color: accent ? 'var(--accent-strong)' : 'var(--ink)', fontVariantNumeric: 'tabular-nums' }}>
        {value}
      </span>
    </div>
  );
}

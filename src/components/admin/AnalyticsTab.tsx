"use client";
import { useCallback, useEffect, useState } from 'react';
import { IconRefresh, IconDownload } from '@/components/Icons';

function money(n: number) {
  return `${Number(n || 0).toLocaleString('uk-UA', { maximumFractionDigits: 0 })} грн`;
}

function monthRange() {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const last = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  return {
    from: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-01`,
    to: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(last)}`,
  };
}

/** Стрілка зміни до попереднього періоду тієї ж довжини. */
function Delta({ value, invert }: { value: number | null; invert?: boolean }) {
  if (value === null || value === undefined) return null;
  const good = invert ? value <= 0 : value >= 0;
  return (
    <span className={`delta ${good ? 'up' : 'down'}`}>
      {value >= 0 ? '↑' : '↓'} {Math.abs(value)}%
    </span>
  );
}

const ABC_HINT: Record<string, string> = {
  A: 'Дає 80% грошей — тримати в наявності завжди',
  B: 'Помітна, але не критична',
  C: 'Майже не приносить — можна прибрати з прайсу',
};

export function AnalyticsTab({ branch = 'all' }: { branch?: string }) {
  const range = monthRange();
  const [from, setFrom] = useState(range.from);
  const [to, setTo] = useState(range.to);
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/admin/analytics?from=${from}&to=${to}&branchId=${branch}`);
      setData(await res.json());
    } finally {
      setLoading(false);
    }
  }, [from, to, branch]);

  useEffect(() => {
    load();
  }, [load]);

  const preset = (days: number) => {
    const end = new Date();
    const start = new Date(end.getTime() - (days - 1) * 86400000);
    setFrom(start.toISOString().slice(0, 10));
    setTo(end.toISOString().slice(0, 10));
  };

  const exportCsv = () => {
    if (!data?.byDay?.length) return;
    const rows = [
      ['Дата', 'Візити', 'Виручка'],
      ...data.byDay.map((d: any) => [d.date, d.visits, d.revenue]),
    ];
    const csv = rows.map((r) => r.map((c: any) => `"${c}"`).join(';')).join('\n');
    const url = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `analytics_${from}_${to}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const kpi = data?.kpi;
  const maxDay = Math.max(1, ...(data?.byDay || []).map((d: any) => d.revenue));
  const maxHour = Math.max(1, ...(data?.byHour || []).map((h: any) => h.count));

  return (
    <div>
      <div className="toolbar">
        <div className="form-field">
          <label>Період з</label>
          <input className="field" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </div>
        <div className="form-field">
          <label>по</label>
          <input className="field" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </div>
        <button className="mini-btn" onClick={() => preset(7)} style={{ alignSelf: 'flex-end', height: 40 }}>
          Тиждень
        </button>
        <button className="mini-btn" onClick={() => preset(30)} style={{ alignSelf: 'flex-end', height: 40 }}>
          30 днів
        </button>
        <button className="mini-btn" onClick={() => preset(90)} style={{ alignSelf: 'flex-end', height: 40 }}>
          Квартал
        </button>
        <button className="mini-btn" onClick={load} style={{ alignSelf: 'flex-end', height: 40 }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <IconRefresh size={14} /> Оновити
          </span>
        </button>
        <button className="mini-btn" onClick={exportCsv} style={{ alignSelf: 'flex-end', height: 40 }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <IconDownload size={14} /> CSV
          </span>
        </button>
      </div>

      {loading && !data ? (
        <div className="empty-state">Рахуємо…</div>
      ) : !kpi ? (
        <div className="empty-state">Немає даних за цей період.</div>
      ) : (
        <>
          <p className="card-hint" style={{ marginBottom: 14 }}>
            Порівняння — з періодом {data.previous.from} … {data.previous.to} такої ж довжини.
          </p>

          <div className="stat-grid" style={{ marginBottom: 22 }}>
            <div className="stat">
              <div className="stat-label">Виручка з послуг</div>
              <div className="stat-value accent">
                {money(kpi.revenue)} <Delta value={kpi.revenueDelta} />
              </div>
              <div className="stat-note">{kpi.visits} виконаних візитів</div>
            </div>
            <div className="stat">
              <div className="stat-label">Середній чек</div>
              <div className="stat-value">
                {money(kpi.avgCheck)} <Delta value={kpi.avgCheckDelta} />
              </div>
              <div className="stat-note">
                візитів <Delta value={kpi.visitsDelta} /> до минулого періоду
              </div>
            </div>
            <div className="stat">
              <div className="stat-label">Клієнти</div>
              <div className="stat-value">{kpi.clients}</div>
              <div className="stat-note">
                {kpi.newClients} нових · {kpi.returning} постійних
              </div>
            </div>
            <div className="stat">
              <div className="stat-label">Повернення</div>
              <div className={`stat-value ${kpi.retention >= 40 ? 'ok' : kpi.retention > 0 ? '' : 'danger'}`}>
                {kpi.retention}%
              </div>
              <div className="stat-note">
                {kpi.retentionCame} з {kpi.retentionBase} прийшли знову
              </div>
            </div>
            <div className="stat">
              <div className="stat-label">Неявки</div>
              <div className={`stat-value ${kpi.noShowRate > 10 ? 'danger' : ''}`}>{kpi.noShowRate}%</div>
              <div className="stat-note">
                {kpi.noShows} не прийшли · {kpi.cancelled} скасували
              </div>
            </div>
            <div className="stat">
              <div className="stat-label">Продаж товару</div>
              <div className="stat-value">{money(kpi.goodsRevenue)}</div>
              <div className="stat-note">
                {kpi.goodsSales} продажів · заробіток {money(kpi.goodsProfit)}
              </div>
            </div>
          </div>

          <div className="card" style={{ marginBottom: 20 }}>
            <div className="card-title">Виручка по днях</div>
            {!data.byDay.length ? (
              <p className="card-hint">За період немає жодного проведеного візиту.</p>
            ) : (
              <div className="bar-chart">
                {data.byDay.map((d: any) => (
                  <div key={d.date} className="bar-col" title={`${d.date}: ${money(d.revenue)} · ${d.visits} візитів`}>
                    <div className="bar" style={{ height: `${Math.max(2, (d.revenue / maxDay) * 100)}%` }} />
                    <div className="bar-label">{d.date.slice(8)}</div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="analytics-grid">
            <div className="card">
              <div className="card-title">Завантаження по годинах</div>
              <p className="card-hint" style={{ marginBottom: 14 }}>
                Видно, коли справді черга, а коли крісло стоїть порожнє.
              </p>
              {!data.byHour.length ? (
                <div className="empty-state" style={{ margin: 0 }}>Немає даних</div>
              ) : (
                data.byHour.map((h: any) => (
                  <div key={h.hour} className="meter-row">
                    <span className="meter-label">{h.hour}</span>
                    <div className="meter">
                      <span style={{ width: `${(h.count / maxHour) * 100}%` }} />
                    </div>
                    <span className="meter-value">{h.count}</span>
                  </div>
                ))
              )}
            </div>

            <div className="card">
              <div className="card-title">Дні тижня</div>
              <p className="card-hint" style={{ marginBottom: 14 }}>
                Найслабший день — кандидат на акцію або скорочену зміну.
              </p>
              {!data.byWeekday.length ? (
                <div className="empty-state" style={{ margin: 0 }}>Немає даних</div>
              ) : (
                data.byWeekday.map((d: any) => {
                  const max = Math.max(1, ...data.byWeekday.map((x: any) => x.revenue));
                  return (
                    <div key={d.name} className="meter-row">
                      <span className="meter-label wide">{d.name}</span>
                      <div className="meter">
                        <span style={{ width: `${(d.revenue / max) * 100}%` }} />
                      </div>
                      <span className="meter-value">{money(d.revenue)}</span>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {data.sources?.length > 1 && (
            <div className="card" style={{ marginBottom: 20 }}>
              <div className="card-title">Звідки приходять записи</div>
              {data.sources.map((s: any) => {
                const max = Math.max(1, ...data.sources.map((x: any) => x.count));
                return (
                  <div key={s.name} className="meter-row">
                    <span className="meter-label wide">{s.name}</span>
                    <div className="meter">
                      <span style={{ width: `${(s.count / max) * 100}%` }} />
                    </div>
                    <span className="meter-value">
                      {s.count} · {money(s.revenue)}
                    </span>
                  </div>
                );
              })}
            </div>
          )}

          <div className="card" style={{ marginBottom: 20 }}>
            <div className="card-title">Послуги: ABC-аналіз</div>
            <p className="card-hint" style={{ marginBottom: 14 }}>
              A — послуги, що дають перші 80% виручки. C — те, що майже нічого не приносить: або
              піднімати ціну, або прибирати з прайсу, щоб не плутати клієнта.
            </p>
            {!data.services.length ? (
              <div className="empty-state" style={{ margin: 0 }}>Немає виконаних візитів</div>
            ) : (
              <div className="table-wrap">
                <table className="data">
                  <thead>
                    <tr>
                      <th>Послуга</th>
                      <th className="num">Разів</th>
                      <th className="num">Виручка</th>
                      <th className="num">Частка</th>
                      <th className="num">Середній чек</th>
                      <th>Група</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.services.map((s: any) => (
                      <tr key={s.name}>
                        <td style={{ fontWeight: 600 }}>{s.name}</td>
                        <td className="num">{s.count}</td>
                        <td className="num" style={{ fontWeight: 700 }}>{money(s.revenue)}</td>
                        <td className="num">{s.share}%</td>
                        <td className="num">{money(s.avg)}</td>
                        <td>
                          <span
                            className={`badge ${s.abc === 'A' ? 'ok' : s.abc === 'B' ? 'info' : 'muted'}`}
                            title={ABC_HINT[s.abc]}
                          >
                            {s.abc}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="card" style={{ marginBottom: 20 }}>
            <div className="card-title">Майстри</div>
            {!data.barbers.length ? (
              <div className="empty-state" style={{ margin: 0 }}>Немає даних</div>
            ) : (
              <div className="table-wrap">
                <table className="data">
                  <thead>
                    <tr>
                      <th>Майстер</th>
                      <th className="num">Візити</th>
                      <th className="num">Годин у кріслі</th>
                      <th className="num">Виручка</th>
                      <th className="num">Частка</th>
                      <th className="num">Середній чек</th>
                      <th className="num">Неявки</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.barbers.map((b: any) => (
                      <tr key={b.id || b.name}>
                        <td style={{ fontWeight: 600 }}>{b.name}</td>
                        <td className="num">{b.visits}</td>
                        <td className="num">{b.hours} год</td>
                        <td className="num" style={{ fontWeight: 700 }}>{money(b.revenue)}</td>
                        <td className="num">{b.share}%</td>
                        <td className="num">{money(b.avgCheck)}</td>
                        <td className="num" style={{ color: b.noShowRate > 10 ? 'var(--danger)' : undefined }}>
                          {b.noShowRate}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="card">
            <div className="card-title">Давно не приходили</div>
            <p className="card-hint" style={{ marginBottom: 14 }}>
              Постійні клієнти, яких не було понад 45 днів. Найдешевший спосіб підняти виручку —
              зателефонувати саме їм, а не шукати нових.
            </p>
            {!data.sleeping.length ? (
              <div className="empty-state" style={{ margin: 0 }}>
                Усі постійні клієнти були нещодавно.
              </div>
            ) : (
              <div className="table-wrap">
                <table className="data">
                  <thead>
                    <tr>
                      <th>Клієнт</th>
                      <th>Останній візит</th>
                      <th className="num">Візитів</th>
                      <th className="num">Приніс усього</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.sleeping.map((s: any) => (
                      <tr key={s.email}>
                        <td>
                          <div style={{ fontWeight: 600 }}>{s.name || '—'}</div>
                          <div className="cell-sub">{s.email}</div>
                        </td>
                        <td>{s.lastVisit}</td>
                        <td className="num">{s.visits}</td>
                        <td className="num" style={{ fontWeight: 700 }}>{money(s.ltv)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

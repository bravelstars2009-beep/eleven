"use client";
import { useCallback, useEffect, useState } from 'react';
import { IconRefresh, IconAlert, IconDownload } from '@/components/Icons';

function money(n: number) {
  return `${Number(n || 0).toLocaleString('uk-UA', { maximumFractionDigits: 2 })} грн`;
}

function monthRange() {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const first = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-01`;
  const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  return { from: first, to: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(lastDay)}` };
}

export function PayrollTab({ barbers }: { barbers: any[] }) {
  const range = monthRange();
  const [from, setFrom] = useState(range.from);
  const [to, setTo] = useState(range.to);
  const [barberId, setBarberId] = useState('all');
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [showDetails, setShowDetails] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/admin/payroll?from=${from}&to=${to}&barberId=${barberId}`);
      setData(await res.json());
    } finally {
      setLoading(false);
    }
  }, [from, to, barberId]);

  useEffect(() => {
    load();
  }, [load]);

  const exportCsv = () => {
    if (!data?.entries?.length) return;
    const header = ['Дата', 'Час', 'Клієнт', 'Послуга', 'Майстер', 'Чек', 'Матеріали', 'База', 'Ставка %', 'До виплати'];
    const rows = data.entries.map((e: any) => [
      e.date,
      e.timeSlot,
      e.customerName,
      e.serviceName,
      e.barberName,
      e.revenue,
      e.materialCost,
      e.base,
      e.rate,
      e.payout,
    ]);
    const csv = [header, ...rows].map((r) => r.map((c: any) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(';')).join('\n');
    const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `payroll_${from}_${to}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const totals = data?.totals || { visits: 0, revenue: 0, materialCost: 0, payout: 0, salon: 0 };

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
        <div className="form-field" style={{ flex: '1 1 200px' }}>
          <label>Майстер</label>
          <select className="field" value={barberId} onChange={(e) => setBarberId(e.target.value)}>
            <option value="all">Усі майстри</option>
            {barbers.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </div>
        <button className="mini-btn" onClick={load} style={{ alignSelf: 'flex-end', height: 40 }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <IconRefresh size={14} /> Перерахувати
          </span>
        </button>
        <button className="mini-btn" onClick={exportCsv} style={{ alignSelf: 'flex-end', height: 40 }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <IconDownload size={14} /> CSV
          </span>
        </button>
      </div>

      {data?.pendingClosure > 0 && (
        <div className="card" style={{ borderColor: 'var(--warn)', marginBottom: 20 }}>
          <div className="card-title" style={{ color: 'var(--warn)' }}>
            <IconAlert size={16} /> {data.pendingClosure} візит(ів) не закрито
          </div>
          <p className="card-hint">
            Зарплата рахується лише за візитами зі статусом «Виконано». Проведіть минулі записи в журналі — і сума
            оновиться автоматично.
          </p>
        </div>
      )}

      <div className="stat-grid">
        <div className="stat">
          <div className="stat-label">Виручка</div>
          <div className="stat-value">{money(totals.revenue)}</div>
          <div className="stat-note">{totals.visits} виконаних візитів</div>
        </div>
        <div className="stat">
          <div className="stat-label">Витратні матеріали</div>
          <div className="stat-value">{money(totals.materialCost)}</div>
          <div className="stat-note">списано за техкартами</div>
        </div>
        <div className="stat">
          <div className="stat-label">До виплати майстрам</div>
          <div className="stat-value accent">{money(totals.payout)}</div>
        </div>
        <div className="stat">
          <div className="stat-label">Лишається салону</div>
          <div className="stat-value ok">{money(totals.salon)}</div>
          <div className="stat-note">виручка − матеріали − виплати</div>
        </div>
      </div>

      {loading && !data ? (
        <div className="empty-state">Рахуємо…</div>
      ) : !data?.barbers?.length ? (
        <div className="empty-state">За обраний період немає жодного виконаного візиту.</div>
      ) : (
        <>
          <div className="table-wrap" style={{ marginBottom: 20 }}>
            <table className="data">
              <thead>
                <tr>
                  <th>Майстер</th>
                  <th>Грейд</th>
                  <th>Ставка</th>
                  <th>Візити</th>
                  <th>Виручка</th>
                  <th>Матеріали</th>
                  <th>До виплати</th>
                  <th>Салону</th>
                </tr>
              </thead>
              <tbody>
                {data.barbers.map((b: any) => (
                  <tr key={b.barberId}>
                    <td style={{ fontWeight: 600 }}>{b.barberName}</td>
                    <td>
                      <span className="badge accent">{b.gradeLabel}</span>
                    </td>
                    <td className="num">
                      {b.rate}%
                      <div className="cell-sub">
                        {b.deductMaterials ? 'після вирахування матеріалів' : 'від повного чека'}
                      </div>
                    </td>
                    <td className="num">{b.visits}</td>
                    <td className="num">{money(b.revenue)}</td>
                    <td className="num">{money(b.materialCost)}</td>
                    <td className="num" style={{ fontWeight: 700, color: 'var(--accent-strong)' }}>
                      {money(b.payout)}
                    </td>
                    <td className="num">{money(b.salon)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <button className="mini-btn" onClick={() => setShowDetails((v) => !v)}>
            {showDetails ? 'Сховати розшифровку' : `Показати розшифровку по візитах (${data.entries.length})`}
          </button>

          {showDetails && (
            <div className="table-wrap" style={{ marginTop: 16 }}>
              <table className="data">
                <thead>
                  <tr>
                    <th>Дата</th>
                    <th>Клієнт</th>
                    <th>Послуга</th>
                    <th>Майстер</th>
                    <th>Чек</th>
                    <th>Матеріали</th>
                    <th>База</th>
                    <th>Ставка</th>
                    <th>Виплата</th>
                  </tr>
                </thead>
                <tbody>
                  {data.entries.map((e: any) => (
                    <tr key={e.id}>
                      <td className="num">
                        {e.date}
                        <div className="cell-sub">о {e.timeSlot}</div>
                      </td>
                      <td>{e.customerName}</td>
                      <td>{e.serviceName || '—'}</td>
                      <td>{e.barberName}</td>
                      <td className="num">{money(e.revenue)}</td>
                      <td className="num">{e.materialCost ? `− ${money(e.materialCost)}` : '—'}</td>
                      <td className="num">{money(e.base)}</td>
                      <td className="num">{e.rate}%</td>
                      <td className="num" style={{ fontWeight: 700, color: 'var(--accent-strong)' }}>
                        {money(e.payout)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}

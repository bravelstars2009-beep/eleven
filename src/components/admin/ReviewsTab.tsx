"use client";
import { useEffect, useState } from 'react';
import { IconStar, IconStarFilled, IconRefresh } from '@/components/Icons';

function Stars({ value }: { value: number }) {
  return (
    <span style={{ display: 'inline-flex', gap: 2, color: 'var(--accent-strong)' }}>
      {[1, 2, 3, 4, 5].map((n) =>
        n <= value ? <IconStarFilled key={n} size={13} /> : <IconStar key={n} size={13} style={{ opacity: 0.35 }} />
      )}
    </span>
  );
}

export function ReviewsTab() {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/admin/reviews');
      setData(await res.json());
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const summary = data?.summary || { average: 0, total: 0, low: 0 };

  return (
    <div>
      <div className="stat-grid">
        <div className="stat">
          <div className="stat-label">Середня оцінка</div>
          <div className="stat-value accent">{summary.average || '—'}</div>
          <div className="stat-note">за {summary.total} оцінками</div>
        </div>
        <div className="stat">
          <div className="stat-label">Зібрано відгуків</div>
          <div className="stat-value">{summary.total}</div>
          <div className="stat-note">автоматично через Telegram</div>
        </div>
        <div className="stat">
          <div className="stat-label">Низькі оцінки</div>
          <div className={`stat-value ${summary.low ? 'danger' : 'ok'}`}>{summary.low}</div>
          <div className="stat-note">3 і нижче — приходить сигнал у Telegram</div>
        </div>
      </div>

      {data?.byBarber?.length > 0 && (
        <div className="card" style={{ marginBottom: 20 }}>
          <div className="card-title">Рейтинг майстрів</div>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 12 }}>
            {data.byBarber.map((b: any) => (
              <span key={b.barberName} className="chip accent">
                {b.barberName}: {b.average} ({b.total})
              </span>
            ))}
          </div>
        </div>
      )}

      <div className="toolbar">
        <button className="mini-btn" onClick={load}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <IconRefresh size={14} /> Оновити
          </span>
        </button>
      </div>

      {loading && !data ? (
        <div className="empty-state">Завантаження…</div>
      ) : !data?.reviews?.length ? (
        <div className="empty-state">
          Відгуків ще немає. Запит на оцінку надсилається клієнту автоматично через годину після того, як візит
          отримає статус «Виконано».
        </div>
      ) : (
        <div className="table-wrap">
          <table className="data" style={{ minWidth: 720 }}>
            <thead>
              <tr>
                <th>Оцінка</th>
                <th>Клієнт</th>
                <th>Візит</th>
                <th>Майстер</th>
                <th>Коментар</th>
              </tr>
            </thead>
            <tbody>
              {data.reviews.map((r: any) => (
                <tr key={r.id}>
                  <td>
                    <Stars value={r.rating || 0} />
                    <div className="cell-sub">{String(r.createdAt || '').slice(0, 10)}</div>
                  </td>
                  <td>{r.customerName || '—'}</td>
                  <td>
                    {r.serviceName || '—'}
                    <div className="cell-sub">
                      {r.date} · талон #{r.bookingId}
                    </div>
                  </td>
                  <td>{r.barberName || '—'}</td>
                  <td style={{ maxWidth: 320, whiteSpace: 'normal' }}>
                    {r.comment || <span style={{ color: 'var(--ink-faint)' }}>без коментаря</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

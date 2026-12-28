"use client";
import { useCallback, useEffect, useState } from 'react';
import { useSession, signIn } from 'next-auth/react';
import Link from 'next/link';
import {
  IconCalendar,
  IconWallet,
  IconStar,
  IconStarFilled,
  IconRefresh,
  IconClock,
  IconPhone,
  IconAlert,
  IconNote,
  IconLock,
  IconSparkles,
} from '@/components/Icons';
import { CalendarTab } from '@/components/admin/CalendarTab';
import { AiChatTab } from '@/components/admin/AiChatTab';

function money(n: number) {
  return `${Number(n || 0).toLocaleString('uk-UA', { maximumFractionDigits: 2 })} грн`;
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

const KIND_LABEL: Record<string, { text: string; cls: string }> = {
  bonus: { text: 'Премія', cls: 'ok' },
  fine: { text: 'Штраф', cls: 'danger' },
  advance: { text: 'Аванс', cls: 'warn' },
  payout: { text: 'Виплата', cls: 'info' },
};

export default function StaffPage() {
  const { data: session, status } = useSession();
  const range = monthRange();
  const [from, setFrom] = useState(range.from);
  const [to, setTo] = useState(range.to);
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<'calendar' | 'ai' | 'schedule' | 'money' | 'reviews'>('calendar');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch(`/api/staff/me?from=${from}&to=${to}`);
      if (res.status === 401) {
        setError('unauthorized');
        setData(null);
        return;
      }
      setData(await res.json());
    } catch {
      setError('network');
    } finally {
      setLoading(false);
    }
  }, [from, to]);

  useEffect(() => {
    if (status !== 'loading') load();
  }, [status, load]);

  if (status === 'loading' || (loading && !data && !error)) {
    return (
      <main>
        <div className="container admin-shell" style={{ textAlign: 'center', color: 'var(--ink-soft)' }}>
          Завантаження кабінету…
        </div>
      </main>
    );
  }

  if (error === 'unauthorized' && status === 'unauthenticated') {
    return (
      <main>
        <div className="container admin-shell" style={{ maxWidth: 520 }}>
          <h1 className="admin-title">Кабінет співробітника</h1>
          <p className="card-hint" style={{ margin: '16px 0 24px' }}>
            Увійдіть через <strong>Telegram</strong> (кнопка «Увійти» у шапці сайту, якщо ваш номер вказано в картці майстра) або через Google-акаунт, який власник додав у розділі «Доступи».
          </p>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button className="btn-google" onClick={() => signIn('google')}>
              Увійти через Google
            </button>
            <Link href="/">
              <button className="header-btn">На головну</button>
            </Link>
          </div>
        </div>
      </main>
    );
  }

  if (error === 'unauthorized') {
    return (
      <main>
        <div className="container admin-shell" style={{ maxWidth: 560 }}>
          <h1 className="admin-title">Доступ не налаштовано</h1>
          <div className="card" style={{ marginTop: 20 }}>
            <div className="card-title">
              <IconAlert size={16} /> Акаунт {session?.user?.email || 'поточної сесії'} не в команді
            </div>
            <p className="card-hint">
              Попросіть власника додати ваш номер телефону в картку майстра («Майстри») або пошту в розділі «Доступи».
            </p>
          </div>
          <Link href="/" className="nav-link" style={{ display: 'inline-block', marginTop: 20 }}>
            На головну
          </Link>
        </div>
      </main>
    );
  }

  if (data && !data.linked) {
    return (
      <main>
        <div className="container admin-shell" style={{ maxWidth: 560 }}>
          <h1 className="admin-title">Кабінет співробітника</h1>
          <div className="card" style={{ marginTop: 20 }}>
            <div className="card-title">Ваша роль: {data.profile.roleLabel}</div>
            <p className="card-hint">
              Цей кабінет показує особисті дані майстра. Ваша роль працює з повною панеллю керування.
            </p>
            <Link href="/admin">
              <button className="btn-primary" style={{ marginTop: 16 }}>Перейти в панель керування</button>
            </Link>
          </div>
        </div>
      </main>
    );
  }

  const pay = data?.payroll;
  const barber = data?.barber;

  return (
    <main>
      <div className="container admin-shell">
        <div className="admin-topbar">
          <div style={{ display: 'flex', gap: 16, alignItems: 'center' }}>
            {barber?.image && (
              <img
                src={barber.image}
                alt=""
                style={{ width: 60, height: 60, borderRadius: '50%', objectFit: 'cover', border: '1px solid var(--line)' }}
              />
            )}
            <div>
              <h1 className="admin-title" style={{ fontSize: 34 }}>{barber?.name || 'Мій кабінет'}</h1>
              <div className="admin-subtitle">
                {barber?.title ? `${barber.title} · ` : ''}
                {data.profile.roleLabel} · ставка {barber?.rate}%
              </div>
            </div>
          </div>
          <div style={{ display: 'flex', gap: 10, alignItems: 'flex-end', flexWrap: 'wrap' }}>
            <div className="form-field">
              <label>Період з</label>
              <input className="field" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
            </div>
            <div className="form-field">
              <label>по</label>
              <input className="field" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
            </div>
            <button className="mini-btn" onClick={load} style={{ height: 40 }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <IconRefresh size={14} /> Оновити
              </span>
            </button>
          </div>
        </div>

        <div className="stat-grid">
          <div className="stat">
            <div className="stat-label">До видачі</div>
            <div className="stat-value accent">{money(pay?.toPay ?? 0)}</div>
            <div className="stat-note">вже отримано {money(pay?.paidOut ?? 0)}</div>
          </div>
          <div className="stat">
            <div className="stat-label">Нараховано за період</div>
            <div className="stat-value">{money(pay?.accrued ?? 0)}</div>
            <div className="stat-note">
              оклад {money(pay?.fixedSalary ?? 0)} + відсоток {money(pay?.commission ?? 0)}
            </div>
          </div>
          <div className="stat">
            <div className="stat-label">Візитів проведено</div>
            <div className="stat-value">{pay?.visits ?? 0}</div>
            <div className="stat-note">попереду записів: {data?.upcoming?.length ?? 0}</div>
          </div>
          <div className="stat">
            <div className="stat-label">Ваш рейтинг</div>
            <div className="stat-value accent">{data?.rating?.average || '—'}</div>
            <div className="stat-note">за {data?.rating?.total ?? 0} оцінками</div>
          </div>
        </div>

        {data?.pendingClosure > 0 && (
          <div className="card" style={{ borderColor: 'var(--warn)', marginBottom: 20 }}>
            <div className="card-title" style={{ color: 'var(--warn)' }}>
              <IconAlert size={16} /> {data.pendingClosure} ваших візит(ів) ще не проведено
            </div>
            <p className="card-hint">
              Поки адміністратор не закриє візит, відсоток по ньому не нарахований. Якщо візит
              відбувся — нагадайте про нього.
            </p>
          </div>
        )}

        <div className="admin-tabs">
          <button className={`admin-tab ${tab === 'calendar' ? 'active' : ''}`} onClick={() => setTab('calendar')}>
            <IconLock size={15} /> Календар і години
          </button>
          <button className={`admin-tab ${tab === 'ai' ? 'active' : ''}`} onClick={() => setTab('ai')}>
            <IconSparkles size={15} /> ШІ-Асистент
          </button>
          <button className={`admin-tab ${tab === 'schedule' ? 'active' : ''}`} onClick={() => setTab('schedule')}>
            <IconCalendar size={15} /> Найближчі візити
            <span className="admin-tab-count">{data?.upcoming?.length ?? 0}</span>
          </button>
          <button className={`admin-tab ${tab === 'money' ? 'active' : ''}`} onClick={() => setTab('money')}>
            <IconWallet size={15} /> Мої гроші
          </button>
          <button className={`admin-tab ${tab === 'reviews' ? 'active' : ''}`} onClick={() => setTab('reviews')}>
            <IconStar size={15} /> Відгуки
            <span className="admin-tab-count">{data?.reviews?.length ?? 0}</span>
          </button>
        </div>

        {tab === 'calendar' && (
          <CalendarTab lockedBarberId={data?.profile?.barberId} onBookingChanged={load} />
        )}

        {tab === 'ai' && (
          <AiChatTab compact onMutated={load} />
        )}

        {tab === 'schedule' && (
          data?.upcoming?.length === 0 ? (
            <div className="empty-state">Запланованих візитів поки немає.</div>
          ) : (
            <div style={{ display: 'grid', gap: 12 }}>
              {data.upcoming.map((u: any) => (
                <div className="card" key={u.id}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap' }}>
                    <div style={{ minWidth: 200 }}>
                      <div style={{ fontFamily: 'var(--font-serif)', fontSize: 22 }}>
                        {u.date} о {u.timeSlot}
                      </div>
                      <div className="cell-sub" style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 4 }}>
                        <IconClock size={12} /> {u.duration} хв
                        {u.endTime ? ` · до ${u.endTime}` : ''}
                      </div>
                    </div>
                    <div style={{ flex: '1 1 240px' }}>
                      <div style={{ fontWeight: 600 }}>{u.customerName}</div>
                      <div className="cell-sub">{u.serviceName} · {u.servicePrice || '—'}</div>
                      {u.tags.length > 0 && (
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
                          {u.tags.map((t: string) => (
                            <span key={t} className="tag">{t}</span>
                          ))}
                        </div>
                      )}
                      {u.notes && (
                        <div className="card-hint" style={{ marginTop: 8, display: 'flex', gap: 6 }}>
                          <IconNote size={13} /> {u.notes}
                        </div>
                      )}
                    </div>
                    {u.customerPhone && (
                      <a href={`tel:${u.customerPhone}`} className="mini-btn" style={{ alignSelf: 'flex-start', textDecoration: 'none' }}>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                          <IconPhone size={13} /> {u.customerPhone}
                        </span>
                      </a>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )
        )}

        {tab === 'money' && (
          <div>
            <div className="card" style={{ marginBottom: 18 }}>
              <div className="card-title">Як склалась сума</div>
              <div style={{ display: 'grid', gap: 8, fontSize: 14, marginTop: 12 }}>
                <Row label="Оклад за період" value={money(pay?.fixedSalary ?? 0)} />
                <Row label={`Відсоток з ${pay?.visits ?? 0} візитів`} value={money(pay?.commission ?? 0)} />
                {pay?.bonuses ? <Row label="Премії" value={`+ ${money(pay.bonuses)}`} /> : null}
                {pay?.fines ? <Row label="Штрафи" value={`− ${money(pay.fines)}`} /> : null}
                <Row label="Нараховано" value={money(pay?.accrued ?? 0)} strong />
                <Row label="Вже отримано" value={`− ${money(pay?.paidOut ?? 0)}`} />
                <Row label="До видачі" value={money(pay?.toPay ?? 0)} accent />
              </div>
            </div>

            {data?.manualEntries?.length > 0 && (
              <div className="card" style={{ marginBottom: 18 }}>
                <div className="card-title">Премії, штрафи та виплати</div>
                <div className="table-wrap" style={{ marginTop: 12 }}>
                  <table className="data" style={{ minWidth: 520 }}>
                    <thead>
                      <tr><th>Дата</th><th>Тип</th><th>Сума</th><th>Коментар</th></tr>
                    </thead>
                    <tbody>
                      {data.manualEntries.map((e: any) => {
                        const kind = KIND_LABEL[e.kind] || KIND_LABEL.bonus;
                        return (
                          <tr key={e.id}>
                            <td className="num">{e.date}</td>
                            <td><span className={`badge ${kind.cls}`}>{kind.text}</span></td>
                            <td className="num">{money(e.amount)}</td>
                            <td style={{ whiteSpace: 'normal' }}>{e.note || '—'}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            <div className="card">
              <div className="card-title">Проведені візити за період</div>
              {data?.visits?.length === 0 ? (
                <p className="card-hint" style={{ marginTop: 10 }}>За цей період проведених візитів немає.</p>
              ) : (
                <div className="table-wrap" style={{ marginTop: 12 }}>
                  <table className="data" style={{ minWidth: 680 }}>
                    <thead>
                      <tr>
                        <th>Дата</th><th>Клієнт</th><th>Послуга</th>
                        <th>Чек</th><th>Матеріали</th><th>Ваш відсоток</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.visits.map((v: any) => (
                        <tr key={v.id}>
                          <td className="num">{v.date}<div className="cell-sub">о {v.timeSlot}</div></td>
                          <td>{v.customerName}</td>
                          <td>{v.serviceName || '—'}</td>
                          <td className="num">{money(v.revenue)}</td>
                          <td className="num">{v.materialCost ? `− ${money(v.materialCost)}` : '—'}</td>
                          <td className="num" style={{ fontWeight: 700, color: 'var(--accent-strong)' }}>
                            {money(v.payout)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        {tab === 'reviews' && (
          data?.reviews?.length === 0 ? (
            <div className="empty-state">Відгуків поки немає.</div>
          ) : (
            <div style={{ display: 'grid', gap: 12 }}>
              {data.reviews.map((r: any, i: number) => (
                <div className="card" key={i}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                    <div style={{ display: 'inline-flex', gap: 3, color: 'var(--accent-strong)' }}>
                      {[1, 2, 3, 4, 5].map((n) =>
                        n <= r.rating ? <IconStarFilled key={n} size={15} /> : <IconStar key={n} size={15} style={{ opacity: 0.3 }} />
                      )}
                    </div>
                    <div className="cell-sub">
                      {r.serviceName || 'Візит'} · {r.date || String(r.createdAt || '').slice(0, 10)}
                    </div>
                  </div>
                  {r.comment && <p style={{ marginTop: 10, color: 'var(--ink)' }}>{r.comment}</p>}
                </div>
              ))}
            </div>
          )
        )}
      </div>
    </main>
  );
}

function Row({ label, value, strong, accent }: { label: string; value: string; strong?: boolean; accent?: boolean }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
      <span style={{ color: 'var(--ink-soft)' }}>{label}</span>
      <span
        style={{
          fontWeight: strong || accent ? 700 : 500,
          color: accent ? 'var(--accent-strong)' : 'var(--ink)',
          fontVariantNumeric: 'tabular-nums',
        }}
      >
        {value}
      </span>
    </div>
  );
}

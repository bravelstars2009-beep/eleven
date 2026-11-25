"use client";
import { useEffect, useState } from 'react';
import { IconSearch, IconRefresh, IconTrash, IconClose, IconAlert, IconCheck, IconStarFilled } from '@/components/Icons';

const STATUS: Record<string, { text: string; cls: string }> = {
  active: { text: 'Заплановано', cls: 'info' },
  completed: { text: 'Виконано', cls: 'ok' },
  no_show: { text: 'Не прийшов', cls: 'danger' },
  cancelled: { text: 'Скасовано', cls: 'muted' },
};

function money(n: number) {
  return `${Number(n || 0).toLocaleString('uk-UA', { maximumFractionDigits: 2 })} грн`;
}

export function BookingsTab({
  bookings,
  barbers,
  pendingClosure,
  onRefresh,
}: {
  bookings: any[];
  barbers: any[];
  pendingClosure: number;
  onRefresh: () => void;
}) {
  const [search, setSearch] = useState('');
  const [barberFilter, setBarberFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [closing, setClosing] = useState<any | null>(null);
  const [clearingCancelled, setClearingCancelled] = useState(false);

  const barberName = (id: any) => {
    const b = barbers.find((x) => String(x.id) === String(id));
    return b ? `${b.name}` : `ID ${id}`;
  };

  const filtered = bookings.filter((b) => {
    const bId = String(b.barberid ?? b.barberId ?? '');
    if (barberFilter !== 'all' && bId !== barberFilter) return false;
    if (statusFilter !== 'all' && b.status !== statusFilter) return false;

    const q = search.toLowerCase().trim();
    if (!q) return true;
    return (
      String(b.id).includes(q) ||
      String(b.customername || '').toLowerCase().includes(q) ||
      String(b.customerphone || '').toLowerCase().includes(q) ||
      String(b.customeremail || '').toLowerCase().includes(q)
    );
  });

  const setStatus = async (id: number, status: string) => {
    await fetch('/api/admin/bookings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, status }),
    });
    onRefresh();
  };

  const remove = async (id: number) => {
    if (!confirm('Видалити запис назавжди? Він зникне з історії клієнта та зі статистики.')) return;
    await fetch(`/api/admin/bookings?id=${id}`, { method: 'DELETE' });
    onRefresh();
  };

  const cancelledCount = bookings.filter((b) => {
    if (b.status !== 'cancelled') return false;
    const bId = String(b.barberid ?? b.barberId ?? '');
    if (barberFilter !== 'all' && bId !== barberFilter) return false;
    return true;
  }).length;

  const clearCancelled = async () => {
    if (!cancelledCount) return;
    const scope = barberFilter !== 'all' ? ` для майстра ${barberName(barberFilter)}` : '';
    if (!confirm(`Видалити всі скасовані записи${scope} (${cancelledCount} шт.) назавжди? Активні та виконані записи не зміняться.`)) {
      return;
    }
    setClearingCancelled(true);
    try {
      const qs = new URLSearchParams({ mode: 'cancelled' });
      if (barberFilter !== 'all') qs.set('barberId', barberFilter);
      await fetch(`/api/admin/bookings?${qs.toString()}`, { method: 'DELETE' });
      onRefresh();
    } finally {
      setClearingCancelled(false);
    }
  };

  return (
    <div>
      {pendingClosure > 0 && (
        <div className="card" style={{ borderColor: 'var(--warn)', marginBottom: 20 }}>
          <div className="card-title" style={{ color: 'var(--warn)' }}>
            <IconAlert size={16} /> {pendingClosure} минулих візит(ів) не закрито
          </div>
          <p className="card-hint">
            Поки візит не отримає статус «Виконано» або «Не прийшов», зарплата не нараховується, матеріали не
            списуються, а клієнт не отримує запит на оцінку.
          </p>
        </div>
      )}

      <div className="toolbar">
        <div style={{ position: 'relative', flex: '1 1 220px' }}>
          <span style={{ position: 'absolute', left: 12, top: 11, color: 'var(--ink-faint)' }}>
            <IconSearch size={15} />
          </span>
          <input
            className="field"
            style={{ paddingLeft: 34 }}
            placeholder="Талон, ім'я, телефон або пошта"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <select className="field" style={{ maxWidth: 220 }} value={barberFilter} onChange={(e) => setBarberFilter(e.target.value)}>
          <option value="all">Усі майстри</option>
          {barbers.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name} ({b.title})
            </option>
          ))}
        </select>
        <select className="field" style={{ maxWidth: 190 }} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
          <option value="all">Будь-який статус</option>
          <option value="active">Заплановані</option>
          <option value="completed">Виконані</option>
          <option value="no_show">Неявки</option>
          <option value="cancelled">Скасовані</option>
        </select>
        <button className="mini-btn" onClick={onRefresh}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <IconRefresh size={14} /> Оновити
          </span>
        </button>
        {cancelledCount > 0 && (
          <button
            className="mini-btn danger"
            onClick={clearCancelled}
            disabled={clearingCancelled}
            title="Видалити всі скасовані записи одним кліком"
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <IconTrash size={13} />
              {clearingCancelled ? 'Очищення…' : `Очистити скасовані (${cancelledCount})`}
            </span>
          </button>
        )}
      </div>

      {filtered.length === 0 ? (
        <div className="empty-state">Записів за цими умовами немає.</div>
      ) : (
        <div className="table-wrap">
          <table className="data" style={{ minWidth: 1020 }}>
            <thead>
              <tr>
                <th>Талон</th>
                <th>Клієнт</th>
                <th>Майстер</th>
                <th>Послуга</th>
                <th>Дата / час</th>
                <th>Фінанси</th>
                <th>Статус</th>
                <th>Дії</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((b) => {
                const s = STATUS[b.status] || STATUS.active;
                return (
                  <tr key={b.id}>
                    <td className="num">#{b.id}</td>
                    <td>
                      <div style={{ fontWeight: 600 }}>
                        {b.customername}
                        {b.source === 'widget' && (
                          <span className="badge info" style={{ marginLeft: 6, fontSize: 10 }} title="Записався через віджет на сторонньому сайті">
                            віджет
                          </span>
                        )}
                        {b.source === 'phone' && (
                          <span className="badge accent" style={{ marginLeft: 6, fontSize: 10 }} title="Додано вручну по телефону">
                            по телефону
                          </span>
                        )}
                      </div>
                      <div className="cell-sub">
                        {b.customerphone || (String(b.customeremail).endsWith('@phone.local') ? '' : b.customeremail)}
                      </div>
                      {b.clientTags?.length > 0 && (
                        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginTop: 6 }}>
                          {b.clientTags.slice(0, 2).map((t: string) => (
                            <span key={t} className="tag" style={{ fontSize: 11 }}>
                              {t}
                            </span>
                          ))}
                        </div>
                      )}
                      {b.blacklisted && <span className="badge danger">Стоп-лист</span>}
                    </td>
                    <td>{barberName(b.barberid ?? b.barberId)}</td>
                    <td>
                      {b.servicename || 'Стрижка'}
                      <div className="cell-sub">
                        {b.serviceprice || '—'} · {b.duration || 60} хв
                      </div>
                    </td>
                    <td className="num">
                      <div style={{ fontWeight: 600 }}>{b.date}</div>
                      <div className="cell-sub">
                        {b.timeslot}
                        {b.endtime ? ` – ${b.endtime}` : ''}
                      </div>
                    </td>
                    <td className="num">
                      {b.status === 'completed' ? (
                        <>
                          <div style={{ fontWeight: 700 }}>{money(b.revenue)}</div>
                          <div className="cell-sub">
                            матеріали {money(b.materialCost)} · майстру {money(b.payout ?? 0)}
                          </div>
                        </>
                      ) : (
                        <span style={{ color: 'var(--ink-faint)' }}>—</span>
                      )}
                    </td>
                    <td>
                      <span className={`badge ${s.cls}`}>{s.text}</span>
                      {b.rating && (
                        <div className="cell-sub" style={{ display: 'flex', alignItems: 'center', gap: 4, marginTop: 6 }}>
                          <IconStarFilled size={11} /> {b.rating}
                        </div>
                      )}
                    </td>
                    <td>
                      <div className="row-actions">
                        {b.status !== 'completed' && (
                          <button className="mini-btn ok" onClick={() => setClosing(b)}>
                            Провести
                          </button>
                        )}
                        {b.status === 'active' && (
                          <button className="mini-btn danger" onClick={() => setStatus(b.id, 'no_show')}>
                            Не прийшов
                          </button>
                        )}
                        {b.status !== 'cancelled' && b.status !== 'completed' && (
                          <button className="mini-btn" onClick={() => setStatus(b.id, 'cancelled')}>
                            Скасувати
                          </button>
                        )}
                        {b.status === 'completed' && (
                          <button className="mini-btn" onClick={() => setStatus(b.id, 'active')}>
                            Відкрити
                          </button>
                        )}
                        <button className="mini-btn danger" onClick={() => remove(b.id)}>
                          <IconTrash size={13} />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {closing && (
        <CloseVisitModal
          booking={closing}
          barberName={barberName(closing.barberid ?? closing.barberId)}
          onClose={() => setClosing(null)}
          onDone={() => {
            setClosing(null);
            onRefresh();
          }}
        />
      )}
    </div>
  );
}

function CloseVisitModal({
  booking,
  barberName,
  onClose,
  onDone,
}: {
  booking: any;
  barberName: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [recipe, setRecipe] = useState<any>(null);
  const [price, setPrice] = useState('');
  const [consumption, setConsumption] = useState<Record<number, string>>({});
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [accounts, setAccounts] = useState<any[]>([]);
  const [accountId, setAccountId] = useState<string>('');
  const [loyalty, setLoyalty] = useState<any>(null);
  const [method, setMethod] = useState('cash');
  const [abonementId, setAbonementId] = useState('');
  const [certCode, setCertCode] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    (async () => {
      const res = await fetch('/api/admin/bookings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: booking.id }),
      });
      const data = await res.json();
      setRecipe(data);
      setPrice(String(data.suggestedPrice || ''));
      const initial: Record<number, string> = {};
      (data.lines || []).forEach((l: any) => (initial[l.item_id] = String(l.qty)));
      setConsumption(initial);
    })();

    // Депозит, абонементи й накопичувальна знижка цього клієнта
    if (booking.customeremail) {
      fetch(`/api/admin/loyalty?email=${encodeURIComponent(booking.customeremail)}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (!d) return;
          setLoyalty(d);
          const abon = (d.abonements || [])[0];
          if (abon) setAbonementId(String(abon.id));
        })
        .catch(() => {});
    }

    // Куди зарахувати оплату. Якщо каси не налаштовані — блок просто не показуємо
    fetch('/api/admin/finance')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!d?.accounts?.length) return;
        setAccounts(d.accounts);
        const preferred = d.accounts.find((a: any) => a.isDefault) || d.accounts[0];
        setAccountId(String(preferred.id));
      })
      .catch(() => {});
  }, [booking.id]);

  const rate = Number(booking.commissionRate || 35);
  const deductMaterials = booking.deductMaterials !== false;
  const materialCost = (recipe?.lines || []).reduce(
    (sum: number, l: any) => sum + (parseFloat(consumption[l.item_id] ?? String(l.qty)) || 0) * l.cost_per_unit,
    0
  );
  const revenue = parseFloat(price) || 0;

  const abonement = (loyalty?.abonements || []).find((a: any) => String(a.id) === abonementId);
  // Абонемент уже оплачений — майстер отримує відсоток із ціни візиту в ньому
  const paid = method === 'abonement' && abonement ? abonement.visitValue : revenue;
  const base = deductMaterials ? Math.max(0, paid - materialCost) : paid;
  const payout = (base * rate) / 100;

  const submit = async () => {
    setSaving(true);
    setError('');
    const res = await fetch('/api/admin/bookings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: booking.id,
        status: 'completed',
        finalPrice: revenue,
        paymentAccountId: accountId || null,
        payment: {
          method,
          abonementId: method === 'abonement' ? abonementId : null,
          certificateCode: method === 'certificate' ? certCode.trim() : null,
        },
        note: note || null,
        consumption: Object.fromEntries(
          Object.entries(consumption).map(([k, v]) => [k, parseFloat(v) || 0])
        ),
      }),
    });
    setSaving(false);
    if (!res.ok) {
      const json = await res.json().catch(() => ({}));
      setError(json.error || 'Не вдалося провести візит');
      return;
    }
    onDone();
  };

  const applyDiscount = () => {
    if (!loyalty?.discount) return;
    setPrice(String(Math.round(revenue * (1 - loyalty.discount / 100))));
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
          <div>
            <div className="modal-title">Провести візит #{booking.id}</div>
            <div className="modal-sub">
              {booking.customername} · {booking.servicename || 'Послуга'} · {barberName}
            </div>
          </div>
          <button className="mini-btn" onClick={onClose}>
            <IconClose size={14} />
          </button>
        </div>

        <div className="form-row" style={{ marginBottom: 18 }}>
          <div className="form-field">
            <label>Фактична сума чека, грн</label>
            <input className="field" type="number" step="1" value={price} onChange={(e) => setPrice(e.target.value)} />
          </div>
          <div className="form-field">
            <label>Спосіб оплати</label>
            <select className="field" value={method} onChange={(e) => setMethod(e.target.value)}>
              <option value="cash">Готівка або картка</option>
              <option value="balance" disabled={!loyalty?.balance}>
                Депозит клієнта{loyalty ? ` (${money(loyalty.balance)})` : ''}
              </option>
              <option value="abonement" disabled={!loyalty?.abonements?.length}>
                Абонемент{loyalty?.abonements?.length ? ` (${loyalty.abonements.length})` : ''}
              </option>
              <option value="certificate">Сертифікат</option>
            </select>
          </div>
          {method === 'cash' && accounts.length > 0 && (
            <div className="form-field">
              <label>Куди зарахувати</label>
              <select className="field" value={accountId} onChange={(e) => setAccountId(e.target.value)}>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>{a.name}</option>
                ))}
              </select>
            </div>
          )}
          {method === 'abonement' && (
            <div className="form-field">
              <label>Який абонемент</label>
              <select className="field" value={abonementId} onChange={(e) => setAbonementId(e.target.value)}>
                {(loyalty?.abonements || []).map((a: any) => (
                  <option key={a.id} value={String(a.id)}>
                    {a.name} — лишилось {a.visitsLeft}
                  </option>
                ))}
              </select>
            </div>
          )}
          {method === 'certificate' && (
            <div className="form-field">
              <label>Код сертифіката</label>
              <input
                className="field"
                placeholder="ABCD-1234"
                value={certCode}
                onChange={(e) => setCertCode(e.target.value.toUpperCase())}
              />
            </div>
          )}
        </div>

        {loyalty?.tier && (
          <div className="notice ok" style={{ marginBottom: 18 }}>
            <strong>{loyalty.tier.name}</strong> — накопичувальна знижка {loyalty.discount}% (клієнт
            залишив {money(loyalty.spent)}).{' '}
            <button className="link-btn" onClick={applyDiscount}>
              Застосувати до чека
            </button>
          </div>
        )}
        {!loyalty?.tier && loyalty?.nextTier && (
          <div className="notice" style={{ marginBottom: 18 }}>
            До рівня «{loyalty.nextTier.name}» ({loyalty.nextTier.discount}%) клієнту лишилось
            витратити {money(loyalty.toNext)}.
          </div>
        )}
        {method === 'abonement' && abonement && (
          <div className="notice" style={{ marginBottom: 18 }}>
            Візит спишеться з абонемента «{abonement.name}» — лишиться {abonement.visitsLeft - 1} з{' '}
            {abonement.visitsTotal}. У касу нічого не зайде: гроші вже отримали при продажу, а відсоток
            майстру рахується з {money(abonement.visitValue)} за візит.
          </div>
        )}
        {method === 'balance' && loyalty && (
          <div className="notice" style={{ marginBottom: 18 }}>
            Спишемо {money(revenue)} з депозиту. Залишиться {money(Math.max(0, loyalty.balance - revenue))}.
          </div>
        )}

        <div className="card" style={{ marginBottom: 18 }}>
          <div className="card-title">Списання зі складу</div>
          {!recipe ? (
            <p className="card-hint">Завантаження техкарти…</p>
          ) : recipe.lines.length === 0 ? (
            <p className="card-hint">
              Для цієї послуги немає технологічної карти — матеріали не списуються. Налаштувати можна у вкладці «Склад».
            </p>
          ) : (
            <>
              <p className="card-hint" style={{ marginBottom: 14 }}>
                Кількість підставлено з техкарти. Виправте, якщо фактична витрата відрізнялась.
              </p>
              {recipe.lines.map((l: any) => (
                <div
                  key={l.item_id}
                  style={{ display: 'flex', gap: 12, alignItems: 'center', marginBottom: 10, flexWrap: 'wrap' }}
                >
                  <div style={{ flex: '1 1 160px' }}>
                    <div style={{ fontWeight: 600, fontSize: 14 }}>{l.name}</div>
                    <div className="cell-sub">
                      залишок {l.stock} {l.unit} · {l.cost_per_unit} грн/{l.unit}
                    </div>
                  </div>
                  <input
                    className="field"
                    style={{ width: 110 }}
                    type="number"
                    step="0.001"
                    value={consumption[l.item_id] ?? String(l.qty)}
                    onChange={(e) => setConsumption({ ...consumption, [l.item_id]: e.target.value })}
                  />
                  <span style={{ color: 'var(--ink-faint)', width: 34 }}>{l.unit}</span>
                </div>
              ))}
            </>
          )}
        </div>

        <div className="card" style={{ marginBottom: 18 }}>
          <div className="card-title">Розрахунок зарплати</div>
          <div style={{ display: 'grid', gap: 8, fontSize: 14 }}>
            <Row label="Чек" value={money(revenue)} />
            {method === 'abonement' && abonement && (
              <Row label="Зараховано з абонемента" value={money(paid)} />
            )}
            <Row
              label={deductMaterials ? 'Матеріали за техкартою' : 'Матеріали (не впливають на відсоток)'}
              value={`− ${money(materialCost)}`}
            />
            <Row label="База для відсотка" value={money(base)} strong />
            <Row label={`Ставка майстра (${rate}%)`} value={money(payout)} accent />
            <Row label="Лишається салону" value={money(paid - materialCost - payout)} />
          </div>
        </div>

        {error && (
          <div className="notice danger" style={{ marginBottom: 18 }}>
            {error}
          </div>
        )}

        <div className="form-field" style={{ marginBottom: 18 }}>
          <label>Нотатка до візиту</label>
          <input
            className="field"
            placeholder="Напр.: доплатив за укладку готівкою"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>

        <button
          className="btn-primary"
          onClick={submit}
          disabled={saving || !revenue || (method === 'certificate' && !certCode.trim())}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, justifyContent: 'center' }}>
            <IconCheck size={15} />
            {saving ? 'Проводимо…' : 'Провести та списати матеріали'}
          </span>
        </button>
        <p className="card-hint" style={{ marginTop: 12, textAlign: 'center' }}>
          {method === 'cash' && accounts.length > 0 && 'Сума одразу зайде в обрану касу. '}
          {method !== 'cash' && 'Гроші вже в касі — при оплаті наперед. '}
          Через годину після проведення клієнт отримає в Telegram запит на оцінку від 1 до 5.
        </p>
      </div>
    </div>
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

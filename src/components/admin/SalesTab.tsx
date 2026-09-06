"use client";
import { useCallback, useEffect, useMemo, useState } from 'react';
import { IconPlus, IconTrash, IconClose, IconRefresh, IconDownload } from '@/components/Icons';

function money(n: number) {
  return `${Number(n || 0).toLocaleString('uk-UA', { maximumFractionDigits: 2 })} грн`;
}

function monthRange() {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  return {
    from: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-01`,
    to: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(lastDay)}`,
  };
}

interface CartLine {
  itemId: number;
  name: string;
  unit: string;
  price: string;
  qty: string;
  stock: number;
}

/**
 * Продаж товару зі складу. Один екран робить усе, що робить каса:
 * зібрав кошик — залишок зменшився, гроші зайшли, майстру нарахувався відсоток.
 */
export function SalesTab({ barbers }: { barbers: any[] }) {
  const range = monthRange();
  const [from, setFrom] = useState(range.from);
  const [to, setTo] = useState(range.to);
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [cartOpen, setCartOpen] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/admin/sales?from=${from}&to=${to}`);
      setData(await res.json());
    } finally {
      setLoading(false);
    }
  }, [from, to]);

  useEffect(() => {
    load();
  }, [load]);

  const cancelSale = async (id: number) => {
    if (!confirm('Скасувати продаж? Товар повернеться на склад, гроші — з каси.')) return;
    await fetch(`/api/admin/sales?id=${id}`, { method: 'DELETE' });
    load();
  };

  const exportCsv = () => {
    if (!data?.sales?.length) return;
    const head = ['Дата', 'Клієнт', 'Майстер', 'Товари', 'Сума', 'Собівартість', 'Відсоток майстра'];
    const rows = data.sales.map((s: any) => [
      s.date,
      s.clientName || '',
      s.barberName || '',
      s.items.map((i: any) => `${i.name} ×${i.qty}`).join('; '),
      s.total,
      s.cost,
      s.commission,
    ]);
    const csv = [head, ...rows].map((r) => r.map((c: any) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
    const url = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `sales-${from}_${to}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const items = data?.items || [];
  const totals = data?.totals || { revenue: 0, cost: 0, commission: 0, profit: 0, count: 0 };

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
        <button className="btn-outline" onClick={load}>
          <IconRefresh size={14} /> Оновити
        </button>
        <button className="btn-outline" onClick={exportCsv} disabled={!data?.sales?.length}>
          <IconDownload size={14} /> CSV
        </button>
        <button className="btn-primary" onClick={() => setCartOpen(true)} disabled={!items.length}>
          <IconPlus size={14} /> Продати товар
        </button>
      </div>

      {!items.length && !loading && (
        <div className="notice warn" style={{ marginBottom: 18 }}>
          Жодна позиція складу не позначена як товар для продажу. Відкрийте «Склад», відредагуйте позицію
          і поставте галочку «Продається клієнтам» разом із ціною продажу.
        </div>
      )}

      <div className="stat-grid" style={{ marginBottom: 20 }}>
        <div className="stat">
          <div className="stat-label">Виручка з товару</div>
          <div className="stat-value accent">{money(totals.revenue)}</div>
          <div className="stat-note">{totals.count} продажів за період</div>
        </div>
        <div className="stat">
          <div className="stat-label">Собівартість</div>
          <div className="stat-value">{money(totals.cost)}</div>
          <div className="stat-note">закупівельна ціна проданого</div>
        </div>
        <div className="stat">
          <div className="stat-label">Відсоток майстрам</div>
          <div className="stat-value">{money(totals.commission)}</div>
          <div className="stat-note">потрапляє у вкладку «Зарплата»</div>
        </div>
        <div className="stat">
          <div className="stat-label">Заробіток салону</div>
          <div className="stat-value ok">{money(totals.profit)}</div>
          <div className="stat-note">виручка − собівартість − відсоток</div>
        </div>
      </div>

      {loading ? (
        <div className="empty-state">Завантаження…</div>
      ) : !data?.sales?.length ? (
        <div className="empty-state">
          За цей період товар не продавали. Натисніть «Продати товар», щоб провести першу покупку.
        </div>
      ) : (
        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th>Дата</th>
                <th>Що продали</th>
                <th>Клієнт</th>
                <th>Майстер</th>
                <th className="num">Сума</th>
                <th className="num">Відсоток</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {data.sales.map((s: any) => (
                <tr key={s.id}>
                  <td>
                    <div style={{ fontWeight: 600 }}>{s.date}</div>
                    {s.accountName && <div className="cell-sub">{s.accountName}</div>}
                  </td>
                  <td>
                    {s.items.map((i: any, n: number) => (
                      <div key={n} style={{ fontSize: 13 }}>
                        {i.name} <span style={{ color: 'var(--ink-faint)' }}>×{i.qty} {i.unit}</span>{' '}
                        <span style={{ color: 'var(--ink-soft)' }}>{money(i.price * i.qty)}</span>
                      </div>
                    ))}
                    {s.note && <div className="cell-sub">{s.note}</div>}
                  </td>
                  <td>{s.clientName || <span style={{ color: 'var(--ink-faint)' }}>—</span>}</td>
                  <td>{s.barberName || <span style={{ color: 'var(--ink-faint)' }}>—</span>}</td>
                  <td className="num" style={{ fontWeight: 700 }}>{money(s.total)}</td>
                  <td className="num">{s.commission ? money(s.commission) : '—'}</td>
                  <td>
                    <button className="mini-btn danger" onClick={() => cancelSale(s.id)}>
                      <IconTrash size={13} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {cartOpen && (
        <SaleModal
          items={items}
          barbers={barbers}
          accounts={data?.accounts || []}
          onClose={() => setCartOpen(false)}
          onSaved={() => {
            setCartOpen(false);
            load();
          }}
        />
      )}
    </div>
  );
}

function SaleModal({
  items,
  barbers,
  accounts,
  onClose,
  onSaved,
}: {
  items: any[];
  barbers: any[];
  accounts: any[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [cart, setCart] = useState<CartLine[]>([]);
  const [search, setSearch] = useState('');
  const [barberId, setBarberId] = useState('');
  const [clientName, setClientName] = useState('');
  const [clientEmail, setClientEmail] = useState('');
  const [accountId, setAccountId] = useState(String(accounts.find((a) => a.isDefault)?.id || accounts[0]?.id || ''));
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return q ? items.filter((i) => i.name.toLowerCase().includes(q)) : items;
  }, [items, search]);

  const add = (item: any) => {
    setCart((prev) => {
      const found = prev.find((l) => l.itemId === item.id);
      if (found) {
        return prev.map((l) => (l.itemId === item.id ? { ...l, qty: String(Number(l.qty) + 1) } : l));
      }
      return [
        ...prev,
        { itemId: item.id, name: item.name, unit: item.unit, price: String(item.price || 0), qty: '1', stock: item.stock },
      ];
    });
  };

  const patch = (itemId: number, next: Partial<CartLine>) =>
    setCart((prev) => prev.map((l) => (l.itemId === itemId ? { ...l, ...next } : l)));

  const total = cart.reduce((sum, l) => sum + Number(l.price || 0) * Number(l.qty || 0), 0);
  const barber = barbers.find((b) => String(b.id) === barberId);
  const goodsRate = Number(barber?.goods_commission_rate || 0);
  const commission = (total * goodsRate) / 100;

  const overStock = cart.filter((l) => Number(l.qty || 0) > l.stock);

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      const res = await fetch('/api/admin/sales', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lines: cart.map((l) => ({ itemId: l.itemId, qty: Number(l.qty), price: Number(l.price) })),
          barberId: barberId || null,
          clientName: clientName.trim() || null,
          clientEmail: clientEmail.trim().toLowerCase() || null,
          accountId: accountId || null,
          note: note.trim() || null,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || 'Не вдалося провести продаж');
        return;
      }
      onSaved();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal wide" onClick={(e) => e.stopPropagation()}>
        <button className="modal-close" onClick={onClose}>
          <IconClose size={16} />
        </button>
        <div className="modal-title">Продаж товару</div>
        <div className="modal-sub">
          Оберіть позиції — залишок спишеться, гроші зайдуть у касу, майстру нарахується відсоток.
        </div>

        <div className="sale-layout">
          <div>
            <input
              className="field"
              placeholder="Пошук товару"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              style={{ marginBottom: 12 }}
            />
            <div className="sale-catalog">
              {visible.map((i) => (
                <button key={i.id} className="sale-item" onClick={() => add(i)} disabled={i.stock <= 0}>
                  <div>
                    <div className="sale-item-name">{i.name}</div>
                    <div className="sale-item-sub">
                      {i.stock > 0 ? `${i.stock} ${i.unit} на складі` : 'немає на складі'}
                    </div>
                  </div>
                  <div className="sale-item-price">{money(i.price)}</div>
                </button>
              ))}
              {!visible.length && <div className="empty-state">Нічого не знайдено</div>}
            </div>
          </div>

          <div className="sale-cart">
            {!cart.length ? (
              <div className="empty-state" style={{ margin: 0 }}>
                Кошик порожній. Натисніть на товар зліва.
              </div>
            ) : (
              <>
                {cart.map((l) => (
                  <div key={l.itemId} className="cart-line">
                    <div style={{ flex: 1 }}>
                      <div style={{ fontWeight: 600, fontSize: 13.5 }}>{l.name}</div>
                      <div className="cell-sub">
                        залишок {l.stock} {l.unit}
                      </div>
                    </div>
                    <input
                      className="field mini"
                      type="number"
                      step="0.001"
                      min="0"
                      value={l.qty}
                      onChange={(e) => patch(l.itemId, { qty: e.target.value })}
                    />
                    <input
                      className="field mini"
                      type="number"
                      step="0.01"
                      min="0"
                      value={l.price}
                      onChange={(e) => patch(l.itemId, { price: e.target.value })}
                    />
                    <button
                      className="mini-btn danger"
                      onClick={() => setCart((prev) => prev.filter((x) => x.itemId !== l.itemId))}
                    >
                      <IconTrash size={12} />
                    </button>
                  </div>
                ))}

                <div className="cart-total">
                  <span>До сплати</span>
                  <strong>{money(total)}</strong>
                </div>
                {goodsRate > 0 && (
                  <div className="cart-total sub">
                    <span>Майстру {goodsRate}%</span>
                    <span>{money(commission)}</span>
                  </div>
                )}
              </>
            )}

            <div className="form-row" style={{ marginTop: 16 }}>
              <div className="form-field">
                <label>Майстер</label>
                <select className="field" value={barberId} onChange={(e) => setBarberId(e.target.value)}>
                  <option value="">Без майстра</option>
                  {barbers.map((b) => (
                    <option key={b.id} value={String(b.id)}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="form-field">
                <label>Каса</label>
                <select className="field" value={accountId} onChange={(e) => setAccountId(e.target.value)}>
                  {accounts.map((a) => (
                    <option key={a.id} value={String(a.id)}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="form-field">
                <label>Клієнт</label>
                <input className="field" value={clientName} onChange={(e) => setClientName(e.target.value)} />
              </div>
              <div className="form-field">
                <label>Пошта клієнта</label>
                <input
                  className="field"
                  type="email"
                  placeholder="щоб продаж потрапив у картку"
                  value={clientEmail}
                  onChange={(e) => setClientEmail(e.target.value)}
                />
              </div>
              <div className="form-field span-2">
                <label>Коментар</label>
                <input className="field" value={note} onChange={(e) => setNote(e.target.value)} />
              </div>
            </div>

            {overStock.length > 0 && (
              <div className="notice danger" style={{ marginBottom: 12 }}>
                Більше, ніж є на складі: {overStock.map((l) => l.name).join(', ')}
              </div>
            )}
            {error && (
              <div className="notice danger" style={{ marginBottom: 12 }}>
                {error}
              </div>
            )}

            <button
              className="btn-primary"
              onClick={save}
              disabled={saving || !cart.length || total <= 0 || overStock.length > 0}
            >
              {saving ? 'Проводимо…' : `Провести продаж — ${money(total)}`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

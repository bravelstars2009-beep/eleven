"use client";
import { useCallback, useEffect, useMemo, useState } from 'react';
import { IconPlus, IconTrash, IconAlert, IconRefresh, IconBox, IconClose, IconBell } from '@/components/Icons';

function money(n: number) {
  return `${Number(n || 0).toLocaleString('uk-UA', { maximumFractionDigits: 2 })} грн`;
}

const REASON_LABEL: Record<string, string> = {
  service: 'Списання за візит',
  arrival: 'Прихід',
  initial: 'Початковий залишок',
  manual: 'Коригування',
  revert: 'Повернення на склад',
};

const emptyItem = {
  id: null as number | null,
  name: '',
  unit: 'шт',
  stock: '',
  min_stock: '',
  cost_per_unit: '',
  supplier: '',
  sale_price: '',
  for_sale: false,
};

export function InventoryTab({ services, branch = 'all' }: { services: any[]; branch?: string }) {
  const [view, setView] = useState<'stock' | 'recipes' | 'moves'>('stock');
  const [items, setItems] = useState<any[]>([]);
  const [moves, setMoves] = useState<any[]>([]);
  const [lowStock, setLowStock] = useState<any[]>([]);
  const [totalValue, setTotalValue] = useState(0);
  const [editing, setEditing] = useState<typeof emptyItem | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/admin/inventory?branchId=${branch}`);
      const data = await res.json();
      setItems(data.items || []);
      setMoves(data.moves || []);
      setLowStock(data.lowStock || []);
      setTotalValue(data.totalValue || 0);
    } finally {
      setLoading(false);
    }
  }, [branch]);

  useEffect(() => {
    load();
  }, [load]);

  const saveItem = async () => {
    if (!editing?.name.trim()) return;
    await fetch('/api/admin/inventory', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(editing),
    });
    setEditing(null);
    load();
  };

  const removeItem = async (id: number, usedIn: number) => {
    const warn = usedIn > 0 ? `Позицію використано у ${usedIn} техкарті(ах). Видалити разом із ними?` : 'Видалити позицію зі складу?';
    if (!confirm(warn)) return;
    await fetch(`/api/admin/inventory?id=${id}`, { method: 'DELETE' });
    load();
  };

  const adjust = async (item: any) => {
    const raw = prompt(`Прихід «${item.name}» (${item.unit}). Введіть кількість. Від'ємне число — списання.`, '0');
    if (raw === null) return;
    const delta = parseFloat(raw.replace(',', '.'));
    if (!delta) return;
    await fetch('/api/admin/inventory', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'adjust', itemId: item.id, delta, reason: delta > 0 ? 'arrival' : 'manual' }),
    });
    load();
  };

  const testAlert = async () => {
    const res = await fetch('/api/admin/inventory', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'alert' }),
    });
    const data = await res.json();
    alert(
      data.alerted
        ? `Надіслано сповіщення про ${data.alerted} позиці(ю/ї) в Telegram.`
        : 'Позицій нижче критичного залишку немає, або сповіщення вже надсилалось за останні 24 години.'
    );
  };

  return (
    <div>
      <div className="stat-grid">
        <div className="stat">
          <div className="stat-label">Позицій на складі</div>
          <div className="stat-value">{items.length}</div>
        </div>
        <div className="stat">
          <div className="stat-label">Вартість залишків</div>
          <div className="stat-value accent">{money(totalValue)}</div>
        </div>
        <div className="stat">
          <div className="stat-label">Нижче мінімуму</div>
          <div className={`stat-value ${lowStock.length ? 'danger' : 'ok'}`}>{lowStock.length}</div>
          <div className="stat-note">{lowStock.length ? 'пора замовляти' : 'запасів вистачає'}</div>
        </div>
        <div className="stat">
          <div className="stat-label">Техкарт налаштовано</div>
          <div className="stat-value">{items.reduce((n, i) => n + (i.usedIn > 0 ? 1 : 0), 0)}</div>
          <div className="stat-note">позицій задіяно в послугах</div>
        </div>
      </div>

      {lowStock.length > 0 && (
        <div className="card" style={{ borderColor: 'var(--danger)', marginBottom: 20 }}>
          <div className="card-title" style={{ color: 'var(--danger)' }}>
            <IconAlert size={16} /> Пора замовляти
          </div>
          <p className="card-hint" style={{ marginBottom: 12 }}>
            {lowStock.map((i) => `${i.name} — ${i.stock} ${i.unit} (мінімум ${i.min_stock})`).join(' · ')}
          </p>
          <button className="mini-btn" onClick={testAlert}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <IconBell size={14} /> Надіслати в Telegram
            </span>
          </button>
        </div>
      )}

      <div className="admin-tabs">
        <button className={`admin-tab ${view === 'stock' ? 'active' : ''}`} onClick={() => setView('stock')}>
          Залишки <span className="admin-tab-count">{items.length}</span>
        </button>
        <button className={`admin-tab ${view === 'recipes' ? 'active' : ''}`} onClick={() => setView('recipes')}>
          Технологічні карти
        </button>
        <button className={`admin-tab ${view === 'moves' ? 'active' : ''}`} onClick={() => setView('moves')}>
          Рух товару
        </button>
      </div>

      {view === 'stock' && (
        <>
          <div className="toolbar">
            <button className="mini-btn active" onClick={() => setEditing({ ...emptyItem })}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <IconPlus size={14} /> Додати позицію
              </span>
            </button>
            <button className="mini-btn" onClick={load}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <IconRefresh size={14} /> Оновити
              </span>
            </button>
          </div>

          {loading && items.length === 0 ? (
            <div className="empty-state">Завантаження складу…</div>
          ) : items.length === 0 ? (
            <div className="empty-state">
              Склад порожній. Додайте витратники — леза, гелі, креми, барвники — і привʼяжіть їх до послуг у вкладці
              «Технологічні карти».
            </div>
          ) : (
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th>Позиція</th>
                    <th>Залишок</th>
                    <th>Мінімум</th>
                    <th>Собівартість</th>
                    <th>Сума</th>
                    <th>У послугах</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {items.map((i) => {
                    const ratio = i.min_stock > 0 ? Math.min(1, i.stock / (i.min_stock * 2)) : 1;
                    return (
                      <tr key={i.id}>
                        <td>
                          <div style={{ fontWeight: 600 }}>{i.name}</div>
                          {i.supplier && <div className="cell-sub">{i.supplier}</div>}
                        </td>
                        <td className="num" style={{ minWidth: 140 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                            <span style={{ fontWeight: 700, color: i.low ? 'var(--danger)' : 'var(--ink)' }}>
                              {i.stock}
                            </span>
                            <span style={{ color: 'var(--ink-faint)' }}>{i.unit}</span>
                            {i.low && <span className="badge danger">мало</span>}
                          </div>
                          <div className={`progress ${i.low ? 'danger' : ''}`}>
                            <span style={{ width: `${Math.max(4, ratio * 100)}%` }} />
                          </div>
                        </td>
                        <td className="num">
                          {i.min_stock} {i.unit}
                        </td>
                        <td className="num">{money(i.cost_per_unit)}</td>
                        <td className="num">{money(i.value)}</td>
                        <td className="num">{i.usedIn || '—'}</td>
                        <td>
                          <div className="row-actions">
                            <button className="mini-btn ok" onClick={() => adjust(i)}>
                              Прихід
                            </button>
                            <button
                              className="mini-btn"
                              onClick={() =>
                                setEditing({
                                  id: i.id,
                                  name: i.name,
                                  unit: i.unit,
                                  stock: String(i.stock),
                                  min_stock: String(i.min_stock),
                                  cost_per_unit: String(i.cost_per_unit),
                                  supplier: i.supplier || '',
                                  sale_price: i.sale_price ? String(i.sale_price) : '',
                                  for_sale: !!i.for_sale,
                                })
                              }
                            >
                              Змінити
                            </button>
                            <button className="mini-btn danger" onClick={() => removeItem(i.id, i.usedIn)}>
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
        </>
      )}

      {view === 'recipes' && <RecipesView services={services} items={items} onSaved={load} />}

      {view === 'moves' && (
        <div className="table-wrap">
          <table className="data" style={{ minWidth: 700 }}>
            <thead>
              <tr>
                <th>Коли</th>
                <th>Позиція</th>
                <th>Рух</th>
                <th>Причина</th>
                <th>Візит</th>
                <th>Собівартість</th>
              </tr>
            </thead>
            <tbody>
              {moves.length === 0 && (
                <tr>
                  <td colSpan={6} style={{ color: 'var(--ink-faint)' }}>
                    Рухів ще не було.
                  </td>
                </tr>
              )}
              {moves.map((m) => (
                <tr key={m.id}>
                  <td className="num">{String(m.createdAt || '').replace('T', ' ').slice(0, 16)}</td>
                  <td>{m.itemName}</td>
                  <td className="num" style={{ color: m.delta < 0 ? 'var(--danger)' : 'var(--ok)', fontWeight: 700 }}>
                    {m.delta > 0 ? '+' : ''}
                    {m.delta} {m.unit}
                  </td>
                  <td>
                    <span className="badge muted">{REASON_LABEL[m.reason] || m.reason}</span>
                  </td>
                  <td className="num">{m.bookingId ? `#${m.bookingId}` : '—'}</td>
                  <td className="num">{m.cost ? money(m.cost) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {editing && (
        <div className="modal-backdrop" onClick={() => setEditing(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
              <div>
                <div className="modal-title">{editing.id ? 'Позиція складу' : 'Нова позиція'}</div>
                <div className="modal-sub">
                  Собівартість за одиницю використовується для розрахунку зарплати майстра.
                </div>
              </div>
              <button className="mini-btn" onClick={() => setEditing(null)}>
                <IconClose size={14} />
              </button>
            </div>

            <div className="form-row">
              <div className="form-field" style={{ gridColumn: '1 / -1' }}>
                <label>Назва</label>
                <input
                  className="field"
                  placeholder="Лезо для небезпечної бритви"
                  value={editing.name}
                  onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                />
              </div>
              <div className="form-field">
                <label>Одиниця</label>
                <select
                  className="field"
                  value={editing.unit}
                  onChange={(e) => setEditing({ ...editing, unit: e.target.value })}
                >
                  <option value="шт">шт</option>
                  <option value="мл">мл</option>
                  <option value="г">г</option>
                  <option value="пара">пара</option>
                </select>
              </div>
              {!editing.id && (
                <div className="form-field">
                  <label>Початковий залишок</label>
                  <input
                    className="field"
                    type="number"
                    step="0.001"
                    value={editing.stock}
                    onChange={(e) => setEditing({ ...editing, stock: e.target.value })}
                  />
                </div>
              )}
              <div className="form-field">
                <label>Критичний мінімум</label>
                <input
                  className="field"
                  type="number"
                  step="0.001"
                  value={editing.min_stock}
                  onChange={(e) => setEditing({ ...editing, min_stock: e.target.value })}
                />
              </div>
              <div className="form-field">
                <label>Собівартість за одиницю, грн</label>
                <input
                  className="field"
                  type="number"
                  step="0.0001"
                  value={editing.cost_per_unit}
                  onChange={(e) => setEditing({ ...editing, cost_per_unit: e.target.value })}
                />
              </div>
              <div className="form-field">
                <label>Постачальник</label>
                <input
                  className="field"
                  value={editing.supplier}
                  onChange={(e) => setEditing({ ...editing, supplier: e.target.value })}
                />
              </div>
              <div className="form-field">
                <label>Ціна продажу, грн</label>
                <input
                  className="field"
                  type="number"
                  step="0.01"
                  value={editing.sale_price}
                  onChange={(e) => setEditing({ ...editing, sale_price: e.target.value })}
                />
                <span className="field-hint">
                  {editing.sale_price && editing.cost_per_unit
                    ? `Націнка ${money(Number(editing.sale_price) - Number(editing.cost_per_unit))}`
                    : 'За скільки продаєте клієнту'}
                </span>
              </div>
              <div className="form-field span-2">
                <label className="check-line">
                  <input
                    type="checkbox"
                    checked={editing.for_sale}
                    onChange={(e) => setEditing({ ...editing, for_sale: e.target.checked })}
                  />
                  <span>Продається клієнтам — показувати у вкладці «Продажі»</span>
                </label>
              </div>
            </div>

            <button className="btn-primary" onClick={saveItem} disabled={!editing.name.trim()}>
              Зберегти
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function RecipesView({ services, items, onSaved }: { services: any[]; items: any[]; onSaved: () => void }) {
  const [cards, setCards] = useState<any[]>([]);
  const [serviceId, setServiceId] = useState<string>('');
  const [lines, setLines] = useState<{ itemId: number; qty: string }[]>([]);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch('/api/admin/inventory/recipes');
    const data = await res.json();
    setCards(data.cards || []);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const openService = (id: string) => {
    setServiceId(id);
    const card = cards.find((c) => String(c.serviceId) === String(id));
    setLines(card ? card.lines.map((l: any) => ({ itemId: l.itemId, qty: String(l.qty) })) : []);
  };

  const cost = useMemo(
    () =>
      lines.reduce((sum, l) => {
        const item = items.find((i) => i.id === l.itemId);
        return sum + (item ? item.cost_per_unit * (parseFloat(l.qty) || 0) : 0);
      }, 0),
    [lines, items]
  );

  const save = async () => {
    if (!serviceId) return;
    setSaving(true);
    await fetch('/api/admin/inventory/recipes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        serviceId: Number(serviceId),
        lines: lines.filter((l) => l.itemId && parseFloat(l.qty) > 0).map((l) => ({ itemId: l.itemId, qty: parseFloat(l.qty) })),
      }),
    });
    setSaving(false);
    await load();
    onSaved();
  };

  if (items.length === 0) {
    return (
      <div className="empty-state">
        Спочатку додайте витратники у вкладці «Залишки» — потім їх можна буде привʼязати до послуг.
      </div>
    );
  }

  return (
    <div>
      <div className="card" style={{ marginBottom: 20 }}>
        <div className="card-title">
          <IconBox size={16} /> Склад послуги
        </div>
        <p className="card-hint" style={{ marginBottom: 16 }}>
          Вкажіть, що саме витрачається на послугу. Коли візит отримає статус «Виконано», ця кількість автоматично
          спишеться зі складу, а собівартість піде в розрахунок зарплати майстра.
        </p>

        <div className="form-field" style={{ marginBottom: 16 }}>
          <label>Послуга</label>
          <select className="field" value={serviceId} onChange={(e) => openService(e.target.value)}>
            <option value="">Оберіть послугу</option>
            {services.map((s) => {
              const card = cards.find((c) => String(c.serviceId) === String(s.id));
              return (
                <option key={s.id} value={s.id}>
                  {s.name}
                  {card ? ` — техкарта на ${card.cost} грн` : ''}
                </option>
              );
            })}
          </select>
        </div>

        {serviceId && (
          <>
            {lines.map((line, idx) => {
              const item = items.find((i) => i.id === line.itemId);
              return (
                <div key={idx} className="form-row" style={{ alignItems: 'end', marginBottom: 10 }}>
                  <div className="form-field" style={{ gridColumn: 'span 2' }}>
                    <label>Витратник</label>
                    <select
                      className="field"
                      value={line.itemId || ''}
                      onChange={(e) => {
                        const next = [...lines];
                        next[idx] = { ...next[idx], itemId: Number(e.target.value) };
                        setLines(next);
                      }}
                    >
                      <option value="">Оберіть</option>
                      {items.map((i) => (
                        <option key={i.id} value={i.id}>
                          {i.name} ({i.unit})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="form-field">
                    <label>Кількість {item ? `(${item.unit})` : ''}</label>
                    <input
                      className="field"
                      type="number"
                      step="0.001"
                      value={line.qty}
                      onChange={(e) => {
                        const next = [...lines];
                        next[idx] = { ...next[idx], qty: e.target.value };
                        setLines(next);
                      }}
                    />
                  </div>
                  <div className="form-field">
                    <label>Собівартість</label>
                    <div style={{ padding: '11px 0', fontWeight: 600 }}>
                      {item ? money(item.cost_per_unit * (parseFloat(line.qty) || 0)) : '—'}
                    </div>
                  </div>
                  <div className="form-field">
                    <label>&nbsp;</label>
                    <button className="mini-btn danger" onClick={() => setLines(lines.filter((_, i) => i !== idx))}>
                      <IconTrash size={13} />
                    </button>
                  </div>
                </div>
              );
            })}

            <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginTop: 14 }}>
              <button className="mini-btn" onClick={() => setLines([...lines, { itemId: 0, qty: '' }])}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <IconPlus size={14} /> Додати рядок
                </span>
              </button>
              <div className="chip accent">Собівартість послуги: {money(cost)}</div>
              <div style={{ flex: 1 }} />
              <button className="btn-primary" style={{ width: 'auto', padding: '12px 24px' }} onClick={save} disabled={saving}>
                {saving ? 'Збереження…' : 'Зберегти техкарту'}
              </button>
            </div>
          </>
        )}
      </div>

      {cards.length === 0 ? (
        <div className="empty-state">Технологічних карт ще немає.</div>
      ) : (
        <div className="table-wrap">
          <table className="data" style={{ minWidth: 600 }}>
            <thead>
              <tr>
                <th>Послуга</th>
                <th>Склад</th>
                <th>Собівартість</th>
              </tr>
            </thead>
            <tbody>
              {cards.map((c) => (
                <tr key={c.serviceId}>
                  <td style={{ fontWeight: 600 }}>{c.serviceName || `Послуга #${c.serviceId}`}</td>
                  <td>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {c.lines.map((l: any) => (
                        <span key={l.id} className="chip">
                          {l.name} · {l.qty} {l.unit}
                        </span>
                      ))}
                    </div>
                  </td>
                  <td className="num" style={{ fontWeight: 700, color: 'var(--accent-strong)' }}>
                    {money(c.cost)}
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

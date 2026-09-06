"use client";
import { useCallback, useEffect, useState } from 'react';
import {
  IconPlus, IconTrash, IconClose, IconRefresh, IconWallet,
  IconDownload, IconAlert, IconCheck,
} from '@/components/Icons';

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

const KIND_LABEL: Record<string, string> = { cash: 'Готівка', card: 'Термінал', bank: 'Банк' };

export function FinanceTab({ barbers, branch = 'all' }: { barbers: any[]; branch?: string }) {
  const range = monthRange();
  const [from, setFrom] = useState(range.from);
  const [to, setTo] = useState(range.to);
  const [accountFilter, setAccountFilter] = useState('all');
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [view, setView] = useState<'cash' | 'shifts' | 'report' | 'setup'>('cash');
  const [modal, setModal] = useState<null | { type: string; payload?: any }>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(
        `/api/admin/finance?from=${from}&to=${to}&accountId=${accountFilter}&branchId=${branch}`
      );
      setData(await res.json());
    } finally {
      setLoading(false);
    }
  }, [from, to, accountFilter, branch]);

  useEffect(() => {
    load();
  }, [load]);

  const post = async (body: any) => {
    const res = await fetch('/api/admin/finance', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      alert(json.error || 'Не вдалося виконати операцію');
      return null;
    }
    // Після закриття зміни одразу показуємо розбіжність — це головне число дня
    if (json.difference !== undefined) {
      alert(
        json.difference === 0
          ? `Зміну закрито. Розбіжностей немає: ${money(json.counted)}.`
          : `Зміну закрито.\nОчікувалось: ${money(json.expected)}\nФактично: ${money(json.counted)}\n` +
            `${json.difference > 0 ? 'Надлишок' : 'Недостача'}: ${money(Math.abs(json.difference))}`
      );
    }
    setModal(null);
    load();
    return json;
  };

  const removeTx = async (id: number) => {
    if (!confirm('Видалити операцію? Залишок каси повернеться назад.')) return;
    await fetch(`/api/admin/finance?id=${id}`, { method: 'DELETE' });
    load();
  };

  const exportCsv = () => {
    if (!data?.transactions?.length) return;
    const header = ['Дата', 'Каса', 'Напрям', 'Стаття', 'Сума', 'Майстер', 'Коментар', 'Хто'];
    const rows = data.transactions.map((t: any) => [
      t.date, t.accountName, t.direction === 'income' ? 'Прихід' : 'Витрата',
      t.categoryName, t.amount, t.barberName || '', t.note, t.author,
    ]);
    const csv = [header, ...rows]
      .map((r) => r.map((c: any) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(';'))
      .join('\n');
    const url = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8;' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `kasa_${from}_${to}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const totals = data?.totals || { income: 0, expense: 0, profit: 0 };
  const accounts = data?.accounts || [];
  const openShifts = accounts.filter((a: any) => a.openShiftId);

  return (
    <div>
      <div className="stat-grid">
        {accounts.slice(0, 2).map((a: any) => (
          <div className="stat" key={a.id}>
            <div className="stat-label">{a.name}</div>
            <div className="stat-value">{money(a.balance)}</div>
            <div className="stat-note">
              {a.openShiftId ? 'зміна відкрита' : 'зміна закрита'} · {KIND_LABEL[a.kind] || a.kind}
            </div>
          </div>
        ))}
        <div className="stat">
          <div className="stat-label">Прихід за період</div>
          <div className="stat-value ok">{money(totals.income)}</div>
        </div>
        <div className="stat">
          <div className="stat-label">Витрати за період</div>
          <div className="stat-value danger">{money(totals.expense)}</div>
          <div className="stat-note">різниця {money(totals.profit)}</div>
        </div>
      </div>

      <div className="toolbar">
        <div className="form-field">
          <label>Період з</label>
          <input className="field" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </div>
        <div className="form-field">
          <label>по</label>
          <input className="field" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </div>
        <div className="form-field" style={{ flex: '1 1 180px' }}>
          <label>Каса</label>
          <select className="field" value={accountFilter} onChange={(e) => setAccountFilter(e.target.value)}>
            <option value="all">Усі каси</option>
            {accounts.map((a: any) => (
              <option key={a.id} value={a.id}>{a.name}</option>
            ))}
          </select>
        </div>
        <button className="mini-btn active" onClick={() => setModal({ type: 'transaction' })} style={{ alignSelf: 'flex-end', height: 40 }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <IconPlus size={14} /> Операція
          </span>
        </button>
        <button className="mini-btn" onClick={() => setModal({ type: 'transfer' })} style={{ alignSelf: 'flex-end', height: 40 }}>
          Інкасація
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

      <div className="card" style={{ marginBottom: 20 }}>
        <div className="card-title">
          <IconWallet size={16} /> Зміни по касах
        </div>
        <p className="card-hint" style={{ marginBottom: 14 }}>
          Оплата за проведений візит потрапляє в касу автоматично. Зміну відкривають на початку
          дня із сумою в скриньці, а закривають фактично порахованою — система сама покаже
          розбіжність.
        </p>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          {accounts.map((a: any) => (
            <div key={a.id} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <span className={`chip ${a.openShiftId ? 'accent' : ''}`}>
                {a.name}: {money(a.balance)}
              </span>
              {a.openShiftId ? (
                <button className="mini-btn danger" onClick={() => setModal({ type: 'close_shift', payload: a })}>
                  Закрити зміну
                </button>
              ) : (
                <button className="mini-btn ok" onClick={() => setModal({ type: 'open_shift', payload: a })}>
                  Відкрити зміну
                </button>
              )}
            </div>
          ))}
        </div>
      </div>

      <div className="admin-tabs">
        <button className={`admin-tab ${view === 'cash' ? 'active' : ''}`} onClick={() => setView('cash')}>
          Операції <span className="admin-tab-count">{data?.transactions?.length ?? 0}</span>
        </button>
        <button className={`admin-tab ${view === 'shifts' ? 'active' : ''}`} onClick={() => setView('shifts')}>
          Історія змін
        </button>
        <button className={`admin-tab ${view === 'report' ? 'active' : ''}`} onClick={() => setView('report')}>
          Звіт по статтях
        </button>
        <button className={`admin-tab ${view === 'setup' ? 'active' : ''}`} onClick={() => setView('setup')}>
          Каси та статті
        </button>
      </div>

      {loading && !data ? (
        <div className="empty-state">Завантаження каси…</div>
      ) : view === 'cash' ? (
        data?.transactions?.length === 0 ? (
          <div className="empty-state">
            Операцій за період немає. Проведіть візит у журналі — оплата зайде в касу сама.
          </div>
        ) : (
          <div className="table-wrap">
            <table className="data" style={{ minWidth: 880 }}>
              <thead>
                <tr>
                  <th>Дата</th><th>Каса</th><th>Стаття</th><th>Сума</th>
                  <th>Коментар</th><th>Хто</th><th />
                </tr>
              </thead>
              <tbody>
                {data.transactions.map((t: any) => (
                  <tr key={t.id}>
                    <td className="num">{t.date}</td>
                    <td>{t.accountName}</td>
                    <td>
                      <span className={`badge ${t.direction === 'income' ? 'ok' : 'danger'}`}>
                        {t.categoryName}
                      </span>
                    </td>
                    <td className="num" style={{ fontWeight: 700, color: t.direction === 'income' ? 'var(--ok)' : 'var(--danger)' }}>
                      {t.direction === 'income' ? '+' : '−'} {money(t.amount)}
                    </td>
                    <td style={{ whiteSpace: 'normal' }}>
                      {t.note || '—'}
                      {t.bookingId && <div className="cell-sub">талон #{t.bookingId}</div>}
                      {t.barberName && <div className="cell-sub">{t.barberName}</div>}
                    </td>
                    <td className="cell-sub">{t.author}</td>
                    <td>
                      <button className="mini-btn danger" onClick={() => removeTx(t.id)}>
                        <IconTrash size={13} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : view === 'shifts' ? (
        data?.shifts?.length === 0 ? (
          <div className="empty-state">Змін ще не було.</div>
        ) : (
          <div className="table-wrap">
            <table className="data" style={{ minWidth: 820 }}>
              <thead>
                <tr>
                  <th>Каса</th><th>Відкрита</th><th>На початок</th>
                  <th>Закрита</th><th>Очікувалось</th><th>Фактично</th><th>Розбіжність</th>
                </tr>
              </thead>
              <tbody>
                {data.shifts.map((s: any) => (
                  <tr key={s.id}>
                    <td>{s.accountName}</td>
                    <td className="num">
                      {String(s.openedAt || '').replace('T', ' ').slice(0, 16)}
                      <div className="cell-sub">{s.openedBy}</div>
                    </td>
                    <td className="num">{money(s.openingAmount)}</td>
                    <td className="num">
                      {s.closedAt ? (
                        <>
                          {String(s.closedAt).replace('T', ' ').slice(0, 16)}
                          <div className="cell-sub">{s.closedBy}</div>
                        </>
                      ) : (
                        <span className="badge accent">відкрита</span>
                      )}
                    </td>
                    <td className="num">{s.expectedAmount === null ? '—' : money(s.expectedAmount)}</td>
                    <td className="num">{s.countedAmount === null ? '—' : money(s.countedAmount)}</td>
                    <td className="num">
                      {s.difference === null ? (
                        '—'
                      ) : (
                        <span className={`badge ${s.difference === 0 ? 'ok' : s.difference < 0 ? 'danger' : 'warn'}`}>
                          {s.difference > 0 ? '+' : ''}{money(s.difference)}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : view === 'report' ? (
        <div className="table-wrap">
          <table className="data" style={{ minWidth: 520 }}>
            <thead>
              <tr><th>Стаття</th><th>Напрям</th><th>Операцій</th><th>Сума</th></tr>
            </thead>
            <tbody>
              {(data?.byCategory || []).length === 0 && (
                <tr><td colSpan={4} style={{ color: 'var(--ink-faint)' }}>За період руху не було.</td></tr>
              )}
              {(data?.byCategory || []).map((c: any, i: number) => (
                <tr key={i}>
                  <td style={{ fontWeight: 600 }}>{c.name}</td>
                  <td>
                    <span className={`badge ${c.direction === 'income' ? 'ok' : 'danger'}`}>
                      {c.direction === 'income' ? 'Прихід' : 'Витрата'}
                    </span>
                  </td>
                  <td className="num">{c.count}</td>
                  <td className="num" style={{ fontWeight: 700 }}>{money(c.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <SetupView accounts={accounts} categories={data?.categories || []} onChanged={load} post={post} />
      )}

      {modal && (
        <FinanceModal
          modal={modal}
          accounts={accounts}
          categories={data?.categories || []}
          barbers={barbers}
          onClose={() => setModal(null)}
          post={post}
        />
      )}
    </div>
  );
}

function SetupView({
  accounts, categories, onChanged, post,
}: { accounts: any[]; categories: any[]; onChanged: () => void; post: (b: any) => Promise<any> }) {
  const [accName, setAccName] = useState('');
  const [accKind, setAccKind] = useState('cash');
  const [catName, setCatName] = useState('');
  const [catDir, setCatDir] = useState('expense');

  const removeCategory = async (id: number) => {
    if (!confirm('Видалити статтю?')) return;
    const res = await fetch(`/api/admin/finance?categoryId=${id}`, { method: 'DELETE' });
    if (!res.ok) {
      const json = await res.json().catch(() => ({}));
      alert(json.error || 'Не вдалося видалити');
      return;
    }
    onChanged();
  };

  return (
    <div style={{ display: 'grid', gap: 18 }}>
      <div className="card">
        <div className="card-title">Каси та рахунки</div>
        <p className="card-hint" style={{ marginBottom: 14 }}>
          Готівка, термінал, банківський рахунок. Каса за замовчуванням — та, куди падає оплата,
          якщо при проведенні візиту не обрали іншу.
        </p>
        <div className="table-wrap" style={{ marginBottom: 14 }}>
          <table className="data" style={{ minWidth: 480 }}>
            <thead><tr><th>Назва</th><th>Тип</th><th>Залишок</th><th /></tr></thead>
            <tbody>
              {accounts.map((a) => (
                <tr key={a.id}>
                  <td style={{ fontWeight: 600 }}>
                    {a.name} {a.isDefault && <span className="badge accent">за замовчуванням</span>}
                  </td>
                  <td>{KIND_LABEL[a.kind] || a.kind}</td>
                  <td className="num">{money(a.balance)}</td>
                  <td>
                    {!a.isDefault && (
                      <button
                        className="mini-btn"
                        onClick={() => post({ action: 'account', id: a.id, name: a.name, kind: a.kind, isDefault: true })}
                      >
                        Зробити основною
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="form-row">
          <div className="form-field">
            <label>Назва нового рахунку</label>
            <input className="field" value={accName} onChange={(e) => setAccName(e.target.value)} />
          </div>
          <div className="form-field">
            <label>Тип</label>
            <select className="field" value={accKind} onChange={(e) => setAccKind(e.target.value)}>
              <option value="cash">Готівка</option>
              <option value="card">Термінал</option>
              <option value="bank">Банк</option>
            </select>
          </div>
          <div className="form-field">
            <label>&nbsp;</label>
            <button
              className="mini-btn active"
              disabled={!accName.trim()}
              onClick={async () => {
                await post({ action: 'account', name: accName, kind: accKind });
                setAccName('');
              }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <IconPlus size={14} /> Додати
              </span>
            </button>
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-title">Статті доходів і витрат</div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '14px 0' }}>
          {categories.map((c) => (
            <span key={c.id} className={`tag ${c.direction === 'income' ? '' : ''}`}>
              {c.name}
              {!c.systemKey && (
                <button onClick={() => removeCategory(c.id)} aria-label="Видалити">
                  <IconClose size={12} />
                </button>
              )}
            </span>
          ))}
        </div>
        <div className="form-row">
          <div className="form-field">
            <label>Назва статті</label>
            <input className="field" value={catName} onChange={(e) => setCatName(e.target.value)} />
          </div>
          <div className="form-field">
            <label>Напрям</label>
            <select className="field" value={catDir} onChange={(e) => setCatDir(e.target.value)}>
              <option value="expense">Витрата</option>
              <option value="income">Прихід</option>
            </select>
          </div>
          <div className="form-field">
            <label>&nbsp;</label>
            <button
              className="mini-btn active"
              disabled={!catName.trim()}
              onClick={async () => {
                await post({ action: 'category', name: catName, direction: catDir });
                setCatName('');
              }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <IconPlus size={14} /> Додати
              </span>
            </button>
          </div>
        </div>
        <p className="card-hint">
          Системні статті (послуги, зарплата, інкасація) видалити не можна — на них зав'язані
          автоматичні операції.
        </p>
      </div>
    </div>
  );
}

function FinanceModal({
  modal, accounts, categories, barbers, onClose, post,
}: {
  modal: { type: string; payload?: any };
  accounts: any[];
  categories: any[];
  barbers: any[];
  onClose: () => void;
  post: (b: any) => Promise<any>;
}) {
  const today = new Date().toISOString().slice(0, 10);
  const [form, setForm] = useState<any>({
    accountId: accounts[0]?.id ?? '',
    fromId: accounts[0]?.id ?? '',
    toId: accounts[1]?.id ?? '',
    direction: 'expense',
    categoryId: '',
    amount: '',
    note: '',
    date: today,
    barberId: '',
    openingAmount: '',
    countedAmount: '',
  });
  const [saving, setSaving] = useState(false);

  const run = async (body: any) => {
    setSaving(true);
    await post(body);
    setSaving(false);
  };

  const filteredCategories = categories.filter((c) => c.direction === form.direction);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
          <div>
            <div className="modal-title">
              {modal.type === 'transaction' && 'Операція по касі'}
              {modal.type === 'transfer' && 'Інкасація або переказ'}
              {modal.type === 'open_shift' && `Відкрити зміну: ${modal.payload?.name}`}
              {modal.type === 'close_shift' && `Закрити зміну: ${modal.payload?.name}`}
            </div>
            <div className="modal-sub">
              {modal.type === 'close_shift'
                ? 'Порахуйте гроші в скриньці та введіть фактичну суму'
                : 'Рух грошей одразу змінює залишок каси'}
            </div>
          </div>
          <button className="mini-btn" onClick={onClose}><IconClose size={14} /></button>
        </div>

        {modal.type === 'transaction' && (
          <>
            <div className="form-field" style={{ marginBottom: 14 }}>
              <label>Напрям</label>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  className={`mini-btn ${form.direction === 'income' ? 'active' : ''}`}
                  onClick={() => setForm({ ...form, direction: 'income', categoryId: '' })}
                >
                  Прихід
                </button>
                <button
                  className={`mini-btn ${form.direction === 'expense' ? 'active' : ''}`}
                  onClick={() => setForm({ ...form, direction: 'expense', categoryId: '' })}
                >
                  Витрата
                </button>
              </div>
            </div>
            <div className="form-row">
              <div className="form-field">
                <label>Каса</label>
                <select className="field" value={form.accountId} onChange={(e) => setForm({ ...form, accountId: e.target.value })}>
                  {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
              </div>
              <div className="form-field">
                <label>Стаття</label>
                <select className="field" value={form.categoryId} onChange={(e) => setForm({ ...form, categoryId: e.target.value })}>
                  <option value="">Без статті</option>
                  {filteredCategories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </div>
              <div className="form-field">
                <label>Сума, грн</label>
                <input className="field" type="number" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
              </div>
              <div className="form-field">
                <label>Дата</label>
                <input className="field" type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
              </div>
              <div className="form-field">
                <label>Майстер (необовʼязково)</label>
                <select className="field" value={form.barberId} onChange={(e) => setForm({ ...form, barberId: e.target.value })}>
                  <option value="">—</option>
                  {barbers.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </select>
              </div>
            </div>
            <div className="form-field" style={{ marginBottom: 18 }}>
              <label>Коментар</label>
              <input className="field" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
            </div>
            <button
              className="btn-primary"
              disabled={saving || !form.amount || !form.accountId}
              onClick={() => run({ action: 'transaction', ...form })}
            >
              {saving ? 'Збереження…' : 'Записати операцію'}
            </button>
          </>
        )}

        {modal.type === 'transfer' && (
          <>
            <div className="form-row">
              <div className="form-field">
                <label>Звідки</label>
                <select className="field" value={form.fromId} onChange={(e) => setForm({ ...form, fromId: e.target.value })}>
                  {accounts.map((a) => <option key={a.id} value={a.id}>{a.name} ({money(a.balance)})</option>)}
                </select>
              </div>
              <div className="form-field">
                <label>Куди</label>
                <select className="field" value={form.toId} onChange={(e) => setForm({ ...form, toId: e.target.value })}>
                  {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
              </div>
              <div className="form-field">
                <label>Сума, грн</label>
                <input className="field" type="number" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
              </div>
            </div>
            <div className="form-field" style={{ marginBottom: 18 }}>
              <label>Коментар</label>
              <input className="field" placeholder="Інкасація за 6 вересня" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
            </div>
            <button
              className="btn-primary"
              disabled={saving || !form.amount || form.fromId === form.toId}
              onClick={() => run({ action: 'transfer', ...form })}
            >
              {saving ? 'Переказ…' : 'Переказати'}
            </button>
          </>
        )}

        {modal.type === 'open_shift' && (
          <>
            <div className="form-field" style={{ marginBottom: 18 }}>
              <label>Скільки грошей у скриньці на початок, грн</label>
              <input
                className="field"
                type="number"
                value={form.openingAmount}
                onChange={(e) => setForm({ ...form, openingAmount: e.target.value })}
              />
            </div>
            <button
              className="btn-primary"
              disabled={saving}
              onClick={() => run({ action: 'open_shift', accountId: modal.payload.id, openingAmount: form.openingAmount || 0 })}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, justifyContent: 'center' }}>
                <IconCheck size={15} /> {saving ? 'Відкриваємо…' : 'Відкрити зміну'}
              </span>
            </button>
          </>
        )}

        {modal.type === 'close_shift' && (
          <>
            <div className="card" style={{ marginBottom: 16 }}>
              <div className="card-hint" style={{ display: 'flex', gap: 8 }}>
                <IconAlert size={14} />
                <span>
                  Поточний залишок рахунку: {money(modal.payload?.balance ?? 0)}.
                  Очікувану суму по зміні система порахує сама як «сума на початок плюс рухи за
                  зміну» — введіть, скільки нарахували фактично, і різниця збережеться в історії.
                </span>
              </div>
            </div>
            <div className="form-field" style={{ marginBottom: 14 }}>
              <label>Фактично в касі, грн</label>
              <input
                className="field"
                type="number"
                value={form.countedAmount}
                onChange={(e) => setForm({ ...form, countedAmount: e.target.value })}
              />
            </div>
            <div className="form-field" style={{ marginBottom: 18 }}>
              <label>Коментар</label>
              <input className="field" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
            </div>
            <button
              className="btn-primary"
              disabled={saving || form.countedAmount === ''}
              onClick={() =>
                run({
                  action: 'close_shift',
                  shiftId: modal.payload.openShiftId,
                  countedAmount: form.countedAmount,
                  note: form.note,
                })
              }
            >
              {saving ? 'Закриваємо…' : 'Закрити зміну'}
            </button>
          </>
        )}
      </div>
    </div>
  );
}

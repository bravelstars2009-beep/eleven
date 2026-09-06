"use client";
import { useCallback, useEffect, useState } from 'react';
import { IconRefresh, IconAlert, IconDownload, IconPlus, IconTrash, IconClose, IconCheck, IconCoins } from '@/components/Icons';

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

const KINDS: { id: string; label: string; hint: string }[] = [
  { id: 'bonus', label: 'Премія', hint: 'Додається до нарахованого' },
  { id: 'fine', label: 'Штраф', hint: 'Віднімається від нарахованого' },
  { id: 'advance', label: 'Аванс', hint: 'Гроші вже видані — зменшує залишок' },
  { id: 'payout', label: 'Виплата', hint: 'Остаточний розрахунок за період' },
];

const KIND_LABEL: Record<string, { text: string; cls: string }> = {
  bonus: { text: 'Премія', cls: 'ok' },
  fine: { text: 'Штраф', cls: 'danger' },
  advance: { text: 'Аванс', cls: 'warn' },
  payout: { text: 'Виплата', cls: 'info' },
};

export function PayrollTab({ barbers, branch = 'all' }: { barbers: any[]; branch?: string }) {
  const range = monthRange();
  const [from, setFrom] = useState(range.from);
  const [to, setTo] = useState(range.to);
  const [barberId, setBarberId] = useState('all');
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [showDetails, setShowDetails] = useState(false);
  const [entryFor, setEntryFor] = useState<any | null>(null);
  const [bulkOpen, setBulkOpen] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(
        `/api/admin/payroll?from=${from}&to=${to}&barberId=${barberId}&branchId=${branch}`
      );
      setData(await res.json());
    } finally {
      setLoading(false);
    }
  }, [from, to, barberId, branch]);

  useEffect(() => {
    load();
  }, [load]);

  const removeEntry = async (id: number) => {
    if (!confirm('Видалити операцію?')) return;
    await fetch(`/api/admin/payroll?id=${id}`, { method: 'DELETE' });
    load();
  };

  const exportCsv = () => {
    if (!data?.barbers?.length) return;
    const header = ['Майстер', 'Грейд', 'Оклад за період', 'Відсоток з візитів', 'Відсоток з товару', 'Премії', 'Штрафи', 'Нараховано', 'Видано', 'До видачі'];
    const rows = data.barbers.map((b: any) => [
      b.barberName, b.gradeLabel, b.fixedSalary, b.commission, b.goodsCommission, b.bonuses, b.fines, b.accrued, b.paidOut, b.toPay,
    ]);
    const csv = [header, ...rows]
      .map((r) => r.map((c: any) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(';'))
      .join('\n');
    const url = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8;' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `zarplata_${from}_${to}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const totals = data?.totals || {
    visits: 0, revenue: 0, materialCost: 0, fixedSalary: 0,
    commission: 0, goodsRevenue: 0, goodsCost: 0, goodsCommission: 0,
    bonuses: 0, fines: 0, accrued: 0, paidOut: 0, toPay: 0, salon: 0,
  };

  return (
    <div>
      <div className="card" style={{ marginBottom: 20 }}>
        <div className="card-title">Як рахується зарплата</div>
        <p className="card-hint">
          Нічого вводити вручну щомісяця не треба — сума збирається сама з проведених візитів.
          Оклад і відсоток задаються один раз у вкладці «Майстри», а тут лишається тільки додати
          премію, штраф чи аванс, якщо вони були.
        </p>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 14 }}>
          <span className="chip">Оклад за період</span>
          <span className="chip">+ відсоток з візитів</span>
          <span className="chip">+ відсоток з проданого товару</span>
          <span className="chip">+ премії</span>
          <span className="chip">− штрафи</span>
          <span className="chip accent">= нараховано</span>
          <span className="chip">− аванси та виплати</span>
          <span className="chip accent">= до видачі</span>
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
        <div className="form-field" style={{ flex: '1 1 200px' }}>
          <label>Майстер</label>
          <select className="field" value={barberId} onChange={(e) => setBarberId(e.target.value)}>
            <option value="all">Усі майстри</option>
            {barbers.map((b) => (
              <option key={b.id} value={b.id}>{b.name}</option>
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
        <button
          className="mini-btn"
          onClick={() => setEntryFor({ barberId: barbers[0]?.id ?? '', kind: 'bonus', amount: '', note: '', date: to })}
          style={{ alignSelf: 'flex-end', height: 40 }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <IconPlus size={14} /> Премія / штраф / аванс
          </span>
        </button>
        <button
          className="mini-btn active"
          onClick={() => setBulkOpen(true)}
          disabled={!data?.barbers?.some((b: any) => b.toPay > 0)}
          style={{ alignSelf: 'flex-end', height: 40 }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <IconCheck size={14} /> Виплатити всім
          </span>
        </button>
      </div>

      {data?.pendingClosure > 0 && (
        <div className="card" style={{ borderColor: 'var(--warn)', marginBottom: 20 }}>
          <div className="card-title" style={{ color: 'var(--warn)' }}>
            <IconAlert size={16} /> {data.pendingClosure} візит(ів) не закрито
          </div>
          <p className="card-hint">
            Відсоток нараховується лише за візитами зі статусом «Виконано». Проведіть минулі записи
            в журналі кнопкою «Провести» — суми оновляться самі.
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
          <div className="stat-label">Нараховано майстрам</div>
          <div className="stat-value accent">{money(totals.accrued)}</div>
          <div className="stat-note">
            оклад {money(totals.fixedSalary)} + відсоток {money(totals.commission)}
            {totals.goodsCommission > 0 && ` + товар ${money(totals.goodsCommission)}`}
          </div>
        </div>
        <div className="stat">
          <div className="stat-label">До видачі</div>
          <div className="stat-value ok">{money(totals.toPay)}</div>
          <div className="stat-note">вже видано {money(totals.paidOut)}</div>
        </div>
        <div className="stat">
          <div className="stat-label">Лишається салону</div>
          <div className={`stat-value ${totals.salon < 0 ? 'danger' : ''}`}>{money(totals.salon)}</div>
          <div className="stat-note">виручка − матеріали − нараховано</div>
        </div>
      </div>

      {loading && !data ? (
        <div className="empty-state">Рахуємо…</div>
      ) : !data?.barbers?.length ? (
        <div className="empty-state">
          За обраний період немає ні виконаних візитів, ні окладів, ні ручних операцій.
          <br />
          Проведіть візити в журналі або задайте оклад у вкладці «Майстри».
        </div>
      ) : (
        <>
          <div className="table-wrap" style={{ marginBottom: 20 }}>
            <table className="data" style={{ minWidth: 1080 }}>
              <thead>
                <tr>
                  <th>Майстер</th>
                  <th>Візити</th>
                  <th>Оклад</th>
                  <th>Відсоток</th>
                  <th>З товару</th>
                  <th>Премії</th>
                  <th>Штрафи</th>
                  <th>Нараховано</th>
                  <th>Видано</th>
                  <th>До видачі</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {data.barbers.map((b: any) => (
                  <tr key={b.barberId}>
                    <td>
                      <div style={{ fontWeight: 600 }}>{b.barberName}</div>
                      <div className="cell-sub">
                        {b.gradeLabel} · {b.rate}%
                        {b.deductMaterials ? ' після матеріалів' : ' від повного чека'}
                      </div>
                    </td>
                    <td className="num">{b.visits}</td>
                    <td className="num">
                      {b.fixedSalary ? money(b.fixedSalary) : '—'}
                      {b.fixedSalaryMonthly > 0 && (
                        <div className="cell-sub">{money(b.fixedSalaryMonthly)} / міс</div>
                      )}
                    </td>
                    <td className="num">{money(b.commission)}</td>
                    <td className="num">
                      {b.goodsCommission ? money(b.goodsCommission) : '—'}
                      {b.goodsCommission > 0 && (
                        <div className="cell-sub">
                          {b.goodsSales} прод. на {money(b.goodsRevenue)}
                        </div>
                      )}
                    </td>
                    <td className="num" style={{ color: b.bonuses ? 'var(--ok)' : undefined }}>
                      {b.bonuses ? `+ ${money(b.bonuses)}` : '—'}
                    </td>
                    <td className="num" style={{ color: b.fines ? 'var(--danger)' : undefined }}>
                      {b.fines ? `− ${money(b.fines)}` : '—'}
                    </td>
                    <td className="num" style={{ fontWeight: 700 }}>{money(b.accrued)}</td>
                    <td className="num">{b.paidOut ? money(b.paidOut) : '—'}</td>
                    <td className="num" style={{ fontWeight: 700, color: 'var(--accent-strong)' }}>
                      {money(b.toPay)}
                    </td>
                    <td>
                      <button
                        className="mini-btn ok"
                        onClick={() =>
                          setEntryFor({
                            barberId: b.barberId,
                            kind: 'payout',
                            amount: String(b.toPay > 0 ? b.toPay : ''),
                            note: `Розрахунок за ${from} — ${to}`,
                            date: to,
                          })
                        }
                      >
                        Виплатити
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {data.manualEntries?.length > 0 && (
            <div className="card" style={{ marginBottom: 20 }}>
              <div className="card-title">Премії, штрафи та виплати за період</div>
              <div className="table-wrap" style={{ marginTop: 12 }}>
                <table className="data" style={{ minWidth: 620 }}>
                  <thead>
                    <tr>
                      <th>Дата</th>
                      <th>Майстер</th>
                      <th>Тип</th>
                      <th>Сума</th>
                      <th>Коментар</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {data.manualEntries.map((e: any) => {
                      const kind = KIND_LABEL[e.kind] || KIND_LABEL.bonus;
                      const barber = barbers.find((b) => String(b.id) === String(e.barberId));
                      return (
                        <tr key={e.id}>
                          <td className="num">{e.date}</td>
                          <td>{barber?.name || `ID ${e.barberId}`}</td>
                          <td>
                            <span className={`badge ${kind.cls}`}>{kind.text}</span>
                          </td>
                          <td className="num">{money(e.amount)}</td>
                          <td style={{ whiteSpace: 'normal' }}>{e.note || '—'}</td>
                          <td>
                            <button className="mini-btn danger" onClick={() => removeEntry(e.id)}>
                              <IconTrash size={13} />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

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
                    <th>Відсоток</th>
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

      <RecurringCard barbers={barbers} rules={data?.recurring || []} onChanged={load} />

      {entryFor && (
        <EntryModal
          draft={entryFor}
          barbers={barbers}
          onClose={() => setEntryFor(null)}
          onSaved={() => {
            setEntryFor(null);
            load();
          }}
        />
      )}

      {bulkOpen && (
        <BulkPayoutModal
          barbers={data?.barbers || []}
          period={`${from} — ${to}`}
          onClose={() => setBulkOpen(false)}
          onDone={() => {
            setBulkOpen(false);
            load();
          }}
        />
      )}
    </div>
  );
}

/**
 * Виплата одразу кільком майстрам. Суми вже пораховані — лишається зняти
 * галочку з тих, кому сьогодні не видаємо, і підтвердити.
 */
function BulkPayoutModal({
  barbers,
  period,
  onClose,
  onDone,
}: {
  barbers: any[];
  period: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const owing = barbers.filter((b) => b.toPay > 0);
  const [checked, setChecked] = useState<Record<string, boolean>>(
    Object.fromEntries(owing.map((b) => [b.barberId, true]))
  );
  const [accounts, setAccounts] = useState<any[]>([]);
  const [accountId, setAccountId] = useState('');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    fetch('/api/admin/finance')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!d?.accounts?.length) return;
        setAccounts(d.accounts);
        const preferred = d.accounts.find((a: any) => a.isDefault) || d.accounts[0];
        setAccountId(String(preferred.id));
      })
      .catch(() => {});
  }, []);

  const selected = owing.filter((b) => checked[b.barberId]);
  const total = selected.reduce((s, b) => s + b.toPay, 0);

  const submit = async () => {
    setSaving(true);
    const res = await fetch('/api/admin/payroll', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'bulk_payout',
        accountId: accountId || null,
        date,
        note: `Розрахунок за ${period}`,
        payouts: selected.map((b) => ({ barberId: b.barberId, amount: b.toPay })),
      }),
    });
    const json = await res.json().catch(() => ({}));
    setSaving(false);
    if (!res.ok) {
      alert(json.error || 'Не вдалося виплатити');
      return;
    }
    alert(`Виплачено ${json.paid} майстр(ам) на суму ${money(json.total)}.`);
    onDone();
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
          <div>
            <div className="modal-title">Виплата за період</div>
            <div className="modal-sub">{period}</div>
          </div>
          <button className="mini-btn" onClick={onClose}><IconClose size={14} /></button>
        </div>

        {owing.length === 0 ? (
          <div className="empty-state">Нікому виплачувати — усі розрахунки закриті.</div>
        ) : (
          <>
            <div style={{ display: 'grid', gap: 8, marginBottom: 16 }}>
              {owing.map((b) => (
                <label className="option-row" key={b.barberId}>
                  <input
                    type="checkbox"
                    checked={!!checked[b.barberId]}
                    onChange={(e) => setChecked({ ...checked, [b.barberId]: e.target.checked })}
                  />
                  <div style={{ flex: 1 }}>
                    <div className="option-title">{b.barberName}</div>
                    <div className="option-hint">
                      нараховано {money(b.accrued)} · вже видано {money(b.paidOut)}
                    </div>
                  </div>
                  <div style={{ fontWeight: 700, color: 'var(--accent-strong)', fontVariantNumeric: 'tabular-nums' }}>
                    {money(b.toPay)}
                  </div>
                </label>
              ))}
            </div>

            <div className="form-row">
              {accounts.length > 0 && (
                <div className="form-field">
                  <label>З якої каси</label>
                  <select className="field" value={accountId} onChange={(e) => setAccountId(e.target.value)}>
                    {accounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name} — залишок {money(a.balance)}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <div className="form-field">
                <label>Дата виплати</label>
                <input className="field" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
              </div>
            </div>

            <div className="card" style={{ marginBottom: 18 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 15 }}>
                <span style={{ color: 'var(--ink-soft)' }}>Разом до видачі ({selected.length})</span>
                <span style={{ fontWeight: 700, color: 'var(--accent-strong)' }}>{money(total)}</span>
              </div>
            </div>

            <button className="btn-primary" onClick={submit} disabled={saving || selected.length === 0}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, justifyContent: 'center' }}>
                <IconCheck size={15} />
                {saving ? 'Виплачуємо…' : `Виплатити ${money(total)}`}
              </span>
            </button>
            <p className="card-hint" style={{ marginTop: 12, textAlign: 'center' }}>
              Сума спишеться з каси по статті «Зарплата». Переконайтесь, що гроші фактично видані.
            </p>
          </>
        )}
      </div>
    </div>
  );
}

/** Постійні утримання та надбавки — нараховуються самі раз на місяць. */
function RecurringCard({
  barbers,
  rules,
  onChanged,
}: {
  barbers: any[];
  rules: any[];
  onChanged: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ barberId: '', kind: 'fine', amount: '', note: '' });
  const [saving, setSaving] = useState(false);

  const save = async () => {
    setSaving(true);
    const res = await fetch('/api/admin/payroll', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'recurring', ...form }),
    });
    setSaving(false);
    if (!res.ok) {
      const j = await res.json().catch(() => ({}));
      alert(j.error || 'Не вдалося зберегти');
      return;
    }
    setForm({ barberId: '', kind: 'fine', amount: '', note: '' });
    setOpen(false);
    onChanged();
  };

  const remove = async (id: number) => {
    if (!confirm('Прибрати постійне нарахування?')) return;
    await fetch(`/api/admin/payroll?recurringId=${id}`, { method: 'DELETE' });
    onChanged();
  };

  return (
    <div className="card" style={{ marginTop: 20 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
        <div>
          <div className="card-title">
            <IconCoins size={16} /> Постійні утримання та надбавки
          </div>
          <p className="card-hint">
            Оренда крісла, форма, доплата за стаж. Нараховуються автоматично першого числа кожного
            місяця. Це нарахування, а не видача грошей — касу вони не чіпають.
          </p>
        </div>
        <button className="mini-btn" onClick={() => setOpen((v) => !v)}>
          {open ? 'Згорнути' : 'Додати'}
        </button>
      </div>

      {open && (
        <div style={{ marginTop: 16 }}>
          <div className="form-row">
            <div className="form-field">
              <label>Майстер</label>
              <select
                className="field"
                value={form.barberId}
                onChange={(e) => setForm({ ...form, barberId: e.target.value })}
              >
                <option value="">Оберіть</option>
                {barbers.map((b) => (
                  <option key={b.id} value={b.id}>{b.name}</option>
                ))}
              </select>
            </div>
            <div className="form-field">
              <label>Тип</label>
              <select className="field" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>
                <option value="fine">Утримання</option>
                <option value="bonus">Надбавка</option>
              </select>
            </div>
            <div className="form-field">
              <label>Сума за місяць, грн</label>
              <input
                className="field"
                type="number"
                value={form.amount}
                onChange={(e) => setForm({ ...form, amount: e.target.value })}
              />
            </div>
            <div className="form-field">
              <label>Назва</label>
              <input
                className="field"
                placeholder="Оренда крісла"
                value={form.note}
                onChange={(e) => setForm({ ...form, note: e.target.value })}
              />
            </div>
          </div>
          <button
            className="mini-btn active"
            onClick={save}
            disabled={saving || !form.barberId || !Number(form.amount)}
          >
            {saving ? 'Збереження…' : 'Зберегти'}
          </button>
        </div>
      )}

      {rules.length > 0 && (
        <div style={{ display: 'grid', gap: 8, marginTop: 16 }}>
          {rules.map((r) => (
            <div
              key={r.id}
              style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 12px', border: '1px solid var(--line)', borderRadius: 'var(--radius-sm)' }}
            >
              <span className={`badge ${r.kind === 'fine' ? 'danger' : 'ok'}`}>
                {r.kind === 'fine' ? 'Утримання' : 'Надбавка'}
              </span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 600, fontSize: 14 }}>{r.note || 'Без назви'}</div>
                <div className="cell-sub">{r.barberName || `ID ${r.barberId}`}</div>
              </div>
              <div style={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                {r.kind === 'fine' ? '−' : '+'} {money(r.amount)}
              </div>
              <button className="mini-btn danger" onClick={() => remove(r.id)}>
                <IconTrash size={13} />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function EntryModal({
  draft,
  barbers,
  onClose,
  onSaved,
}: {
  draft: any;
  barbers: any[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [form, setForm] = useState(draft);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [accounts, setAccounts] = useState<any[]>([]);

  // Аванс і виплата — реальні гроші, тому їх треба провести через касу
  const movesCash = form.kind === 'advance' || form.kind === 'payout';

  useEffect(() => {
    fetch('/api/admin/finance')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!d?.accounts?.length) return;
        setAccounts(d.accounts);
        const preferred = d.accounts.find((a: any) => a.isDefault) || d.accounts[0];
        setForm((f: any) => ({ ...f, accountId: String(preferred.id) }));
      })
      .catch(() => {});
  }, []);

  const save = async () => {
    setSaving(true);
    setError('');
    const res = await fetch('/api/admin/payroll', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(form),
    });
    setSaving(false);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error || 'Не вдалося зберегти');
      return;
    }
    onSaved();
  };

  const kind = KINDS.find((k) => k.id === form.kind);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
          <div>
            <div className="modal-title">Операція по зарплаті</div>
            <div className="modal-sub">Премія, штраф, аванс або остаточний розрахунок</div>
          </div>
          <button className="mini-btn" onClick={onClose}>
            <IconClose size={14} />
          </button>
        </div>

        {error && <div className="message error">{error}</div>}

        <div className="form-field" style={{ marginBottom: 14 }}>
          <label>Тип операції</label>
          {KINDS.map((k) => (
            <label className="option-row" key={k.id}>
              <input
                type="radio"
                name="entryKind"
                checked={form.kind === k.id}
                onChange={() => setForm({ ...form, kind: k.id })}
              />
              <div>
                <div className="option-title">{k.label}</div>
                <div className="option-hint">{k.hint}</div>
              </div>
            </label>
          ))}
        </div>

        <div className="form-row">
          <div className="form-field">
            <label>Майстер</label>
            <select
              className="field"
              value={form.barberId}
              onChange={(e) => setForm({ ...form, barberId: e.target.value })}
            >
              <option value="">Оберіть</option>
              {barbers.map((b) => (
                <option key={b.id} value={b.id}>{b.name}</option>
              ))}
            </select>
          </div>
          <div className="form-field">
            <label>Дата</label>
            <input
              className="field"
              type="date"
              value={form.date}
              onChange={(e) => setForm({ ...form, date: e.target.value })}
            />
          </div>
          <div className="form-field">
            <label>Сума, грн</label>
            <input
              className="field"
              type="number"
              step="1"
              value={form.amount}
              onChange={(e) => setForm({ ...form, amount: e.target.value })}
            />
          </div>
        </div>

        {movesCash && accounts.length > 0 && (
          <div className="form-field" style={{ marginBottom: 14 }}>
            <label>З якої каси видали</label>
            <select
              className="field"
              value={form.accountId || ''}
              onChange={(e) => setForm({ ...form, accountId: e.target.value })}
            >
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} — залишок {money(a.balance)}
                </option>
              ))}
            </select>
            <p className="card-hint" style={{ marginTop: 8 }}>
              Сума одразу спишеться з каси по статті «Зарплата». Премія і штраф касу не чіпають —
              вони лише міняють нарахування.
            </p>
          </div>
        )}

        <div className="form-field" style={{ marginBottom: 18 }}>
          <label>Коментар</label>
          <input
            className="field"
            placeholder={kind?.id === 'fine' ? 'Напр.: запізнення на 40 хвилин' : 'Напр.: план перевиконано'}
            value={form.note}
            onChange={(e) => setForm({ ...form, note: e.target.value })}
          />
        </div>

        <button
          className="btn-primary"
          onClick={save}
          disabled={saving || !form.barberId || !form.date || !Number(form.amount)}
        >
          {saving ? 'Збереження…' : 'Зберегти операцію'}
        </button>
      </div>
    </div>
  );
}

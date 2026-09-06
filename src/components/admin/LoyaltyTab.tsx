"use client";
import { useCallback, useEffect, useState } from 'react';
import { IconPlus, IconTrash, IconClose, IconRefresh, IconCheck } from '@/components/Icons';

function money(n: number) {
  return `${Number(n || 0).toLocaleString('uk-UA', { maximumFractionDigits: 2 })} грн`;
}

const STATUS: Record<string, { text: string; cls: string }> = {
  active: { text: 'Діє', cls: 'ok' },
  used: { text: 'Використано', cls: 'muted' },
  expired: { text: 'Прострочено', cls: 'warn' },
  cancelled: { text: 'Скасовано', cls: 'danger' },
};

type View = 'overview' | 'certificates' | 'abonements' | 'tiers';

/**
 * Лояльність: депозит, сертифікати, абонементи й накопичувальні знижки.
 * Гроші зараховуються в касу в момент продажу — при візиті вони лише списуються.
 */
export function LoyaltyTab({ services }: { services: any[] }) {
  const [view, setView] = useState<View>('overview');
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [modal, setModal] = useState<null | { kind: string; payload?: any }>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/admin/loyalty');
      setData(await res.json());
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const remove = async (query: string, confirmText: string) => {
    if (!confirm(confirmText)) return;
    await fetch(`/api/admin/loyalty?${query}`, { method: 'DELETE' });
    load();
  };

  const totals = data?.totals || {
    depositHeld: 0, certificatesActive: 0, certificatesHeld: 0, abonementsActive: 0, visitsOwed: 0,
  };

  return (
    <div>
      <div className="card" style={{ marginBottom: 20 }}>
        <div className="card-title">Як це працює</div>
        <p className="card-hint">
          Клієнт платить наперед — гроші одразу заходять у касу за статтею «Абонементи, сертифікати,
          депозит». Коли він приходить, адміністратор у вікні проведення обирає, чим оплачено, і сума
          списується з депозиту, сертифіката чи абонемента. Другий раз у виручку вона не потрапляє.
        </p>
      </div>

      <div className="admin-tabs">
        {([
          ['overview', 'Огляд і депозити'],
          ['certificates', 'Сертифікати'],
          ['abonements', 'Абонементи'],
          ['tiers', 'Накопичувальні знижки'],
        ] as [View, string][]).map(([id, label]) => (
          <button
            key={id}
            className={`admin-tab ${view === id ? 'active' : ''}`}
            onClick={() => setView(id)}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="toolbar">
        <button className="btn-outline" onClick={load}>
          <IconRefresh size={14} /> Оновити
        </button>
        <button className="btn-outline" onClick={() => setModal({ kind: 'topup' })}>
          <IconPlus size={14} /> Поповнити депозит
        </button>
        <button className="btn-outline" onClick={() => setModal({ kind: 'certificate' })}>
          <IconPlus size={14} /> Продати сертифікат
        </button>
        <button
          className="btn-outline"
          onClick={() => setModal({ kind: 'sell_abonement' })}
          disabled={!data?.plans?.length}
        >
          <IconPlus size={14} /> Продати абонемент
        </button>
      </div>

      <div className="stat-grid" style={{ marginBottom: 22 }}>
        <div className="stat">
          <div className="stat-label">Депозити клієнтів</div>
          <div className="stat-value accent">{money(totals.depositHeld)}</div>
          <div className="stat-note">гроші вже в касі, послуга ще ні</div>
        </div>
        <div className="stat">
          <div className="stat-label">Сертифікати в обігу</div>
          <div className="stat-value">{money(totals.certificatesHeld)}</div>
          <div className="stat-note">{totals.certificatesActive} активних</div>
        </div>
        <div className="stat">
          <div className="stat-label">Абонементи</div>
          <div className="stat-value">{totals.abonementsActive}</div>
          <div className="stat-note">{totals.visitsOwed} візитів наперед оплачено</div>
        </div>
        <div className="stat">
          <div className="stat-label">Зобовʼязання салону</div>
          <div className="stat-value">{money(totals.depositHeld + totals.certificatesHeld)}</div>
          <div className="stat-note">скільки послуг ще треба надати</div>
        </div>
      </div>

      {loading && !data ? (
        <div className="empty-state">Завантаження…</div>
      ) : view === 'overview' ? (
        <DepositsView deposits={data?.deposits || []} onTopUp={(d: any) => setModal({ kind: 'topup', payload: d })} />
      ) : view === 'certificates' ? (
        <CertificatesView
          rows={data?.certificates || []}
          onCancel={(id: number) =>
            remove(`certId=${id}`, 'Скасувати сертифікат? Ним більше не можна буде оплатити.')
          }
        />
      ) : view === 'abonements' ? (
        <AbonementsView
          plans={data?.plans || []}
          issued={data?.abonements || []}
          onEditPlan={(p: any) => setModal({ kind: 'plan', payload: p })}
          onNewPlan={() => setModal({ kind: 'plan' })}
          onArchivePlan={(id: number) =>
            remove(`planId=${id}`, 'Прибрати шаблон? Продані абонементи продовжать діяти.')
          }
          onCancel={(id: number) => remove(`abonementId=${id}`, 'Скасувати абонемент клієнта?')}
        />
      ) : (
        <TiersView
          tiers={data?.tiers || []}
          onEdit={(t: any) => setModal({ kind: 'tier', payload: t })}
          onNew={() => setModal({ kind: 'tier' })}
          onRemove={(id: number) => remove(`tierId=${id}`, 'Видалити рівень знижки?')}
        />
      )}

      {modal && (
        <LoyaltyModal
          kind={modal.kind}
          payload={modal.payload}
          plans={data?.plans || []}
          accounts={data?.accounts || []}
          services={services}
          onClose={() => setModal(null)}
          onSaved={() => {
            setModal(null);
            load();
          }}
        />
      )}
    </div>
  );
}

function DepositsView({ deposits, onTopUp }: { deposits: any[]; onTopUp: (d: any) => void }) {
  if (!deposits.length) {
    return (
      <div className="empty-state">
        Поки що ніхто не тримає депозит. Кнопка «Поповнити депозит» кладе гроші на особистий рахунок
        клієнта — далі ними можна платити за візити.
      </div>
    );
  }

  return (
    <div className="table-wrap">
      <table className="data">
        <thead>
          <tr>
            <th>Клієнт</th>
            <th>Пошта</th>
            <th className="num">Залишок</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {deposits.map((d) => (
            <tr key={d.email}>
              <td style={{ fontWeight: 600 }}>{d.name || '—'}</td>
              <td>{d.email}</td>
              <td className="num" style={{ fontWeight: 700, color: 'var(--accent-strong)' }}>
                {money(d.balance)}
              </td>
              <td>
                <button className="mini-btn" onClick={() => onTopUp(d)}>
                  Поповнити
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function CertificatesView({ rows, onCancel }: { rows: any[]; onCancel: (id: number) => void }) {
  if (!rows.length) {
    return (
      <div className="empty-state">
        Сертифікатів ще не продавали. Натисніть «Продати сертифікат» — система згенерує код, який
        клієнт назве на касі.
      </div>
    );
  }

  return (
    <div className="table-wrap">
      <table className="data">
        <thead>
          <tr>
            <th>Код</th>
            <th>Кому</th>
            <th className="num">Номінал</th>
            <th className="num">Залишок</th>
            <th>Дійсний до</th>
            <th>Стан</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rows.map((c) => (
            <tr key={c.id}>
              <td style={{ fontWeight: 700, letterSpacing: 1 }}>{c.code}</td>
              <td>
                {c.clientName || <span style={{ color: 'var(--ink-faint)' }}>на предʼявника</span>}
                {c.clientEmail && <div className="cell-sub">{c.clientEmail}</div>}
              </td>
              <td className="num">{money(c.nominal)}</td>
              <td className="num" style={{ fontWeight: 700 }}>{money(c.balance)}</td>
              <td>{c.expires || <span style={{ color: 'var(--ink-faint)' }}>безстроково</span>}</td>
              <td>
                <span className={`badge ${STATUS[c.status]?.cls || 'muted'}`}>
                  {STATUS[c.status]?.text || c.status}
                </span>
              </td>
              <td>
                {c.status === 'active' && (
                  <button className="mini-btn danger" onClick={() => onCancel(c.id)}>
                    <IconTrash size={13} />
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function AbonementsView({
  plans,
  issued,
  onEditPlan,
  onNewPlan,
  onArchivePlan,
  onCancel,
}: {
  plans: any[];
  issued: any[];
  onEditPlan: (p: any) => void;
  onNewPlan: () => void;
  onArchivePlan: (id: number) => void;
  onCancel: (id: number) => void;
}) {
  return (
    <>
      <div className="card" style={{ marginBottom: 20 }}>
        <div className="card-head">
          <div className="card-title">Шаблони абонементів</div>
          <button className="mini-btn" onClick={onNewPlan}>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
              <IconPlus size={13} /> Додати
            </span>
          </button>
        </div>

        {!plans.length ? (
          <p className="card-hint">
            Шаблон — це «5 стрижок за ціною 4». Створіть його один раз, далі абонемент продається
            в два кліки.
          </p>
        ) : (
          <div className="plan-grid">
            {plans.map((p) => (
              <div key={p.id} className="plan-card">
                <div className="plan-name">{p.name}</div>
                <div className="plan-price">{money(p.price)}</div>
                <div className="cell-sub">
                  {p.visits} візитів · {money(p.perVisit)} за візит · {p.validDays} днів
                </div>
                {p.serviceName && <div className="cell-sub">послуга: {p.serviceName}</div>}
                <div className="row-actions" style={{ marginTop: 10 }}>
                  <button className="mini-btn" onClick={() => onEditPlan(p)}>
                    Змінити
                  </button>
                  <button className="mini-btn danger" onClick={() => onArchivePlan(p.id)}>
                    <IconTrash size={13} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {!issued.length ? (
        <div className="empty-state">Проданих абонементів ще немає.</div>
      ) : (
        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th>Абонемент</th>
                <th>Клієнт</th>
                <th className="num">Лишилось</th>
                <th className="num">Ціна візиту</th>
                <th>Дійсний до</th>
                <th>Стан</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {issued.map((a) => (
                <tr key={a.id}>
                  <td style={{ fontWeight: 600 }}>{a.name}</td>
                  <td>
                    {a.clientName || '—'}
                    <div className="cell-sub">{a.clientEmail}</div>
                  </td>
                  <td className="num" style={{ fontWeight: 700 }}>
                    {a.visitsLeft} / {a.visitsTotal}
                  </td>
                  <td className="num">{money(a.visitValue)}</td>
                  <td>{a.expires || '—'}</td>
                  <td>
                    <span className={`badge ${STATUS[a.status]?.cls || 'muted'}`}>
                      {STATUS[a.status]?.text || a.status}
                    </span>
                  </td>
                  <td>
                    {a.status === 'active' && (
                      <button className="mini-btn danger" onClick={() => onCancel(a.id)}>
                        <IconTrash size={13} />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

function TiersView({
  tiers,
  onEdit,
  onNew,
  onRemove,
}: {
  tiers: any[];
  onEdit: (t: any) => void;
  onNew: () => void;
  onRemove: (id: number) => void;
}) {
  return (
    <div className="card">
      <div className="card-head">
        <div className="card-title">Рівні знижки</div>
        <button className="mini-btn" onClick={onNew}>
          <IconPlus size={13} /> Додати рівень
        </button>
      </div>
      <p className="card-hint" style={{ marginBottom: 16 }}>
        Знижка вмикається сама, коли сума всіх виконаних візитів клієнта перетне поріг. При проведенні
        візиту адміністратор побачить підказку з відсотком і сумою.
      </p>

      {!tiers.length ? (
        <div className="empty-state" style={{ margin: 0 }}>
          Рівнів ще немає. Класична сходинка: 5000 грн → 5%, 15000 грн → 10%, 30000 грн → 15%.
        </div>
      ) : (
        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th>Рівень</th>
                <th className="num">Поріг витрат</th>
                <th className="num">Знижка</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {tiers.map((t) => (
                <tr key={t.id}>
                  <td style={{ fontWeight: 600 }}>{t.name}</td>
                  <td className="num">{money(t.minSpent)}</td>
                  <td className="num" style={{ fontWeight: 700, color: 'var(--accent-strong)' }}>
                    {t.discount}%
                  </td>
                  <td>
                    <div className="row-actions">
                      <button className="mini-btn" onClick={() => onEdit(t)}>
                        Змінити
                      </button>
                      <button className="mini-btn danger" onClick={() => onRemove(t.id)}>
                        <IconTrash size={13} />
                      </button>
                    </div>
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

const TITLES: Record<string, string> = {
  topup: 'Поповнення депозиту',
  certificate: 'Продаж сертифіката',
  plan: 'Шаблон абонемента',
  sell_abonement: 'Продаж абонемента',
  tier: 'Рівень знижки',
};

function LoyaltyModal({
  kind,
  payload,
  plans,
  accounts,
  services,
  onClose,
  onSaved,
}: {
  kind: string;
  payload?: any;
  plans: any[];
  accounts: any[];
  services: any[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const defaultAccount = String(accounts.find((a) => a.isDefault)?.id || accounts[0]?.id || '');
  const [form, setForm] = useState<any>(() => {
    if (kind === 'plan') {
      return payload
        ? { ...payload, price: String(payload.price), validDays: String(payload.validDays), visits: String(payload.visits) }
        : { name: '', visits: '5', price: '', validDays: '180', serviceId: '', serviceName: '' };
    }
    if (kind === 'tier') {
      return payload
        ? { ...payload, minSpent: String(payload.minSpent), discount: String(payload.discount) }
        : { name: '', minSpent: '', discount: '' };
    }
    if (kind === 'sell_abonement') {
      return { planId: String(plans[0]?.id || ''), email: '', name: '', price: '', accountId: defaultAccount };
    }
    if (kind === 'certificate') {
      return { nominal: '', soldPrice: '', email: '', name: '', validDays: '365', note: '', accountId: defaultAccount };
    }
    return { email: payload?.email || '', name: payload?.name || '', amount: '', note: '', accountId: defaultAccount };
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');

  const set = (patch: any) => setForm((prev: any) => ({ ...prev, ...patch }));

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      const res = await fetch('/api/admin/loyalty', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...form, action: kind }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || 'Не вдалося зберегти');
        return;
      }
      // Код сертифіката треба показати — його диктують клієнту
      if (json.code) {
        setDone(json.code);
        return;
      }
      onSaved();
    } finally {
      setSaving(false);
    }
  };

  const plan = plans.find((p) => String(p.id) === String(form.planId));

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <button className="modal-close" onClick={onClose}>
          <IconClose size={16} />
        </button>
        <div className="modal-title">{TITLES[kind] || 'Лояльність'}</div>

        {done ? (
          <>
            <div className="modal-sub">Сертифікат створено. Продиктуйте клієнту цей код:</div>
            <div className="cert-code">{done}</div>
            <button className="btn-primary" onClick={onSaved}>
              <IconCheck size={15} /> Готово
            </button>
          </>
        ) : (
          <>
            {kind === 'topup' && (
              <div className="modal-sub">
                Гроші одразу зайдуть у касу. Далі клієнт зможе платити ними за візити — повторно у
                виручку вони не потраплять.
              </div>
            )}
            {kind === 'certificate' && (
              <div className="modal-sub">
                Номінал — на скільки можна відстригтися. Ціна продажу може бути іншою, якщо сертифікат
                зі знижкою.
              </div>
            )}

            <div className="form-row">
              {(kind === 'topup' || kind === 'certificate' || kind === 'sell_abonement') && (
                <>
                  <div className="form-field">
                    <label>Пошта клієнта{kind === 'certificate' ? ' (не обовʼязково)' : ''}</label>
                    <input
                      className="field"
                      type="email"
                      value={form.email}
                      onChange={(e) => set({ email: e.target.value })}
                    />
                  </div>
                  <div className="form-field">
                    <label>Імʼя</label>
                    <input className="field" value={form.name} onChange={(e) => set({ name: e.target.value })} />
                  </div>
                </>
              )}

              {kind === 'topup' && (
                <div className="form-field">
                  <label>Сума поповнення, грн</label>
                  <input
                    className="field"
                    type="number"
                    step="10"
                    value={form.amount}
                    onChange={(e) => set({ amount: e.target.value })}
                  />
                </div>
              )}

              {kind === 'certificate' && (
                <>
                  <div className="form-field">
                    <label>Номінал, грн</label>
                    <input
                      className="field"
                      type="number"
                      step="50"
                      value={form.nominal}
                      onChange={(e) => set({ nominal: e.target.value })}
                    />
                  </div>
                  <div className="form-field">
                    <label>Ціна продажу, грн</label>
                    <input
                      className="field"
                      type="number"
                      step="50"
                      placeholder="дорівнює номіналу"
                      value={form.soldPrice}
                      onChange={(e) => set({ soldPrice: e.target.value })}
                    />
                  </div>
                  <div className="form-field">
                    <label>Дійсний, днів</label>
                    <input
                      className="field"
                      type="number"
                      value={form.validDays}
                      onChange={(e) => set({ validDays: e.target.value })}
                    />
                  </div>
                </>
              )}

              {kind === 'sell_abonement' && (
                <>
                  <div className="form-field">
                    <label>Абонемент</label>
                    <select className="field" value={form.planId} onChange={(e) => set({ planId: e.target.value })}>
                      {plans.map((p) => (
                        <option key={p.id} value={String(p.id)}>
                          {p.name} — {money(p.price)} за {p.visits} візитів
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="form-field">
                    <label>Ціна, грн</label>
                    <input
                      className="field"
                      type="number"
                      placeholder={plan ? String(plan.price) : ''}
                      value={form.price}
                      onChange={(e) => set({ price: e.target.value })}
                    />
                    {plan && (
                      <span className="field-hint">
                        {money((Number(form.price) || plan.price) / Math.max(1, plan.visits))} за візит —
                        саме з цієї суми рахується відсоток майстра
                      </span>
                    )}
                  </div>
                </>
              )}

              {kind === 'plan' && (
                <>
                  <div className="form-field span-2">
                    <label>Назва</label>
                    <input
                      className="field"
                      placeholder="напр. 5 стрижок за ціною 4"
                      value={form.name}
                      onChange={(e) => set({ name: e.target.value })}
                    />
                  </div>
                  <div className="form-field">
                    <label>Кількість візитів</label>
                    <input
                      className="field"
                      type="number"
                      min="1"
                      value={form.visits}
                      onChange={(e) => set({ visits: e.target.value })}
                    />
                  </div>
                  <div className="form-field">
                    <label>Ціна, грн</label>
                    <input
                      className="field"
                      type="number"
                      step="50"
                      value={form.price}
                      onChange={(e) => set({ price: e.target.value })}
                    />
                    {Number(form.visits) > 0 && Number(form.price) > 0 && (
                      <span className="field-hint">
                        {money(Number(form.price) / Number(form.visits))} за візит
                      </span>
                    )}
                  </div>
                  <div className="form-field">
                    <label>Діє, днів</label>
                    <input
                      className="field"
                      type="number"
                      value={form.validDays}
                      onChange={(e) => set({ validDays: e.target.value })}
                    />
                  </div>
                  <div className="form-field">
                    <label>Послуга</label>
                    <select
                      className="field"
                      value={form.serviceId || ''}
                      onChange={(e) => {
                        const s = services.find((x) => String(x.id) === e.target.value);
                        set({ serviceId: e.target.value, serviceName: s?.name || '' });
                      }}
                    >
                      <option value="">Будь-яка</option>
                      {services.map((s) => (
                        <option key={s.id} value={String(s.id)}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </>
              )}

              {kind === 'tier' && (
                <>
                  <div className="form-field">
                    <label>Назва рівня</label>
                    <input
                      className="field"
                      placeholder="напр. Срібний"
                      value={form.name}
                      onChange={(e) => set({ name: e.target.value })}
                    />
                  </div>
                  <div className="form-field">
                    <label>Поріг витрат, грн</label>
                    <input
                      className="field"
                      type="number"
                      step="500"
                      value={form.minSpent}
                      onChange={(e) => set({ minSpent: e.target.value })}
                    />
                  </div>
                  <div className="form-field">
                    <label>Знижка, %</label>
                    <input
                      className="field"
                      type="number"
                      step="1"
                      value={form.discount}
                      onChange={(e) => set({ discount: e.target.value })}
                    />
                  </div>
                </>
              )}

              {(kind === 'topup' || kind === 'certificate' || kind === 'sell_abonement') && (
                <div className="form-field">
                  <label>Куди зарахувати</label>
                  <select
                    className="field"
                    value={form.accountId}
                    onChange={(e) => set({ accountId: e.target.value })}
                  >
                    {accounts.map((a) => (
                      <option key={a.id} value={String(a.id)}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {(kind === 'topup' || kind === 'certificate') && (
                <div className="form-field span-2">
                  <label>Коментар</label>
                  <input className="field" value={form.note} onChange={(e) => set({ note: e.target.value })} />
                </div>
              )}
            </div>

            {error && (
              <div className="notice danger" style={{ marginBottom: 14 }}>
                {error}
              </div>
            )}

            <button className="btn-primary" onClick={save} disabled={saving}>
              {saving ? 'Зберігаємо…' : 'Зберегти'}
            </button>
          </>
        )}
      </div>
    </div>
  );
}

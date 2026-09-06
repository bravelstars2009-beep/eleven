"use client";
import { useCallback, useEffect, useState } from 'react';
import {
  IconSearch,
  IconRefresh,
  IconPlus,
  IconTrash,
  IconClose,
  IconFlask,
  IconStarFilled,
  IconAlert,
} from '@/components/Icons';

const TAG_PRESETS = [
  'VIP',
  'Постійний',
  'Еспресо без цукру',
  'Не любить розмов',
  'Алергія на ментол',
  'Чутлива шкіра',
  'Тільки ножиці',
  'Завжди спізнюється',
];

const STATUS_LABEL: Record<string, { text: string; cls: string }> = {
  active: { text: 'Заплановано', cls: 'info' },
  completed: { text: 'Виконано', cls: 'ok' },
  no_show: { text: 'Не прийшов', cls: 'danger' },
  cancelled: { text: 'Скасовано', cls: 'muted' },
};

function money(n: number) {
  return `${Math.round(n).toLocaleString('uk-UA')} грн`;
}

export function ClientsTab({ barbers }: { barbers: any[] }) {
  const [clients, setClients] = useState<any[]>([]);
  const [totals, setTotals] = useState({ ltv: 0, visits: 0, noShows: 0 });
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState('ltv');
  const [loading, setLoading] = useState(true);
  const [openEmail, setOpenEmail] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/admin/clients?search=${encodeURIComponent(search)}&sort=${sort}`);
      const data = await res.json();
      setClients(data.clients || []);
      setTotals(data.totals || { ltv: 0, visits: 0, noShows: 0 });
    } finally {
      setLoading(false);
    }
  }, [search, sort]);

  useEffect(() => {
    const t = setTimeout(load, 250);
    return () => clearTimeout(t);
  }, [load]);

  return (
    <div>
      <div className="stat-grid">
        <div className="stat">
          <div className="stat-label">Клієнтів у базі</div>
          <div className="stat-value">{clients.length}</div>
        </div>
        <div className="stat">
          <div className="stat-label">Сукупний LTV</div>
          <div className="stat-value accent">{money(totals.ltv)}</div>
          <div className="stat-note">Сума всіх виконаних візитів</div>
        </div>
        <div className="stat">
          <div className="stat-label">Візитів проведено</div>
          <div className="stat-value">{totals.visits}</div>
        </div>
        <div className="stat">
          <div className="stat-label">Неявок</div>
          <div className={`stat-value ${totals.noShows ? 'danger' : ''}`}>{totals.noShows}</div>
          <div className="stat-note">Статус «Не прийшов» у журналі</div>
        </div>
      </div>

      <div className="toolbar">
        <div style={{ position: 'relative', flex: '1 1 240px' }}>
          <span style={{ position: 'absolute', left: 12, top: 11, color: 'var(--ink-faint)' }}>
            <IconSearch size={15} />
          </span>
          <input
            className="field"
            style={{ paddingLeft: 34 }}
            placeholder="Ім'я, пошта, телефон або мітка"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <select className="field" style={{ maxWidth: 220 }} value={sort} onChange={(e) => setSort(e.target.value)}>
          <option value="ltv">Спочатку найцінніші (LTV)</option>
          <option value="visits">За кількістю візитів</option>
          <option value="recent">За останнім візитом</option>
          <option value="risk">Ризикові (неявки)</option>
          <option value="name">За іменем</option>
        </select>
        <button className="mini-btn" onClick={load}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <IconRefresh size={14} /> Оновити
          </span>
        </button>
      </div>

      {loading && clients.length === 0 ? (
        <div className="empty-state">Завантаження бази клієнтів…</div>
      ) : clients.length === 0 ? (
        <div className="empty-state">
          Клієнтів не знайдено. Картка створюється автоматично після першого запису.
        </div>
      ) : (
        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th>Клієнт</th>
                <th>Мітки</th>
                <th>Візити</th>
                <th>Неявки</th>
                <th>LTV</th>
                <th>Середній чек</th>
                <th>Останній візит</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {clients.map((c) => (
                <tr key={c.email}>
                  <td>
                    <div style={{ fontWeight: 600, display: 'flex', alignItems: 'center', gap: 8 }}>
                      {c.name}
                      {c.blacklisted && <span className="badge danger">Стоп-лист</span>}
                      {c.formulas > 0 && (
                        <span className="badge accent" title="Збережені формули">
                          <IconFlask size={11} /> {c.formulas}
                        </span>
                      )}
                    </div>
                    <div className="cell-sub">{c.phone || c.email}</div>
                  </td>
                  <td>
                    {c.tags.length === 0 ? (
                      <span style={{ color: 'var(--ink-faint)' }}>—</span>
                    ) : (
                      <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', maxWidth: 240 }}>
                        {c.tags.slice(0, 3).map((t: string) => (
                          <span key={t} className="tag">
                            {t}
                          </span>
                        ))}
                        {c.tags.length > 3 && <span className="tag">+{c.tags.length - 3}</span>}
                      </div>
                    )}
                  </td>
                  <td className="num">{c.visits}</td>
                  <td className="num">
                    {c.noShows > 0 ? (
                      <span className={`badge ${c.noShowRate >= 30 ? 'danger' : 'warn'}`}>
                        {c.noShows} · {c.noShowRate}%
                      </span>
                    ) : (
                      <span style={{ color: 'var(--ink-faint)' }}>0</span>
                    )}
                  </td>
                  <td className="num" style={{ fontWeight: 700, color: 'var(--accent-strong)' }}>
                    {money(c.ltv)}
                  </td>
                  <td className="num">{money(c.avgCheck)}</td>
                  <td className="num">
                    {c.lastVisit || <span style={{ color: 'var(--ink-faint)' }}>—</span>}
                    {c.upcoming > 0 && <div className="cell-sub">запис попереду: {c.upcoming}</div>}
                  </td>
                  <td>
                    <button className="mini-btn" onClick={() => setOpenEmail(c.email)}>
                      Картка
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {openEmail && (
        <ClientCard
          email={openEmail}
          barbers={barbers}
          onClose={() => setOpenEmail(null)}
          onSaved={load}
        />
      )}
    </div>
  );
}

function ClientCard({
  email,
  barbers,
  onClose,
  onSaved,
}: {
  email: string;
  barbers: any[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [client, setClient] = useState<any>(null);
  const [tags, setTags] = useState<string[]>([]);
  const [notes, setNotes] = useState('');
  const [blacklisted, setBlacklisted] = useState(false);
  const [newTag, setNewTag] = useState('');
  const [saving, setSaving] = useState(false);
  const [tab, setTab] = useState<'profile' | 'history' | 'formulas'>('profile');

  const load = useCallback(async () => {
    const res = await fetch(`/api/admin/clients?email=${encodeURIComponent(email)}`);
    const data = await res.json();
    if (data.client) {
      setClient(data.client);
      setTags(data.client.tags || []);
      setNotes(data.client.notes || '');
      setBlacklisted(!!data.client.blacklisted);
    }
  }, [email]);

  useEffect(() => {
    load();
  }, [load]);

  const addTag = (value: string) => {
    const t = value.trim();
    if (t && !tags.includes(t)) setTags([...tags, t]);
    setNewTag('');
  };

  const save = async () => {
    setSaving(true);
    await fetch('/api/admin/clients', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email,
        name: client?.name,
        phone: client?.phone,
        notes,
        tags,
        blacklisted,
      }),
    });
    setSaving(false);
    onSaved();
    load();
  };

  if (!client) {
    return (
      <div className="modal-backdrop" onClick={onClose}>
        <div className="modal" onClick={(e) => e.stopPropagation()}>
          Завантаження картки…
        </div>
      </div>
    );
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal wide" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 16 }}>
          <div>
            <div className="modal-title">{client.name}</div>
            <div className="modal-sub">
              {client.phone ? `${client.phone} · ` : ''}
              {client.email}
            </div>
          </div>
          <button className="mini-btn" onClick={onClose}>
            <IconClose size={14} />
          </button>
        </div>

        <div className="stat-grid" style={{ marginBottom: 20 }}>
          <div className="stat">
            <div className="stat-label">LTV</div>
            <div className="stat-value accent">{money(client.ltv)}</div>
          </div>
          <div className="stat">
            <div className="stat-label">Візитів</div>
            <div className="stat-value">{client.visits}</div>
            <div className="stat-note">середній чек {money(client.avgCheck)}</div>
          </div>
          <div className="stat">
            <div className="stat-label">Неявки</div>
            <div className={`stat-value ${client.noShowRate >= 30 ? 'danger' : ''}`}>{client.noShowRate}%</div>
            <div className="stat-note">
              {client.noShows} з {client.visits + client.noShows} візитів
            </div>
          </div>
          <div className="stat">
            <div className="stat-label">Улюблений майстер</div>
            <div className="stat-value" style={{ fontSize: 20 }}>
              {client.favouriteBarber || '—'}
            </div>
            <div className="stat-note">{client.favouriteService || 'послуга не визначена'}</div>
          </div>
        </div>

        <div className="admin-tabs" style={{ marginBottom: 20 }}>
          <button className={`admin-tab ${tab === 'profile' ? 'active' : ''}`} onClick={() => setTab('profile')}>
            Мітки та нотатки
          </button>
          <button className={`admin-tab ${tab === 'history' ? 'active' : ''}`} onClick={() => setTab('history')}>
            Історія <span className="admin-tab-count">{client.history.length}</span>
          </button>
          <button className={`admin-tab ${tab === 'formulas' ? 'active' : ''}`} onClick={() => setTab('formulas')}>
            Формули <span className="admin-tab-count">{client.formulaList.length}</span>
          </button>
        </div>

        {tab === 'profile' && (
          <div>
            <div className="form-field" style={{ marginBottom: 16 }}>
              <label>Мітки клієнта</label>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
                {tags.length === 0 && <span style={{ color: 'var(--ink-faint)', fontSize: 13 }}>Міток ще немає</span>}
                {tags.map((t) => (
                  <span key={t} className="tag">
                    {t}
                    <button onClick={() => setTags(tags.filter((x) => x !== t))} aria-label={`Прибрати ${t}`}>
                      <IconClose size={12} />
                    </button>
                  </span>
                ))}
              </div>
              <div style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
                <input
                  className="field"
                  placeholder="Своя мітка, напр. «каву без цукру»"
                  value={newTag}
                  onChange={(e) => setNewTag(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      addTag(newTag);
                    }
                  }}
                />
                <button className="mini-btn" onClick={() => addTag(newTag)}>
                  <IconPlus size={14} />
                </button>
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {TAG_PRESETS.filter((t) => !tags.includes(t)).map((t) => (
                  <button key={t} className="mini-btn" onClick={() => addTag(t)}>
                    + {t}
                  </button>
                ))}
              </div>
            </div>

            <div className="form-field" style={{ marginBottom: 16 }}>
              <label>Нотатки майстра</label>
              <textarea
                className="field"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Особливості, побажання, історія розмов — те, що варто памʼятати перед візитом."
              />
            </div>

            <label className="option-row" style={{ marginBottom: 18 }}>
              <input type="checkbox" checked={blacklisted} onChange={(e) => setBlacklisted(e.target.checked)} />
              <div>
                <div className="option-title">Стоп-лист</div>
                <div className="option-hint">
                  Онлайн-запис для цього клієнта буде заблоковано. Використовуйте при систематичних неявках.
                </div>
              </div>
            </label>

            <button className="btn-primary" onClick={save} disabled={saving}>
              {saving ? 'Збереження…' : 'Зберегти картку'}
            </button>
          </div>
        )}

        {tab === 'history' && (
          <div className="table-wrap">
            <table className="data" style={{ minWidth: 640 }}>
              <thead>
                <tr>
                  <th>Дата</th>
                  <th>Послуга</th>
                  <th>Майстер</th>
                  <th>Чек</th>
                  <th>Статус</th>
                  <th>Оцінка</th>
                </tr>
              </thead>
              <tbody>
                {client.history.length === 0 && (
                  <tr>
                    <td colSpan={6} style={{ color: 'var(--ink-faint)' }}>
                      Візитів ще не було.
                    </td>
                  </tr>
                )}
                {client.history.map((h: any) => {
                  const s = STATUS_LABEL[h.status] || STATUS_LABEL.active;
                  return (
                    <tr key={h.id}>
                      <td className="num">
                        {h.date}
                        <div className="cell-sub">о {h.timeSlot}</div>
                      </td>
                      <td>
                        {h.serviceName || '—'}
                        {h.note && <div className="cell-sub">{h.note}</div>}
                      </td>
                      <td>{h.barberName || '—'}</td>
                      <td className="num">{h.status === 'completed' ? money(h.revenue) : '—'}</td>
                      <td>
                        <span className={`badge ${s.cls}`}>{s.text}</span>
                      </td>
                      <td className="num">
                        {h.rating ? (
                          <span style={{ color: 'var(--accent-strong)', display: 'inline-flex', gap: 4, alignItems: 'center' }}>
                            <IconStarFilled size={12} /> {h.rating}
                          </span>
                        ) : (
                          '—'
                        )}
                        {h.review && <div className="cell-sub">{h.review}</div>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {tab === 'formulas' && <FormulaList client={client} barbers={barbers} onChange={load} />}
      </div>
    </div>
  );
}

function FormulaList({ client, barbers, onChange }: { client: any; barbers: any[]; onChange: () => void }) {
  const empty = { title: '', recipe: '', developer: '', exposure_min: '', barber_id: '' };
  const [draft, setDraft] = useState(empty);
  const [saving, setSaving] = useState(false);

  const save = async () => {
    if (!draft.title.trim() || !draft.recipe.trim()) return;
    setSaving(true);
    await fetch('/api/admin/clients/formulas', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_email: client.email,
        title: draft.title,
        recipe: draft.recipe,
        developer: draft.developer,
        exposure_min: draft.exposure_min ? Number(draft.exposure_min) : null,
        barber_id: draft.barber_id || null,
      }),
    });
    setDraft(empty);
    setSaving(false);
    onChange();
  };

  const remove = async (id: number) => {
    if (!confirm('Видалити формулу?')) return;
    await fetch(`/api/admin/clients/formulas?id=${id}`, { method: 'DELETE' });
    onChange();
  };

  return (
    <div>
      <div className="card" style={{ marginBottom: 18 }}>
        <div className="card-title">
          <IconFlask size={16} /> Нова формула
        </div>
        <p className="card-hint" style={{ marginBottom: 14 }}>
          Точні номери барвників, грами та час витримки — через місяць повторите результат один в один.
        </p>

        <div className="form-row">
          <div className="form-field">
            <label>Назва</label>
            <input
              className="field"
              placeholder="Камуфляж бороди"
              value={draft.title}
              onChange={(e) => setDraft({ ...draft, title: e.target.value })}
            />
          </div>
          <div className="form-field">
            <label>Оксид / проявник</label>
            <input
              className="field"
              placeholder="3% — 30 мл"
              value={draft.developer}
              onChange={(e) => setDraft({ ...draft, developer: e.target.value })}
            />
          </div>
          <div className="form-field">
            <label>Витримка, хв</label>
            <input
              className="field"
              type="number"
              placeholder="15"
              value={draft.exposure_min}
              onChange={(e) => setDraft({ ...draft, exposure_min: e.target.value })}
            />
          </div>
          <div className="form-field">
            <label>Майстер</label>
            <select
              className="field"
              value={draft.barber_id}
              onChange={(e) => setDraft({ ...draft, barber_id: e.target.value })}
            >
              <option value="">Не вказано</option>
              {barbers.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="form-field" style={{ marginBottom: 14 }}>
          <label>Склад</label>
          <textarea
            className="field"
            placeholder={'4.0 — 15 г\n5.3 — 5 г\nкоректор 0.11 — 2 г'}
            value={draft.recipe}
            onChange={(e) => setDraft({ ...draft, recipe: e.target.value })}
          />
        </div>

        <button className="btn-primary" onClick={save} disabled={saving || !draft.title || !draft.recipe}>
          {saving ? 'Збереження…' : 'Зберегти формулу'}
        </button>
      </div>

      {client.formulaList.length === 0 ? (
        <div className="empty-state">Збережених формул ще немає.</div>
      ) : (
        client.formulaList.map((f: any) => (
          <div className="card" key={f.id} style={{ marginBottom: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
              <div style={{ flex: 1 }}>
                <div className="card-title" style={{ marginBottom: 8 }}>
                  {f.title}
                </div>
                <pre
                  style={{
                    whiteSpace: 'pre-wrap',
                    fontFamily: 'var(--font-sans)',
                    fontSize: 13.5,
                    color: 'var(--ink)',
                    margin: 0,
                    lineHeight: 1.6,
                  }}
                >
                  {f.recipe}
                </pre>
                <div className="cell-sub" style={{ marginTop: 10 }}>
                  {f.developer ? `Оксид: ${f.developer}` : ''}
                  {f.exposure ? ` · Витримка: ${f.exposure} хв` : ''}
                  {f.barberName ? ` · Майстер: ${f.barberName}` : ''}
                  {f.createdAt ? ` · ${String(f.createdAt).slice(0, 10)}` : ''}
                </div>
              </div>
              <button className="mini-btn danger" onClick={() => remove(f.id)}>
                <IconTrash size={14} />
              </button>
            </div>
          </div>
        ))
      )}

      {client.noShowRate >= 30 && (
        <div className="card" style={{ borderColor: 'var(--danger)' }}>
          <div className="card-title" style={{ color: 'var(--danger)' }}>
            <IconAlert size={16} /> Високий відсоток неявок
          </div>
          <p className="card-hint">
            Клієнт не приходив {client.noShows} раз(и). Варто підтверджувати візит дзвінком або брати передоплату.
          </p>
        </div>
      )}
    </div>
  );
}

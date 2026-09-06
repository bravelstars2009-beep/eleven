"use client";
import { useCallback, useEffect, useState } from 'react';
import { IconPlus, IconTrash, IconClose, IconAlert, IconRefresh } from '@/components/Icons';

const ROLES = [
  { id: 'owner', label: 'Власник', hint: 'Повний доступ, включно з ролями та зарплатами' },
  { id: 'admin', label: 'Адміністратор', hint: 'Усе, крім видачі доступів іншим' },
  { id: 'manager', label: 'Адміністратор залу', hint: 'Записи, клієнти, склад і відгуки. Без зарплат' },
  { id: 'master', label: 'Майстер', hint: 'Лише власний кабінет: графік, свої гроші, свої відгуки' },
];

const ROLE_CLS: Record<string, string> = {
  owner: 'accent',
  admin: 'info',
  manager: 'ok',
  master: 'muted',
};

const empty = { id: null as number | null, email: '', name: '', role: 'master', barberId: '', active: true };

export function StaffTab({ barbers }: { barbers: any[] }) {
  const [staff, setStaff] = useState<any[]>([]);
  const [envOwners, setEnvOwners] = useState<string[]>([]);
  const [editing, setEditing] = useState<typeof empty | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/admin/staff');
      const data = await res.json();
      setStaff(data.staff || []);
      setEnvOwners(data.envOwners || []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const remove = async (id: number) => {
    if (!confirm('Прибрати доступ? Співробітник більше не зможе увійти в кабінет.')) return;
    const res = await fetch(`/api/admin/staff?id=${id}`, { method: 'DELETE' });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      alert(data.error || 'Не вдалося видалити');
      return;
    }
    load();
  };

  return (
    <div>
      <div className="card" style={{ marginBottom: 20 }}>
        <div className="card-title">Хто що бачить</div>
        <p className="card-hint" style={{ marginBottom: 14 }}>
          Доступ прив'язується до пошти Google-акаунта. Співробітник заходить тим самим «Увійти
          через Google», що й клієнти, і потрапляє у свій кабінет за адресою <code>/staff</code>.
        </p>
        <div style={{ display: 'grid', gap: 10 }}>
          {ROLES.map((r) => (
            <div key={r.id} style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
              <span className={`badge ${ROLE_CLS[r.id]}`} style={{ minWidth: 150, justifyContent: 'center' }}>
                {r.label}
              </span>
              <span className="card-hint">{r.hint}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="toolbar">
        <button className="mini-btn active" onClick={() => setEditing({ ...empty })}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <IconPlus size={14} /> Додати співробітника
          </span>
        </button>
        <button className="mini-btn" onClick={load}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <IconRefresh size={14} /> Оновити
          </span>
        </button>
      </div>

      {envOwners.length > 0 && (
        <div className="card" style={{ marginBottom: 16 }}>
          <div className="card-title">Власники з налаштувань сервера</div>
          <p className="card-hint" style={{ marginBottom: 10 }}>
            Ці пошти мають повний доступ завжди і не редагуються з інтерфейсу — це страховка від
            того, щоб випадково не замкнути себе зовні. Змінюються через змінну
            <code> ADMIN_EMAILS</code>.
          </p>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {envOwners.map((e) => (
              <span key={e} className="chip accent">{e}</span>
            ))}
          </div>
        </div>
      )}

      {loading && staff.length === 0 ? (
        <div className="empty-state">Завантаження…</div>
      ) : staff.length === 0 ? (
        <div className="empty-state">
          Доступів ще немає. Додайте майстрів, щоб вони бачили свій графік і свою зарплату
          самостійно.
        </div>
      ) : (
        <div className="table-wrap">
          <table className="data" style={{ minWidth: 760 }}>
            <thead>
              <tr>
                <th>Пошта</th>
                <th>Ім'я</th>
                <th>Роль</th>
                <th>Картка майстра</th>
                <th>Статус</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {staff.map((s) => (
                <tr key={s.id}>
                  <td style={{ fontWeight: 600 }}>{s.email}</td>
                  <td>{s.name || '—'}</td>
                  <td>
                    <span className={`badge ${ROLE_CLS[s.role] || 'muted'}`}>{s.roleLabel}</span>
                  </td>
                  <td>
                    {s.role === 'master' ? (
                      s.barberName || <span className="badge danger">не привʼязано</span>
                    ) : (
                      <span style={{ color: 'var(--ink-faint)' }}>—</span>
                    )}
                  </td>
                  <td>
                    <span className={`badge ${s.active ? 'ok' : 'muted'}`}>
                      {s.active ? 'Активний' : 'Вимкнено'}
                    </span>
                  </td>
                  <td>
                    <div className="row-actions">
                      <button
                        className="mini-btn"
                        onClick={() =>
                          setEditing({
                            id: s.id,
                            email: s.email,
                            name: s.name,
                            role: s.role,
                            barberId: s.barberId,
                            active: s.active,
                          })
                        }
                      >
                        Змінити
                      </button>
                      <button className="mini-btn danger" onClick={() => remove(s.id)}>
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

      {editing && (
        <StaffModal
          draft={editing}
          barbers={barbers}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            load();
          }}
        />
      )}
    </div>
  );
}

function StaffModal({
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

  const save = async () => {
    setSaving(true);
    setError('');
    const res = await fetch('/api/admin/staff', {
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

  const needsBarber = form.role === 'master';

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
          <div>
            <div className="modal-title">{form.id ? 'Доступ співробітника' : 'Новий співробітник'}</div>
            <div className="modal-sub">Пошта має збігатися з Google-акаунтом, яким він заходитиме</div>
          </div>
          <button className="mini-btn" onClick={onClose}>
            <IconClose size={14} />
          </button>
        </div>

        {error && <div className="message error">{error}</div>}

        <div className="form-row">
          <div className="form-field" style={{ gridColumn: '1 / -1' }}>
            <label>Пошта Google</label>
            <input
              className="field"
              type="email"
              placeholder="master@gmail.com"
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
            />
          </div>
          <div className="form-field" style={{ gridColumn: '1 / -1' }}>
            <label>Ім'я</label>
            <input
              className="field"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </div>
        </div>

        <div className="form-field" style={{ marginBottom: 14 }}>
          <label>Роль</label>
          {ROLES.map((r) => (
            <label className="option-row" key={r.id}>
              <input
                type="radio"
                name="staffRole"
                checked={form.role === r.id}
                onChange={() => setForm({ ...form, role: r.id })}
              />
              <div>
                <div className="option-title">{r.label}</div>
                <div className="option-hint">{r.hint}</div>
              </div>
            </label>
          ))}
        </div>

        {needsBarber && (
          <div className="form-field" style={{ marginBottom: 14 }}>
            <label>Чия це картка майстра</label>
            <select
              className="field"
              value={form.barberId}
              onChange={(e) => setForm({ ...form, barberId: e.target.value })}
            >
              <option value="">Оберіть майстра</option>
              {barbers.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} ({b.title})
                </option>
              ))}
            </select>
            <p className="card-hint" style={{ marginTop: 8, display: 'flex', gap: 6 }}>
              <IconAlert size={13} /> Від цього залежить, чий графік і чию зарплату побачить людина.
            </p>
          </div>
        )}

        <label className="option-row" style={{ marginBottom: 18 }}>
          <input
            type="checkbox"
            checked={form.active}
            onChange={(e) => setForm({ ...form, active: e.target.checked })}
          />
          <div>
            <div className="option-title">Доступ активний</div>
            <div className="option-hint">Зніміть галочку, щоб тимчасово закрити вхід без видалення</div>
          </div>
        </label>

        <button
          className="btn-primary"
          onClick={save}
          disabled={saving || !form.email || (needsBarber && !form.barberId)}
        >
          {saving ? 'Збереження…' : 'Зберегти доступ'}
        </button>
      </div>
    </div>
  );
}

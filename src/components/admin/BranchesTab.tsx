"use client";
import { useCallback, useEffect, useState } from 'react';
import { IconPlus, IconTrash, IconClose, IconRefresh } from '@/components/Icons';

function money(n: number) {
  return `${Number(n || 0).toLocaleString('uk-UA', { maximumFractionDigits: 0 })} грн`;
}

const empty = { id: null as number | null, name: '', address: '', phone: '', mapLat: '', mapLng: '' };

/**
 * Філії. До філії прив'язується те, що фізично існує в одному місці:
 * майстер, каса, склад. Клієнти, сертифікати й абонементи спільні.
 */
export function BranchesTab() {
  const [rows, setRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<typeof empty | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/admin/branches');
      const d = await res.json();
      setRows(d.branches || []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const save = async () => {
    if (!editing?.name.trim()) return;
    setError('');
    const res = await fetch('/api/admin/branches', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(editing),
    });
    if (!res.ok) {
      const j = await res.json().catch(() => ({}));
      setError(j.error || 'Не вдалося зберегти');
      return;
    }
    setEditing(null);
    load();
  };

  const remove = async (id: number, name: string) => {
    if (!confirm(`Прибрати філію «${name}»? Історія візитів і каси залишиться.`)) return;
    const res = await fetch(`/api/admin/branches?id=${id}`, { method: 'DELETE' });
    if (!res.ok) {
      const j = await res.json().catch(() => ({}));
      alert(j.error || 'Не вдалося прибрати');
      return;
    }
    load();
  };

  return (
    <div>
      <div className="card" style={{ marginBottom: 20 }}>
        <div className="card-title">Як працюють філії</div>
        <p className="card-hint">
          До філії прив'язується те, що фізично існує в одному місці: майстер, каса й склад. Візит
          успадковує філію свого майстра. Клієнти, сертифікати та абонементи спільні — людина
          стрижеться там, де їй зручно цього тижня, і сертифікат має працювати в будь-якій точці.
          Поки філія одна, перемикача вгорі немає — він з'явиться після додавання другої.
        </p>
      </div>

      <div className="toolbar">
        <button className="mini-btn active" onClick={() => setEditing({ ...empty })}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <IconPlus size={14} /> Додати філію
          </span>
        </button>
        <button className="mini-btn" onClick={load}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <IconRefresh size={14} /> Оновити
          </span>
        </button>
      </div>

      {loading && !rows.length ? (
        <div className="empty-state">Завантаження…</div>
      ) : (
        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th>Філія</th>
                <th>Адреса</th>
                <th>Телефон</th>
                <th className="num">Майстрів</th>
                <th className="num">Візитів за місяць</th>
                <th className="num">Виручка</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((b) => (
                <tr key={b.id}>
                  <td style={{ fontWeight: 600 }}>{b.name}</td>
                  <td>{b.address || <span style={{ color: 'var(--ink-faint)' }}>—</span>}</td>
                  <td>{b.phone || <span style={{ color: 'var(--ink-faint)' }}>—</span>}</td>
                  <td className="num">{b.barbers}</td>
                  <td className="num">{b.visits}</td>
                  <td className="num" style={{ fontWeight: 700 }}>{money(b.revenue)}</td>
                  <td>
                    <div className="row-actions">
                      <button
                        className="mini-btn"
                        onClick={() =>
                          setEditing({
                            id: b.id,
                            name: b.name,
                            address: b.address || '',
                            phone: b.phone || '',
                            mapLat: b.mapLat || '',
                            mapLng: b.mapLng || '',
                          })
                        }
                      >
                        Змінити
                      </button>
                      <button className="mini-btn danger" onClick={() => remove(b.id, b.name)}>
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
        <div className="modal-backdrop" onClick={() => setEditing(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <button className="modal-close" onClick={() => setEditing(null)}>
              <IconClose size={16} />
            </button>
            <div className="modal-title">{editing.id ? 'Змінити філію' : 'Нова філія'}</div>
            <div className="modal-sub">
              Після створення призначте філію майстрам у вкладці «Майстри» — від цього залежить, куди
              потраплять їхні візити.
            </div>

            <div className="form-row">
              <div className="form-field span-2">
                <label>Назва</label>
                <input
                  className="field"
                  placeholder="напр. На Хрещатику"
                  value={editing.name}
                  onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                />
              </div>
              <div className="form-field span-2">
                <label>Адреса</label>
                <input
                  className="field"
                  value={editing.address}
                  onChange={(e) => setEditing({ ...editing, address: e.target.value })}
                />
              </div>
              <div className="form-field">
                <label>Телефон</label>
                <input
                  className="field"
                  value={editing.phone}
                  onChange={(e) => setEditing({ ...editing, phone: e.target.value })}
                />
              </div>
              <div className="form-field">
                <label>Широта</label>
                <input
                  className="field"
                  placeholder="50.4501"
                  value={editing.mapLat}
                  onChange={(e) => setEditing({ ...editing, mapLat: e.target.value })}
                />
              </div>
              <div className="form-field">
                <label>Довгота</label>
                <input
                  className="field"
                  placeholder="30.5234"
                  value={editing.mapLng}
                  onChange={(e) => setEditing({ ...editing, mapLng: e.target.value })}
                />
              </div>
            </div>

            {error && (
              <div className="notice danger" style={{ marginBottom: 14 }}>
                {error}
              </div>
            )}

            <button className="btn-primary" onClick={save} disabled={!editing.name.trim()}>
              Зберегти
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

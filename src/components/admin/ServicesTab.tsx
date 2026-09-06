"use client";
import { useEffect, useState } from 'react';
import { IconPlus, IconTrash, IconBox } from '@/components/Icons';

const CATEGORIES = [
  { id: 'premium', label: 'Преміум та комплекси' },
  { id: 'haircuts', label: 'Стрижки чоловічі' },
  { id: 'beard', label: 'Борода та гоління' },
  { id: 'additional', label: 'Додатково' },
];

const DURATIONS = [15, 20, 30, 45, 60, 75, 90, 120, 150, 180];

export function ServicesTab({
  services,
  setServices,
  barbers,
  onSaved,
}: {
  services: any[];
  setServices: (s: any[]) => void;
  barbers: any[];
  onSaved: () => void;
}) {
  const [cards, setCards] = useState<any[]>([]);

  useEffect(() => {
    fetch('/api/admin/inventory/recipes')
      .then((r) => r.json())
      .then((d) => setCards(d.cards || []))
      .catch(() => {});
  }, [services.length]);

  const patch = (index: number, changes: Record<string, any>) => {
    const next = [...services];
    next[index] = { ...next[index], ...changes };
    setServices(next);
  };

  const save = async (service: any) => {
    await fetch('/api/admin/services', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(service),
    });
    onSaved();
  };

  const remove = async (service: any, index: number) => {
    if (service.id) {
      if (!confirm('Видалити послугу?')) return;
      await fetch(`/api/admin/services?id=${service.id}`, { method: 'DELETE' });
      onSaved();
    } else {
      setServices(services.filter((_, i) => i !== index));
    }
  };

  return (
    <div>
      <div className="toolbar">
        <button
          className="mini-btn active"
          onClick={() =>
            setServices([
              ...services,
              { name: '', price: '', description: '', duration: 60, category: 'haircuts', barber_id: 'all', image_url: '/gallery/gallery_1.jpg' },
            ])
          }
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <IconPlus size={14} /> Додати послугу
          </span>
        </button>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(330px, 1fr))', gap: 16 }}>
        {services.map((s, index) => {
          const card = cards.find((c) => String(c.serviceId) === String(s.id));
          return (
            <div className="card" key={s.id || `new-${index}`}>
              <div className="form-row">
                <div className="form-field" style={{ gridColumn: 'span 2' }}>
                  <label>Назва</label>
                  <input className="field" value={s.name || ''} onChange={(e) => patch(index, { name: e.target.value })} />
                </div>
                <div className="form-field">
                  <label>Ціна</label>
                  <input
                    className="field"
                    placeholder="700 ГРН"
                    value={s.price || ''}
                    onChange={(e) => patch(index, { price: e.target.value })}
                  />
                </div>
                <div className="form-field">
                  <label>Тривалість</label>
                  <select
                    className="field"
                    value={s.duration || 60}
                    onChange={(e) => patch(index, { duration: parseInt(e.target.value, 10) })}
                  >
                    {DURATIONS.map((d) => (
                      <option key={d} value={d}>
                        {d} хв
                      </option>
                    ))}
                  </select>
                </div>
                <div className="form-field">
                  <label>Категорія</label>
                  <select className="field" value={s.category || 'haircuts'} onChange={(e) => patch(index, { category: e.target.value })}>
                    {CATEGORIES.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="form-field">
                  <label>Майстер</label>
                  <select className="field" value={s.barber_id || 'all'} onChange={(e) => patch(index, { barber_id: e.target.value })}>
                    <option value="all">Усі майстри</option>
                    {barbers.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="form-field" style={{ marginBottom: 14 }}>
                <label>Опис</label>
                <textarea
                  className="field"
                  style={{ minHeight: 62 }}
                  value={s.description || ''}
                  onChange={(e) => patch(index, { description: e.target.value })}
                />
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <button className="btn-primary" style={{ width: 'auto', padding: '11px 22px' }} onClick={() => save(s)}>
                  Зберегти
                </button>
                <button className="mini-btn danger" onClick={() => remove(s, index)}>
                  <IconTrash size={13} />
                </button>
                {card ? (
                  <span className="chip accent" title={card.lines.map((l: any) => `${l.name} ${l.qty}${l.unit}`).join(', ')}>
                    <IconBox size={12} /> техкарта: {card.cost} грн
                  </span>
                ) : (
                  <span className="chip">без техкарти</span>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

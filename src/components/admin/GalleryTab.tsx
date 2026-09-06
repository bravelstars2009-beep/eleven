"use client";
import { useState } from 'react';
import { IconPlus, IconTrash } from '@/components/Icons';

export function GalleryTab({ gallery, onChanged }: { gallery: any[]; onChanged: () => void }) {
  const [uploading, setUploading] = useState(false);

  const upload = async (file: File) => {
    setUploading(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await fetch('/api/admin/upload', { method: 'POST', body: formData });
      const data = await res.json();
      if (!data.success) throw new Error('upload failed');

      const title = prompt('Заголовок:') || '';
      const subtitle = prompt('Короткий опис:') || '';

      await fetch('/api/admin/gallery', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: file.type.startsWith('video') ? 'video' : 'image',
          src: data.url,
          title,
          subtitle,
        }),
      });
      onChanged();
    } catch {
      alert('Не вдалося завантажити файл.');
    } finally {
      setUploading(false);
    }
  };

  const remove = async (id: number) => {
    if (!confirm('Видалити це медіа?')) return;
    await fetch('/api/admin/gallery', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    });
    onChanged();
  };

  return (
    <div>
      <div className="toolbar">
        <label className="mini-btn active" style={{ cursor: 'pointer' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <IconPlus size={14} /> {uploading ? 'Завантаження…' : 'Додати медіа'}
          </span>
          <input
            type="file"
            accept="image/*,video/mp4"
            style={{ display: 'none' }}
            onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])}
          />
        </label>
      </div>

      {gallery.length === 0 ? (
        <div className="empty-state">Галерея порожня.</div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: 14 }}>
          {gallery.map((item) => (
            <div
              key={item.id}
              className="gallery-card-item"
              style={{ position: 'relative', aspectRatio: item.type === 'video' ? '9/16' : '4/5', background: '#000' }}
            >
              {item.type === 'image' ? (
                <img src={item.src} alt={item.title || ''} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
              ) : (
                <video src={item.src} muted loop autoPlay playsInline style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
              )}
              <div
                style={{
                  position: 'absolute',
                  inset: 'auto 0 0 0',
                  background: 'linear-gradient(180deg, transparent, rgba(0,0,0,0.9))',
                  padding: 12,
                }}
              >
                <div style={{ fontSize: 13, fontWeight: 700, color: '#fff' }}>{item.title || 'Без назви'}</div>
                <div style={{ fontSize: 11.5, color: 'rgba(255,255,255,0.7)', marginBottom: 8 }}>{item.subtitle}</div>
                <button className="mini-btn danger" style={{ width: '100%' }} onClick={() => remove(item.id)}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, justifyContent: 'center' }}>
                    <IconTrash size={12} /> Видалити
                  </span>
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

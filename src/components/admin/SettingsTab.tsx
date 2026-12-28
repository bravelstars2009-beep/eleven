"use client";
import { useEffect, useState } from 'react';
import { IconMap, IconBell, IconTelegram, IconCheck, IconSparkles } from '@/components/Icons';

const VAPID_PUBLIC =
  'BIaIjCGcaiJfKgttkCJk7Go4UPfCn3yx2Czl02L5QHkEOwJ9b0r4nxB5QZ-HKWEzki5owK1D5bTaRorqtVftpqc';

function urlBase64ToUint8Array(base64String: string) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(base64);
  const output = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; ++i) output[i] = raw.charCodeAt(i);
  return output;
}

export function SettingsTab({
  settings,
  setSettings,
  barbers,
  onSave,
  saving,
}: {
  settings: any;
  setSettings: (s: any) => void;
  barbers: any[];
  onSave: () => void;
  saving: boolean;
}) {
  const [pushState, setPushState] = useState<string | null>(null);
  const set = (changes: Record<string, any>) => setSettings({ ...settings, ...changes });

  const enablePush = async () => {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
      setPushState('Браузер не підтримує Push-сповіщення.');
      return;
    }
    try {
      const reg = await navigator.serviceWorker.ready;
      let sub = await reg.pushManager.getSubscription();
      if (!sub) {
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC),
        });
      }
      await fetch('/api/push/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ subscription: sub, role: 'admin' }),
      });
      setPushState('Дозвіл надано. Сповіщення надходитимуть на цей пристрій.');
    } catch {
      setPushState('Не вдалося. Перевірте дозволи сайту в налаштуваннях браузера.');
    }
  };

  return (
    <div style={{ display: 'grid', gap: 18, maxWidth: 780 }}>
      <div className="card">
        <div className="card-title">Контакти на сайті</div>
        <div className="form-row">
          <div className="form-field">
            <label>Телефон</label>
            <input className="field" value={settings.phone} onChange={(e) => set({ phone: e.target.value })} />
          </div>
          <div className="form-field">
            <label>Email</label>
            <input className="field" value={settings.email} onChange={(e) => set({ email: e.target.value })} />
          </div>
          <div className="form-field" style={{ gridColumn: '1 / -1' }}>
            <label>Адреса</label>
            <input className="field" value={settings.address} onChange={(e) => set({ address: e.target.value })} />
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-title">
          <IconMap size={16} /> Геолокація для нагадувань
        </div>
        <p className="card-hint" style={{ marginBottom: 14 }}>
          За дві години до візиту бот надсилає клієнту нагадування. Якщо вказати координати — разом із ним прилетить
          точка на карті та кнопка «Прокласти маршрут».
        </p>
        <div className="form-row">
          <div className="form-field">
            <label>Широта (lat)</label>
            <input className="field" placeholder="50.4501" value={settings.map_lat} onChange={(e) => set({ map_lat: e.target.value })} />
          </div>
          <div className="form-field">
            <label>Довгота (lng)</label>
            <input className="field" placeholder="30.5234" value={settings.map_lng} onChange={(e) => set({ map_lng: e.target.value })} />
          </div>
          <div className="form-field" style={{ gridColumn: '1 / -1' }}>
            <label>Посилання на карту (необовʼязково)</label>
            <input
              className="field"
              placeholder="https://maps.google.com/?q=..."
              value={settings.map_url}
              onChange={(e) => set({ map_url: e.target.value })}
            />
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-title">Головна сторінка та сезонне оформлення</div>
        <div className="form-field" style={{ marginBottom: 14 }}>
          <label>Святкова тема головної сторінки</label>
          <select
            className="field"
            value={settings.festive_theme || 'new_year'}
            onChange={(e) => set({ festive_theme: e.target.value })}
          >
            <option value="new_year">Новорічна (гірлянда, сніг, зимове сяйво)</option>
            <option value="none">Класична (без сезонних ефектів)</option>
          </select>
          <span className="field-hint">
            Вимкніть після свят одним кліком — дизайн повернеться до класичного темного стилю.
          </span>
        </div>
        <div className="form-field" style={{ marginBottom: 14 }}>
          <label>Заголовок (можна вживати &lt;br/&gt; та &lt;em&gt;курсив&lt;/em&gt;)</label>
          <input className="field" value={settings.hero_title} onChange={(e) => set({ hero_title: e.target.value })} />
        </div>
        <div className="form-field">
          <label>Опис під заголовком</label>
          <textarea className="field" value={settings.hero_description} onChange={(e) => set({ hero_description: e.target.value })} />
        </div>
      </div>

      <div className="card">
        <div className="card-title">Графік роботи салону</div>
        <div className="form-field" style={{ marginBottom: 14 }}>
          <label>Доступні години для запису (через кому)</label>
          <input
            className="field"
            placeholder="10:00, 11:00, 12:00…"
            value={settings.time_slots}
            onChange={(e) => set({ time_slots: e.target.value })}
          />
        </div>
        <div className="form-field">
          <label>Глобальні вихідні (YYYY-MM-DD через кому)</label>
          <input
            className="field"
            placeholder="2026-12-31, 2027-01-01"
            value={settings.days_off}
            onChange={(e) => set({ days_off: e.target.value })}
          />
        </div>
      </div>

      <div className="card">
        <div className="card-title">
          <IconBell size={16} /> Push-сповіщення адміністратора
        </div>
        <p className="card-hint" style={{ marginBottom: 14 }}>
          Системні сповіщення про нові записи в рядок стану телефона чи компʼютера. Дозвіл потрібно надати на кожному
          пристрої окремо.
        </p>
        <button className="mini-btn active" onClick={enablePush} style={{ marginBottom: 14 }}>
          Надати дозвіл на цьому пристрої
        </button>
        {pushState && (
          <p className="card-hint" style={{ color: 'var(--accent-strong)' }}>
            {pushState}
          </p>
        )}

        <div className="form-field" style={{ marginTop: 14 }}>
          <label>Для яких записів надсилати Push</label>
          <label className="option-row">
            <input
              type="radio"
              name="pushFilter"
              checked={!settings.admin_push_filter || settings.admin_push_filter === 'all'}
              onChange={() => set({ admin_push_filter: 'all' })}
            />
            <div className="option-title">Усі майстри</div>
          </label>
          {barbers.map((b) => (
            <label className="option-row" key={b.id}>
              <input
                type="radio"
                name="pushFilter"
                checked={String(settings.admin_push_filter) === String(b.id)}
                onChange={() => set({ admin_push_filter: String(b.id) })}
              />
              <div>
                <div className="option-title">{b.name}</div>
                <div className="option-hint">{b.title}</div>
              </div>
            </label>
          ))}
        </div>
      </div>

      <div className="card">
        <div className="card-title">
          <IconTelegram size={16} /> Автоматизація в Telegram
        </div>
        <p className="card-hint" style={{ marginBottom: 12 }}>
          Працює без SMS і без абонплати — усе через бота, до якого клієнт привʼязується під час верифікації.
        </p>
        <ul style={{ listStyle: 'none', display: 'grid', gap: 10, fontSize: 13.5, color: 'var(--ink-soft)' }}>
          {[
            'Підтвердження візиту одразу після запису',
            'Нагадування за 2 години з адресою та точкою на карті',
            'Запит оцінки від 1 до 5 через годину після візиту',
            'Сигнал адміністрації при оцінці 3 і нижче',
            'Сповіщення «Пора замовляти» при критичному залишку на складі',
          ].map((line) => (
            <li key={line} style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
              <span style={{ color: 'var(--ok)', marginTop: 2 }}>
                <IconCheck size={14} />
              </span>
              {line}
            </li>
          ))}
        </ul>
        <div className="form-field" style={{ marginTop: 18 }}>
          <label>Нагадувати розрахувати майстрів — число місяця</label>
          <input
            className="field"
            type="number"
            min={1}
            max={28}
            placeholder="Порожньо — не нагадувати"
            value={settings.payroll_reminder_day}
            onChange={(e) => set({ payroll_reminder_day: e.target.value })}
          />
          <p className="card-hint" style={{ marginTop: 8 }}>
            У вказаний день бот надішле вам список майстрів із сумами до видачі. Сама виплата
            лишається за вами: гроші з каси має випускати той, хто бачив, що їх фактично віддали.
          </p>
        </div>

        <p className="card-hint" style={{ marginTop: 14 }}>
          Розсилки запускає планувальник: викликайте <code>/api/cron/notifications</code> кожні 15–30 хвилин
          (Render Cron Job або cron-job.org). Повторні виклики безпечні — кожне повідомлення надсилається лише раз.
        </p>
      </div>

      <AiSettingsCard />

      <WidgetCard barbers={barbers} />

      <button className="btn-primary" onClick={onSave} disabled={saving}>
        {saving ? 'Збереження…' : 'Зберегти всі налаштування'}
      </button>
    </div>
  );
}

/**
 * Віджет онлайн-запису для чужого сайту. Барбер копіює готовий рядок
 * і вставляє його собі — записи падають у той самий журнал із міткою «віджет».
 */
function WidgetCard({ barbers }: { barbers: any[] }) {
  const [theme, setTheme] = useState('dark');
  const [accent, setAccent] = useState('#C9A227');
  const [barber, setBarber] = useState('');
  const [copied, setCopied] = useState('');

  const origin = typeof window === 'undefined' ? '' : window.location.origin;
  const params = new URLSearchParams({ theme });
  if (accent) params.set('accent', accent);
  if (barber) params.set('barber', barber);
  const url = `${origin}/widget?${params.toString()}`;

  const iframe = `<iframe src="${url}" style="width:100%;max-width:560px;height:760px;border:0;border-radius:14px" title="Онлайн-запис"></iframe>`;

  const copy = (text: string, what: string) => {
    navigator.clipboard?.writeText(text);
    setCopied(what);
    setTimeout(() => setCopied(''), 2500);
  };

  return (
    <div className="card">
      <div className="card-title">Віджет онлайн-запису</div>
      <p className="card-hint" style={{ marginBottom: 16 }}>
        Вставте цей код на будь-який сайт — Tilda, WordPress, Wix. Клієнт запишеться прямо там, без
        реєстрації: досить імені й телефону. Запис одразу зʼявиться у вашому журналі з міткою «віджет».
        Посиланням можна ділитися в Instagram — воно відкриється як окрема сторінка.
      </p>

      <div className="form-row">
        <div className="form-field">
          <label>Тема</label>
          <select className="field" value={theme} onChange={(e) => setTheme(e.target.value)}>
            <option value="dark">Темна</option>
            <option value="light">Світла</option>
          </select>
        </div>
        <div className="form-field">
          <label>Колір кнопок</label>
          <input className="field" type="color" value={accent} onChange={(e) => setAccent(e.target.value)} />
        </div>
        <div className="form-field">
          <label>Тільки один майстер</label>
          <select className="field" value={barber} onChange={(e) => setBarber(e.target.value)}>
            <option value="">Усі майстри</option>
            {barbers.map((b) => (
              <option key={b.id} value={String(b.id)}>
                {b.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="form-field" style={{ marginBottom: 12 }}>
        <label>Код для вставки на сайт</label>
        <textarea className="field" rows={3} readOnly value={iframe} onFocus={(e) => e.target.select()} />
      </div>

      <div className="row-actions">
        <button className="mini-btn" onClick={() => copy(iframe, 'code')}>
          {copied === 'code' ? (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <IconCheck size={13} /> Скопійовано
            </span>
          ) : (
            'Копіювати код'
          )}
        </button>
        <button className="mini-btn" onClick={() => copy(url, 'link')}>
          {copied === 'link' ? (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <IconCheck size={13} /> Скопійовано
            </span>
          ) : (
            'Копіювати посилання'
          )}
        </button>
        <a className="mini-btn" href={url} target="_blank" rel="noreferrer">
          Відкрити віджет
        </a>
      </div>
    </div>
  );
}

/** Налаштування вбудованого ШІ-асистента Eleven AI. */
function AiSettingsCard() {
  const [engineMode, setEngineMode] = useState<'auto' | 'primary' | 'secondary'>('auto');
  const [model, setModel] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [primaryApiKey, setPrimaryApiKey] = useState('');
  const [secondaryApiKey, setSecondaryApiKey] = useState('');
  const [status, setStatus] = useState<{
    configured: boolean;
    engineMode?: 'auto' | 'primary' | 'secondary';
    customModel?: string;
    baseUrl?: string;
    primaryKey?: { configured: boolean; source: string };
    secondaryKey?: { configured: boolean; source: string };
    subscription?: {
      active: boolean;
      expired: boolean;
      paused: boolean;
      unlimited: boolean;
      untilFormatted: string | null;
      daysLeft: number | null;
      message: string | null;
    };
  } | null>(null);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/admin/ai/config', { cache: 'no-store' });
        if (!res.ok || cancelled) return;
        const d = await res.json();
        if (cancelled) return;
        setStatus(d);
        setEngineMode(d.engineMode || 'auto');
        setModel(d.customModel || '');
        setBaseUrl(d.baseUrl || '');
      } catch {
        /* silent */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const saveConfig = async () => {
    setSaving(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/admin/ai/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          engineMode,
          model,
          baseUrl,
          primaryApiKey: primaryApiKey.trim() || undefined,
          secondaryApiKey: secondaryApiKey.trim() || undefined,
        }),
      });
      const d = await res.json();
      if (!res.ok) {
        setFeedback({ ok: false, text: d.error || 'Не вдалося зберегти' });
        return;
      }
      setStatus(d);
      setPrimaryApiKey('');
      setSecondaryApiKey('');
      setFeedback({ ok: true, text: 'Налаштування Eleven AI збережено (ключ зберігається закрито на сервері).' });
    } catch {
      setFeedback({ ok: false, text: 'Помилка мережі' });
    } finally {
      setSaving(false);
    }
  };

  const testConnection = async () => {
    setTesting(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/admin/ai/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'test' }),
      });
      const d = await res.json();
      if (d.ok) {
        setFeedback({ ok: true, text: '✓ Eleven AI активний і готовий до роботи.' });
      } else {
        setFeedback({ ok: false, text: d.error || 'Перевірка не пройшла' });
      }
    } catch {
      setFeedback({ ok: false, text: 'Помилка мережі при перевірці' });
    } finally {
      setTesting(false);
    }
  };

  const sub = status?.subscription;

  return (
    <div className="card">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 8 }}>
        <div className="card-title" style={{ marginBottom: 0 }}>
          <IconSparkles size={16} /> Eleven AI (Telegram + веб-чат)
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          {sub && (
            !sub.active ? (
              <span className="badge warn">Підписка завершена</span>
            ) : sub.unlimited ? (
              <span className="badge ok">Підписка: Безліміт</span>
            ) : sub.untilFormatted ? (
              <span className={sub.daysLeft !== null && sub.daysLeft <= 3 ? 'badge warn' : 'badge ok'}>
                Підписка до {sub.untilFormatted}
              </span>
            ) : null
          )}
          {status?.configured ? (
            <span className="badge ok">✓ Активний</span>
          ) : (
            <span className="badge warn">Потрібен ключ доступу</span>
          )}
        </div>
      </div>

      {sub && !sub.active && (
        <p className="card-hint" style={{ marginBottom: 12, color: 'var(--warn)' }} role="alert">
          ⏳ {sub.paused ? 'Доступ до Eleven AI призупинено.' : 'Підписка на Eleven AI завершилась.'} Для продовження
          оплатіть наступний місяць та зверніться до{' '}
          <a
            href="https://t.me/MitsuSane"
            target="_blank"
            rel="noopener noreferrer"
            style={{ color: 'var(--accent-strong)', textDecoration: 'underline' }}
          >
            @MitsuSane
          </a>
          .
        </p>
      )}

      <p className="card-hint" style={{ marginBottom: 14 }}>
        Керує графіком, годинами, вихідними, записами та прайсом у Telegram-боті та на окремій сторінці «ШІ».
        Ключ доступу зберігається в закритому серверному сховищі й ніколи не передається у браузер.
      </p>

      <div className="form-row">
        <div className="form-field">
          <label htmlFor="ai-engine-select">Режим рушія</label>
          <select
            id="ai-engine-select"
            className="field"
            value={engineMode}
            onChange={(e) => setEngineMode(e.target.value as 'auto' | 'primary' | 'secondary')}
          >
            <option value="auto">Автоматичний (рекомендовано)</option>
            <option value="primary">Основне ядро (Eleven Core)</option>
            <option value="secondary">Альтернативне ядро (сумісний шлюз)</option>
          </select>
        </div>
        <div className="form-field">
          <label htmlFor="ai-model-input">Версія ядра (необовʼязково)</label>
          <input
            id="ai-model-input"
            className="field"
            placeholder="Автоматично"
            value={model}
            onChange={(e) => setModel(e.target.value)}
          />
        </div>
      </div>

      <div className="form-row">
        <div className="form-field">
          <label htmlFor="ai-primary-key">
            Основний ключ доступу{' '}
            {status?.primaryKey?.configured && (
              <span className="badge ok" style={{ marginLeft: 6 }}>
                Задано ({status.primaryKey.source === 'env' ? 'Сервер' : 'БД'})
              </span>
            )}
          </label>
          <input
            id="ai-primary-key"
            type="password"
            className="field"
            autoComplete="new-password"
            placeholder={status?.primaryKey?.configured ? '•••••••• (введіть новий, щоб замінити)' : 'Вставте ключ доступу…'}
            value={primaryApiKey}
            onChange={(e) => setPrimaryApiKey(e.target.value)}
          />
        </div>

        <div className="form-field">
          <label htmlFor="ai-secondary-key">
            Резервний ключ доступу (необовʼязково){' '}
            {status?.secondaryKey?.configured && (
              <span className="badge ok" style={{ marginLeft: 6 }}>
                Задано ({status.secondaryKey.source === 'env' ? 'Сервер' : 'БД'})
              </span>
            )}
          </label>
          <input
            id="ai-secondary-key"
            type="password"
            className="field"
            autoComplete="new-password"
            placeholder={status?.secondaryKey?.configured ? '•••••••• (введіть новий, щоб замінити)' : 'Вставте резервний ключ…'}
            value={secondaryApiKey}
            onChange={(e) => setSecondaryApiKey(e.target.value)}
          />
        </div>
      </div>

      {engineMode === 'secondary' && (
        <div className="form-field" style={{ marginBottom: 14 }}>
          <label htmlFor="ai-base-url">Адреса шлюзу (Base URL, необовʼязково)</label>
          <input
            id="ai-base-url"
            className="field"
            placeholder="https://api.example.com/v1"
            value={baseUrl}
            onChange={(e) => setBaseUrl(e.target.value)}
          />
        </div>
      )}

      <div className="row-actions" style={{ marginTop: 6 }}>
        <button type="button" className="mini-btn active" onClick={saveConfig} disabled={saving}>
          {saving ? 'Збереження…' : 'Зберегти налаштування'}
        </button>
        <button type="button" className="mini-btn" onClick={testConnection} disabled={testing}>
          {testing ? 'Перевіряю…' : 'Перевірити підключення'}
        </button>
      </div>

      {feedback && (
        <p className="card-hint" style={{ marginTop: 10, color: feedback.ok ? 'var(--ok)' : 'var(--danger)' }}>
          {feedback.text}
        </p>
      )}
    </div>
  );
}

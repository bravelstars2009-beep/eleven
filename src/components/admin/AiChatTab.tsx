"use client";

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  IconAlert,
  IconCheck,
  IconClose,
  IconPlus,
  IconRefresh,
  IconSparkles,
  IconTelegram,
  IconTrash,
} from '@/components/Icons';

interface ExecutedAction {
  tool: string;
  label: string;
  ok: boolean;
  mutated?: boolean;
}

interface PendingConfirmation {
  token: string;
  toolName: string;
  summary: string;
}

interface MessageItem {
  id: number | string;
  role: 'user' | 'assistant';
  content: string;
  actions: ExecutedAction[];
  pendingConfirmation: PendingConfirmation | null;
  model: string | null;
  createdAt: string;
}

interface ConversationItem {
  id: number;
  title: string;
  channel: 'web' | 'telegram';
  updatedAt: string;
  messageCount: number;
}

const ADMIN_PROMPTS = [
  'Закрий 11:45 у вівторок для Лілії',
  'На 30 число закрий день для Катерини',
  'Відкрий усі дні на наступні 14 днів',
  'Покажи прайс і зміни ціну або опис послуги',
  'Яка виручка і скільки записів на сьогодні?',
  'Перевір критичні залишки на складі',
];

const MASTER_PROMPTS = [
  '11:45 закрий будь ласка у вівторок',
  'На 30 число закрий будь ласка день',
  'Відкрий усі дні',
  'Хто записаний до мене на сьогодні і завтра?',
  'Скільки я заробив(ла) за цей місяць?',
  'Запиши клієнта Олега на завтра о 15:00',
];

function formatShortTime(iso: string) {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleString('uk-UA', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

export function AiChatTab({
  onMutated,
  onOpenSettings,
  compact = false,
}: {
  onMutated?: () => void;
  onOpenSettings?: () => void;
  compact?: boolean;
}) {
  const [config, setConfig] = useState<{ configured: boolean; provider: string | null; model: string }>({
    configured: true,
    provider: null,
    model: '',
  });
  const [actor, setActor] = useState<{ role: string; roleLabel: string; name: string } | null>(null);
  const [conversations, setConversations] = useState<ConversationItem[]>([]);
  const [activeId, setActiveId] = useState<number | null>(null);
  const [messages, setMessages] = useState<MessageItem[]>([]);

  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [confirmingToken, setConfirmingToken] = useState<string | null>(null);
  const [input, setInput] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [liveStatus, setLiveStatus] = useState('');
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const formRef = useRef<HTMLFormElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const tmpSeqRef = useRef(0);
  const inputId = useId();

  const loadChat = useCallback(async (convId?: number | null) => {
    setLoading(true);
    setError(null);
    try {
      const qs = convId ? `?conversationId=${convId}` : '';
      const res = await fetch(`/api/admin/ai${qs}`, { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Не вдалося завантажити чат ШІ');
        return;
      }
      setConfig(data.config || { configured: false, provider: null, model: '' });
      setActor(data.actor || null);
      setConversations(data.conversations || []);
      setActiveId(data.activeConversationId ?? null);
      setMessages(data.messages || []);
    } catch {
      setError('Помилка мережі при завантаженні історії чату.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/admin/ai', { cache: 'no-store' });
        const data = await res.json();
        if (cancelled) return;
        if (!res.ok) {
          setError(data.error || 'Не вдалося завантажити чат ШІ');
          return;
        }
        setConfig(data.config || { configured: false, provider: null, model: '' });
        setActor(data.actor || null);
        setConversations(data.conversations || []);
        setActiveId(data.activeConversationId ?? null);
        setMessages(data.messages || []);
      } catch {
        if (!cancelled) setError('Помилка мережі при завантаженні історії чату.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length, sending]);

  const startNewChat = () => {
    setActiveId(null);
    setMessages([]);
    setError(null);
    setSidebarOpen(false);
  };

  const selectConversation = (id: number) => {
    setSidebarOpen(false);
    loadChat(id);
  };

  const removeConversation = async (id: number) => {
    const res = await fetch(`/api/admin/ai?id=${id}`, { method: 'DELETE' });
    if (!res.ok) return;
    const data = await res.json();
    const nextList: ConversationItem[] = data.conversations || [];
    setConversations(nextList);
    if (activeId === id) {
      if (nextList[0]) {
        loadChat(nextList[0].id);
      } else {
        setActiveId(null);
        setMessages([]);
      }
    }
  };

  const sendMessage = async (textOverride?: string) => {
    const text = (textOverride ?? input).trim();
    if (!text || sending) return;

    setInput('');
    setError(null);
    setSending(true);

    tmpSeqRef.current += 1;
    const optimisticUser: MessageItem = {
      id: `tmp-${tmpSeqRef.current}`,
      role: 'user',
      content: text,
      actions: [],
      pendingConfirmation: null,
      model: null,
      createdAt: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimisticUser]);

    try {
      const res = await fetch('/api/admin/ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: text,
          conversationId: activeId,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Не вдалося виконати запит.');
        setMessages((prev) => prev.filter((m) => m.id !== optimisticUser.id));
        setInput(text);
        return;
      }

      setActiveId(data.conversationId);
      if (Array.isArray(data.conversations)) {
        setConversations(data.conversations);
      }
      setMessages((prev) => [
        ...prev.map((m) => (m.id === optimisticUser.id ? { ...m, id: data.userMessageId } : m)),
        data.assistantMessage,
      ]);
      setLiveStatus('ШІ-асистент відповів.');
      if (data.mutated) {
        onMutated?.();
      }
    } catch {
      setError('Немає звʼязку із сервером. Спробуйте ще раз.');
      setMessages((prev) => prev.filter((m) => m.id !== optimisticUser.id));
      setInput(text);
    } finally {
      setSending(false);
    }
  };

  const handleConfirmation = async (token: string, decision: 'confirm' | 'cancel') => {
    if (confirmingToken) return;
    setConfirmingToken(token);
    setError(null);
    try {
      const res = await fetch('/api/admin/ai', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, decision }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Не вдалося обробити підтвердження');
        return;
      }
      if (Array.isArray(data.messages) && data.messages.length > 0) {
        setMessages(data.messages);
      } else {
        await loadChat(activeId);
      }
      setLiveStatus(decision === 'confirm' ? 'Дію підтверджено та виконано.' : 'Дію скасовано.');
      if (data.mutated) {
        onMutated?.();
      }
    } catch {
      setError('Помилка мережі при підтвердженні.');
    } finally {
      setConfirmingToken(null);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    sendMessage();
  };

  // IME-safe Enter-to-submit (з fallback keyCode === 229 для Safari)
  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (e.nativeEvent.isComposing || e.keyCode === 229) return;
      formRef.current?.requestSubmit();
    }
  };

  const isMaster = actor?.role === 'master';
  const prompts = isMaster ? MASTER_PROMPTS : ADMIN_PROMPTS;

  return (
    <div className={`ai-shell ${compact ? 'compact' : ''}`}>
      {/* ─── Ліва панель історії чатів ─── */}
      <aside className={`ai-sidebar ${sidebarOpen ? 'open' : ''}`} aria-label="Історія чатів ШІ">
        <div className="ai-sidebar-head">
          <button type="button" className="mini-btn active" style={{ flex: 1 }} onClick={startNewChat}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, justifyContent: 'center' }}>
              <IconPlus size={14} /> Новий чат
            </span>
          </button>
          <button
            type="button"
            className="mini-btn ai-mobile-close"
            onClick={() => setSidebarOpen(false)}
            aria-label="Закрити історію чатів"
          >
            <IconClose size={14} />
          </button>
        </div>

        <div className="ai-conv-list">
          {loading && conversations.length === 0 ? (
            <div className="ai-empty-list">Завантаження історії…</div>
          ) : conversations.length === 0 ? (
            <div className="ai-empty-list">
              Історія зʼявиться після першого повідомлення. Чати з Telegram також зберігаються тут.
            </div>
          ) : (
            conversations.map((c) => {
              const active = c.id === activeId;
              return (
                <div key={c.id} className={`ai-conv-row ${active ? 'active' : ''}`}>
                  <button
                    type="button"
                    className="ai-conv-btn"
                    onClick={() => selectConversation(c.id)}
                  >
                    <div className="ai-conv-title">{c.title}</div>
                    <div className="ai-conv-meta">
                      {c.channel === 'telegram' ? (
                        <span className="ai-chan-pill tg">
                          <IconTelegram size={11} /> Telegram
                        </span>
                      ) : (
                        <span className="ai-chan-pill">Веб</span>
                      )}
                      <span>{formatShortTime(c.updatedAt)}</span>
                    </div>
                  </button>
                  <button
                    type="button"
                    className="ai-conv-del"
                    onClick={() => removeConversation(c.id)}
                    aria-label={`Видалити чат ${c.title}`}
                    title="Видалити чат"
                  >
                    <IconTrash size={13} />
                  </button>
                </div>
              );
            })
          )}
        </div>
      </aside>

      {/* ─── Основне вікно чату ─── */}
      <div className="ai-main">
        <div className="ai-topbar">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
            <button
              type="button"
              className="mini-btn ai-mobile-toggle"
              onClick={() => setSidebarOpen((v) => !v)}
            >
              Історія ({conversations.length})
            </button>
            <div className="ai-topbar-title">
              <span className="ai-spark-badge" aria-hidden="true">
                <IconSparkles size={14} />
              </span>
              <div style={{ minWidth: 0 }}>
                <div className="ai-title-text">Автономний ШІ-асистент</div>
                <div className="ai-sub-text">
                  {actor?.roleLabel ? `${actor.roleLabel} · ` : ''}
                  {isMaster ? 'Ваш графік, записи та зарплата' : 'Повне керування салоном і прайсом'}
                </div>
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            {config.configured ? (
              <span className="badge ok">{config.model || 'ШІ активний'}</span>
            ) : (
              <span className="badge warn">Ключ API не налаштовано</span>
            )}
            <button
              type="button"
              className="mini-btn"
              onClick={() => loadChat(activeId)}
              aria-label="Оновити історію чату"
              title="Оновити"
            >
              <IconRefresh size={13} />
            </button>
          </div>
        </div>

        {!config.configured && (
          <div className="ai-banner-warn" role="alert">
            <IconAlert size={16} />
            <div style={{ flex: 1 }}>
              <strong>ШІ ще не підключено.</strong> Додайте ключ <code>GEMINI_API_KEY</code> (Google AI Studio) або{' '}
              <code>OPENAI_API_KEY</code> у налаштуваннях Render чи в адмінці → «Налаштування» → «ШІ-асистент».
            </div>
            {onOpenSettings && (
              <button type="button" className="mini-btn active" onClick={onOpenSettings}>
                Відкрити налаштування
              </button>
            )}
          </div>
        )}

        <div className="ai-messages">
          {messages.length === 0 && !loading ? (
            <div className="ai-welcome">
              <div className="ai-welcome-icon" aria-hidden="true">
                <IconSparkles size={24} />
              </div>
              <h2 className="ai-welcome-title">Напишіть задачу звичайними словами</h2>
              <p className="ai-welcome-sub">
                Асистент працює синхронно тут і в Telegram-боті: закриває й відкриває години або дні, керує
                записами{isMaster ? ' та показує ваш заробіток.' : ', додає й змінює послуги, ціни, описи, картки клієнтів і налаштування.'}
              </p>

              <div className="ai-prompt-grid">
                {prompts.map((p) => (
                  <button
                    key={p}
                    type="button"
                    className="ai-prompt-chip"
                    onClick={() => sendMessage(p)}
                    disabled={sending || !config.configured}
                  >
                    {p}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((m) => (
              <div key={m.id} className={`ai-msg ${m.role}`}>
                <div className="ai-msg-bubble">
                  {m.actions && m.actions.length > 0 && (
                    <div className="ai-actions-list">
                      {m.actions.map((act, i) => (
                        <span key={`${m.id}-act-${i}`} className={`ai-action-pill ${act.mutated ? 'mutated' : ''}`}>
                          {act.ok ? <IconCheck size={11} /> : <IconAlert size={11} />}
                          <span>{act.label}</span>
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="ai-msg-text">{m.content}</div>

                  {m.pendingConfirmation && (
                    <div className="ai-confirm-box">
                      <div className="ai-confirm-head">
                        <IconAlert size={15} /> Потрібне підтвердження
                      </div>
                      <p className="ai-confirm-summary">{m.pendingConfirmation.summary}</p>
                      <div className="ai-confirm-btns">
                        <button
                          type="button"
                          className="mini-btn active"
                          disabled={confirmingToken === m.pendingConfirmation.token}
                          onClick={() => handleConfirmation(m.pendingConfirmation!.token, 'confirm')}
                        >
                          {confirmingToken === m.pendingConfirmation.token ? 'Виконую…' : 'Підтвердити дію'}
                        </button>
                        <button
                          type="button"
                          className="mini-btn danger"
                          disabled={confirmingToken === m.pendingConfirmation.token}
                          onClick={() => handleConfirmation(m.pendingConfirmation!.token, 'cancel')}
                        >
                          Скасувати
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="ai-msg-meta">
                    <span>{formatShortTime(m.createdAt)}</span>
                    {m.model && <span>· {m.model}</span>}
                  </div>
                </div>
              </div>
            ))
          )}

          {sending && (
            <div className="ai-msg assistant" role="progressbar" aria-label="ШІ-асистент обробляє запит">
              <div className="ai-msg-bubble ai-thinking">
                <span className="ai-dot" />
                <span className="ai-dot" />
                <span className="ai-dot" />
                <span>Виконую запит…</span>
              </div>
            </div>
          )}
          <div ref={endRef} />
        </div>

        <div className="visually-hidden" aria-live="polite" aria-atomic="true">
          {liveStatus}
        </div>

        {error && (
          <div className="ai-error-bar" role="alert">
            <span>{error}</span>
            <button type="button" onClick={() => setError(null)} aria-label="Закрити помилку">
              <IconClose size={14} />
            </button>
          </div>
        )}

        <form ref={formRef} className="ai-composer" onSubmit={handleSubmit}>
          <label htmlFor={inputId} className="visually-hidden">
            Повідомлення ШІ-асистенту
          </label>
          <textarea
            id={inputId}
            className="ai-textarea"
            rows={1}
            placeholder={
              isMaster
                ? 'Наприклад: «11:45 закрий у вівторок» або «на 30 закрий день»…'
                : 'Наприклад: «Закрий 11:45 у вівторок» або «Зміни ціну стрижки на 750 грн»…'
            }
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            disabled={sending}
          />
          <button
            type="submit"
            className="btn-primary ai-send-btn"
            disabled={sending || !input.trim()}
          >
            {sending ? '…' : 'Надіслати'}
          </button>
        </form>
      </div>
    </div>
  );
}

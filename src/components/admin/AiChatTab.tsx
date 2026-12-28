"use client";

import { Fragment, useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  IconAlert,
  IconCheck,
  IconClose,
  IconCopy,
  IconMic,
  IconPlus,
  IconRefresh,
  IconSparkles,
  IconTelegram,
  IconTrash,
} from '@/components/Icons';

interface BrowserSpeechRecognitionEvent {
  results: ArrayLike<{ 0?: { transcript?: string } }>;
}

interface BrowserSpeechRecognition {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((e: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type BrowserSpeechCtor = new () => BrowserSpeechRecognition;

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
  createdAt: string;
}

interface ConversationItem {
  id: number;
  title: string;
  channel: 'web' | 'telegram';
  updatedAt: string;
  messageCount: number;
}

interface QuickChip {
  label: string;
  mode: 'send' | 'prefill';
  text: string;
}

interface SubscriptionInfo {
  active: boolean;
  expired: boolean;
  paused: boolean;
  unlimited: boolean;
  until: string | null;
  untilFormatted: string | null;
  daysLeft: number | null;
  message: string | null;
}

const ADMIN_WELCOME_PROMPTS = [
  { title: 'Закрити точний час', text: 'Закрий 11:45 у вівторок для Лілії' },
  { title: 'Закрити цілий день', text: 'На 30 число закрий день для Катерини' },
  { title: 'Відкрити графік', text: 'Відкрий усі дні на наступні 14 днів' },
  { title: 'Змінити прайс', text: 'Покажи актуальний прайс послуг' },
  { title: 'Зведення салону', text: 'Яка виручка і скільки записів на сьогодні?' },
  { title: 'Залишки складу', text: 'Перевір критичні залишки на складі' },
];

const MASTER_WELCOME_PROMPTS = [
  { title: 'Закрити точний час', text: '11:45 закрий будь ласка у вівторок' },
  { title: 'Закрити день', text: 'На 30 число закрий будь ласка день' },
  { title: 'Відкрити всі дні', text: 'Відкрий усі дні' },
  { title: 'Мої записи', text: 'Хто записаний до мене на сьогодні і завтра?' },
  { title: 'Мій заробіток', text: 'Скільки я заробив(ла) за цей місяць?' },
  { title: 'Швидкий запис', text: 'Запиши клієнта Олега на завтра о 15:00' },
];

const ADMIN_QUICK_CHIPS: QuickChip[] = [
  { label: 'Зведення дня', mode: 'send', text: 'Яка виручка і скільки записів на сьогодні?' },
  { label: 'Закрити час…', mode: 'prefill', text: 'Закрий час ' },
  { label: 'Закрити день…', mode: 'prefill', text: 'Закрий день на ' },
  { label: 'Відкрити дні…', mode: 'prefill', text: 'Відкрий усі дні для ' },
  { label: 'Прайс', mode: 'send', text: 'Покажи актуальний прайс послуг' },
  { label: 'Склад', mode: 'send', text: 'Перевір критичні залишки на складі' },
];

const MASTER_QUICK_CHIPS: QuickChip[] = [
  { label: 'Мій графік', mode: 'send', text: 'Хто записаний до мене на сьогодні і завтра?' },
  { label: 'Закрити час…', mode: 'prefill', text: 'Закрий мені ' },
  { label: 'Закрити день…', mode: 'prefill', text: 'Закрий мені день на ' },
  { label: 'Відкрити всі дні', mode: 'send', text: 'Відкрий усі дні' },
  { label: 'Заробіток', mode: 'send', text: 'Скільки я заробив(ла) за цей місяць?' },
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

function formatClockOnly(iso: string) {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

function formatTimer(sec: number) {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function pickSupportedAudioMime(): string {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') return '';
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
    'audio/ogg',
  ];
  return candidates.find((c) => MediaRecorder.isTypeSupported(c)) || '';
}

/** Безпечний рендер жирного (**текст**) і моноширинного (`код`) тексту без dangerouslySetInnerHTML. */
function renderFormattedText(text: string) {
  const tokens = text.split(/(\*\*[^*\n]+\*\*|`[^`\n]+`)/g);
  return tokens.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return <strong key={idx}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code key={idx} className="ai-inline-code">
          {part.slice(1, -1)}
        </code>
      );
    }
    return <Fragment key={idx}>{part}</Fragment>;
  });
}

export function AiChatTab({
  onMutated,
  onOpenSettings,
  compact = false,
  standalone = false,
}: {
  onMutated?: () => void;
  onOpenSettings?: () => void;
  compact?: boolean;
  standalone?: boolean;
}) {
  const [configured, setConfigured] = useState(true);
  const [subscription, setSubscription] = useState<SubscriptionInfo | null>(null);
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
  const [copiedId, setCopiedId] = useState<string | number | null>(null);
  const [showScrollDown, setShowScrollDown] = useState(false);

  // Голосовий ввід
  const [voiceState, setVoiceState] = useState<'idle' | 'recording' | 'transcribing'>('idle');
  const [recordSecs, setRecordSecs] = useState(0);
  const [voiceBars, setVoiceBars] = useState<number[]>([26, 42, 58, 38, 28]);

  const formRef = useRef<HTMLFormElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const tmpSeqRef = useRef(0);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const voiceCancelledRef = useRef(false);
  const speechRecRef = useRef<BrowserSpeechRecognition | null>(null);
  const inputId = useId();

  const cleanupAudioResources = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (timerRef.current !== null) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    recorderRef.current = null;
    chunksRef.current = [];
  }, []);

  useEffect(() => {
    return () => {
      voiceCancelledRef.current = true;
      try {
        speechRecRef.current?.stop();
      } catch {
        /* ignore */
      }
      cleanupAudioResources();
    };
  }, [cleanupAudioResources]);

  const GENERIC_AI_ERR = 'Eleven AI тимчасово недоступний. Будь ласка, попередьте @MitsuSane.';
  const SUB_EXPIRED_ERR =
    'Підписка на Eleven AI завершилась. Для продовження доступу оплатіть наступний місяць та зверніться до @MitsuSane.';

  const subBlocked = subscription !== null && !subscription.active;
  const canUseAi = configured && !subBlocked;

  const markSubExpired = useCallback((msg?: string) => {
    setSubscription((prev) => ({
      active: false,
      expired: true,
      paused: prev?.paused ?? false,
      unlimited: false,
      until: prev?.until ?? null,
      untilFormatted: prev?.untilFormatted ?? null,
      daysLeft: prev?.daysLeft ?? -1,
      message: msg || SUB_EXPIRED_ERR,
    }));
  }, []);

  const loadChat = useCallback(async (convId?: number | null) => {
    setLoading(true);
    setError(null);
    try {
      const qs = convId ? `?conversationId=${convId}` : '';
      const res = await fetch(`/api/admin/ai${qs}`, { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || GENERIC_AI_ERR);
        return;
      }
      setConfigured(Boolean(data.config?.configured));
      setSubscription(data.config?.subscription || null);
      setActor(data.actor || null);
      setConversations(data.conversations || []);
      setActiveId(data.activeConversationId ?? null);
      setMessages(data.messages || []);
    } catch {
      setError(GENERIC_AI_ERR);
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
          setError(data.error || GENERIC_AI_ERR);
          return;
        }
        setConfigured(Boolean(data.config?.configured));
        setSubscription(data.config?.subscription || null);
        setActor(data.actor || null);
        setConversations(data.conversations || []);
        setActiveId(data.activeConversationId ?? null);
        setMessages(data.messages || []);
      } catch {
        if (!cancelled) setError(GENERIC_AI_ERR);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!sidebarOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSidebarOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [sidebarOpen]);

  const scrollToBottom = useCallback((smooth = true) => {
    endRef.current?.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'end' });
  }, []);

  useEffect(() => {
    scrollToBottom(true);
  }, [messages.length, sending, scrollToBottom]);

  const handleScroll = () => {
    const el = scrollerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setShowScrollDown(distanceFromBottom > 140);
  };

  const startNewChat = () => {
    setActiveId(null);
    setMessages([]);
    setError(null);
    setSidebarOpen(false);
    requestAnimationFrame(() => textareaRef.current?.focus());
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

  const copyReply = async (id: string | number, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1500);
    } catch {
      /* ignore clipboard error */
    }
  };

  const sendMessage = async (textOverride?: string) => {
    const text = (textOverride ?? input).trim();
    if (!text || sending || !canUseAi) return;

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
        if (res.status === 402 || data.subscriptionExpired) {
          markSubExpired(data.error);
        }
        setError(data.error || GENERIC_AI_ERR);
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
      setLiveStatus('Eleven AI відповів.');
      if (data.mutated) {
        onMutated?.();
      }
    } catch {
      setError(GENERIC_AI_ERR);
      setMessages((prev) => prev.filter((m) => m.id !== optimisticUser.id));
      setInput(text);
    } finally {
      setSending(false);
    }
  };

  const handleQuickChip = (chip: QuickChip) => {
    if (!canUseAi || sending) return;
    if (chip.mode === 'send') {
      sendMessage(chip.text);
      return;
    }
    setInput(chip.text);
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      const len = chip.text.length;
      el.setSelectionRange(len, len);
    });
  };

  const handleConfirmation = async (token: string, decision: 'confirm' | 'cancel') => {
    if (confirmingToken || (decision === 'confirm' && subBlocked)) return;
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
        if (res.status === 402 || data.subscriptionExpired) {
          markSubExpired(data.error);
        }
        setError(data.error || GENERIC_AI_ERR);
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
      setError(GENERIC_AI_ERR);
    } finally {
      setConfirmingToken(null);
    }
  };

  const appendTranscript = useCallback((transcript: string) => {
    const clean = transcript.trim();
    if (!clean) return;
    setInput((prev) => (prev.trim() ? `${prev.trim()} ${clean}` : clean));
    setLiveStatus('Голос розпізнано.');
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      const len = el.value.length;
      el.setSelectionRange(len, len);
    });
  }, []);

  const cancelVoiceInput = useCallback(() => {
    voiceCancelledRef.current = true;
    try {
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        recorderRef.current.stop();
      }
    } catch {
      /* ignore */
    }
    try {
      speechRecRef.current?.stop();
    } catch {
      /* ignore */
    }
    speechRecRef.current = null;
    cleanupAudioResources();
    setVoiceState('idle');
    setRecordSecs(0);
    setLiveStatus('Запис голосу скасовано.');
  }, [cleanupAudioResources]);

  const stopVoiceInput = useCallback(() => {
    voiceCancelledRef.current = false;
    if (speechRecRef.current) {
      try {
        speechRecRef.current.stop();
      } catch {
        /* ignore */
      }
      speechRecRef.current = null;
      setVoiceState('idle');
      return;
    }
    const rec = recorderRef.current;
    if (rec && rec.state !== 'inactive') {
      try {
        rec.stop();
      } catch {
        cleanupAudioResources();
        setVoiceState('idle');
      }
    } else {
      cleanupAudioResources();
      setVoiceState('idle');
    }
  }, [cleanupAudioResources]);

  const startVoiceInput = async () => {
    if (sending || voiceState !== 'idle' || !canUseAi) return;
    setError(null);
    voiceCancelledRef.current = false;

    const hasMediaRecorder =
      typeof navigator !== 'undefined' &&
      Boolean(navigator.mediaDevices?.getUserMedia) &&
      typeof MediaRecorder !== 'undefined';

    if (hasMediaRecorder) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true },
        });
        streamRef.current = stream;

        const chosenMime = pickSupportedAudioMime();
        const recorder = chosenMime ? new MediaRecorder(stream, { mimeType: chosenMime }) : new MediaRecorder(stream);
        recorderRef.current = recorder;
        chunksRef.current = [];

        recorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) {
            chunksRef.current.push(ev.data);
          }
        };

        recorder.onstop = async () => {
          const wasCancelled = voiceCancelledRef.current;
          const actualMime = recorder.mimeType || chosenMime || 'audio/webm';
          const blob = new Blob(chunksRef.current, { type: actualMime });
          cleanupAudioResources();
          setRecordSecs(0);

          if (wasCancelled || blob.size < 250) {
            setVoiceState('idle');
            return;
          }

          setVoiceState('transcribing');
          setLiveStatus('Розпізнаю голосове повідомлення…');
          try {
            const fd = new FormData();
            const ext = actualMime.includes('mp4') ? 'm4a' : actualMime.includes('ogg') ? 'ogg' : 'webm';
            fd.append('audio', blob, `voice.${ext}`);
            const res = await fetch('/api/admin/ai/transcribe', {
              method: 'POST',
              body: fd,
            });
            const data = await res.json();
            if (!res.ok) {
              if (res.status === 402 || data.subscriptionExpired) {
                markSubExpired(data.error);
              }
              setError(data.error || GENERIC_AI_ERR);
              return;
            }
            if (data.text) {
              appendTranscript(String(data.text));
            }
          } catch {
            setError(GENERIC_AI_ERR);
          } finally {
            setVoiceState('idle');
          }
        };

        // Живі смужки рівня гучності через Web Audio AnalyserNode
        try {
          const AudioCtx =
            window.AudioContext ||
            (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
          if (AudioCtx) {
            const ctx = new AudioCtx();
            audioCtxRef.current = ctx;
            const src = ctx.createMediaStreamSource(stream);
            const analyser = ctx.createAnalyser();
            analyser.fftSize = 64;
            src.connect(analyser);
            const buf = new Uint8Array(analyser.frequencyBinCount);

            const tick = () => {
              if (!audioCtxRef.current) return;
              analyser.getByteFrequencyData(buf);
              const next = [2, 5, 9, 13, 18].map((bin) => {
                const v = buf[bin] || 0;
                return Math.max(20, Math.min(100, Math.round((v / 255) * 100) + 16));
              });
              setVoiceBars(next);
              rafRef.current = requestAnimationFrame(tick);
            };
            rafRef.current = requestAnimationFrame(tick);
          }
        } catch {
          /* анімація хвилі необовʼязкова */
        }

        recorder.start(250);
        setVoiceState('recording');
        setRecordSecs(0);
        setLiveStatus('Запис голосу почато.');

        const startedAt = Date.now();
        timerRef.current = setInterval(() => {
          const sec = Math.floor((Date.now() - startedAt) / 1000);
          setRecordSecs(sec);
          if (sec >= 60) {
            stopVoiceInput();
          }
        }, 400);
        return;
      } catch (err: unknown) {
        cleanupAudioResources();
        const name = err instanceof Error ? err.name : '';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          setError('Доступ до мікрофона заборонено. Дозвольте мікрофон у налаштуваннях браузера.');
          return;
        }
        if (name === 'NotFoundError') {
          setError('Мікрофон не знайдено на цьому пристрої.');
          return;
        }
        setError('Не вдалося запустити мікрофон. Спробуйте ще раз.');
        return;
      }
    }

    // Резервний варіант для браузерів без MediaRecorder
    const w = window as unknown as {
      SpeechRecognition?: BrowserSpeechCtor;
      webkitSpeechRecognition?: BrowserSpeechCtor;
    };
    const SpeechCtor = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!SpeechCtor) {
      setError('Голосовий ввід не підтримується в цьому браузері.');
      return;
    }

    try {
      const rec = new SpeechCtor();
      rec.lang = 'uk-UA';
      rec.interimResults = false;
      rec.continuous = false;
      rec.onresult = (ev) => {
        const parts: string[] = [];
        for (let i = 0; i < ev.results.length; i++) {
          const t = ev.results[i]?.[0]?.transcript;
          if (t) parts.push(t);
        }
        if (parts.length) appendTranscript(parts.join(' '));
      };
      rec.onerror = () => {
        setError('Не вдалося розпізнати мовлення. Перевірте дозвіл на мікрофон.');
        setVoiceState('idle');
      };
      rec.onend = () => {
        speechRecRef.current = null;
        setVoiceState('idle');
      };
      speechRecRef.current = rec;
      setVoiceState('recording');
      rec.start();
    } catch {
      setError('Не вдалося запустити голосовий ввід.');
      setVoiceState('idle');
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
  const welcomePrompts = isMaster ? MASTER_WELCOME_PROMPTS : ADMIN_WELCOME_PROMPTS;
  const quickChips = isMaster ? MASTER_QUICK_CHIPS : ADMIN_QUICK_CHIPS;
  const activeConv = conversations.find((c) => c.id === activeId);

  return (
    <div className={`ai-shell ${compact ? 'compact' : ''} ${standalone ? 'standalone' : ''}`}>
      {/* Затемнення під мобільною шухлядою історії */}
      {sidebarOpen && (
        <div
          className="ai-backdrop"
          onClick={() => setSidebarOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* ─── Ліва панель історії чатів ─── */}
      <aside className={`ai-sidebar ${sidebarOpen ? 'open' : ''}`} aria-label="Історія чатів">
        <div className="ai-sidebar-head">
          <button type="button" className="ai-new-chat-btn" onClick={startNewChat}>
            <IconPlus size={14} />
            <span>Новий чат</span>
          </button>
          <button
            type="button"
            className="ai-icon-btn ai-mobile-close"
            onClick={() => setSidebarOpen(false)}
            aria-label="Закрити історію чатів"
          >
            <IconClose size={15} />
          </button>
        </div>

        <div className="ai-sidebar-caption">Історія діалогів · Веб і Telegram</div>

        <div className="ai-conv-list">
          {loading && conversations.length === 0 ? (
            <div className="ai-empty-list">Завантаження історії…</div>
          ) : conversations.length === 0 ? (
            <div className="ai-empty-list">
              Історія зʼявиться після першого запиту. Діалоги з Telegram-бота синхронізуються сюди автоматично.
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
                          <IconTelegram size={10} /> Telegram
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
          <div className="ai-topbar-left">
            <button
              type="button"
              className="ai-pill-btn ai-mobile-toggle"
              onClick={() => setSidebarOpen((v) => !v)}
              aria-expanded={sidebarOpen}
            >
              <span>Історія</span>
              {conversations.length > 0 && <span className="ai-count-dot">{conversations.length}</span>}
            </button>

            {!standalone && (
              <div className="ai-topbar-title">
                <span className="ai-spark-badge" aria-hidden="true">
                  <IconSparkles size={14} />
                </span>
                <div style={{ minWidth: 0 }}>
                  <div className="ai-title-text">Eleven AI</div>
                  <div className="ai-sub-text">
                    {actor?.roleLabel ? `${actor.roleLabel} · ` : ''}
                    {isMaster ? 'Ваш графік, записи та заробіток' : 'Повне керування салоном'}
                  </div>
                </div>
              </div>
            )}

            {standalone && (
              <div className="ai-conv-crumb">
                {activeConv ? (
                  <>
                    {activeConv.channel === 'telegram' && <IconTelegram size={13} />}
                    <span className="ai-conv-crumb-text">{activeConv.title}</span>
                  </>
                ) : (
                  <span className="ai-conv-crumb-text">Новий діалог</span>
                )}
              </div>
            )}
          </div>

          <div className="ai-topbar-right">
            <span className={`ai-live-pill ${canUseAi ? 'on' : 'off'}`}>
              <span className="ai-live-dot" aria-hidden="true" />
              <span>{subBlocked ? 'Підписка завершена' : configured ? 'Онлайн' : 'Не підключено'}</span>
            </span>
            <button
              type="button"
              className="ai-pill-btn ai-quick-new"
              onClick={startNewChat}
              title="Почати новий чат"
            >
              <IconPlus size={13} />
              <span>Новий</span>
            </button>
            <button
              type="button"
              className="ai-icon-btn"
              onClick={() => loadChat(activeId)}
              aria-label="Оновити історію чату"
              title="Оновити"
            >
              <IconRefresh size={14} />
            </button>
          </div>
        </div>

        {subBlocked ? (
          <div className="ai-banner-warn ai-banner-sub" role="alert">
            <IconAlert size={16} />
            <div style={{ flex: 1 }}>
              <strong>
                {subscription?.paused ? 'Доступ до Eleven AI призупинено.' : 'Підписка на Eleven AI завершилась.'}
              </strong>{' '}
              Для продовження доступу оплатіть наступний місяць та зверніться до{' '}
              <a
                href="https://t.me/MitsuSane"
                target="_blank"
                rel="noopener noreferrer"
                className="ai-support-link"
              >
                @MitsuSane
              </a>
              .
              {subscription?.untilFormatted && !subscription.paused && (
                <span className="ai-sub-date"> (діяла до {subscription.untilFormatted})</span>
              )}
            </div>
            <a
              href="https://t.me/MitsuSane"
              target="_blank"
              rel="noopener noreferrer"
              className="mini-btn active"
            >
              Написати @MitsuSane
            </a>
          </div>
        ) : !configured ? (
          <div className="ai-banner-warn" role="alert">
            <IconAlert size={16} />
            <div style={{ flex: 1 }}>
              <strong>Eleven AI тимчасово недоступний.</strong>{' '}
              {onOpenSettings ? (
                'Перевірте налаштування підключення.'
              ) : (
                <>
                  Будь ласка, попередьте{' '}
                  <a
                    href="https://t.me/MitsuSane"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="ai-support-link"
                  >
                    @MitsuSane
                  </a>
                  .
                </>
              )}
            </div>
            {onOpenSettings && (
              <button type="button" className="mini-btn active" onClick={onOpenSettings}>
                Відкрити налаштування
              </button>
            )}
          </div>
        ) : null}

        <div className="ai-messages-wrap">
          <div ref={scrollerRef} className="ai-messages" onScroll={handleScroll}>
            {messages.length === 0 && !loading ? (
              <div className="ai-welcome">
                <div className="ai-welcome-halo" aria-hidden="true" />
                <div className="ai-welcome-icon" aria-hidden="true">
                  <IconSparkles size={24} />
                </div>
                <h2 className="ai-welcome-title">Чим допомогти сьогодні?</h2>
                <p className="ai-welcome-sub">
                  Пишіть звичайними словами — я працюю тут і в Telegram-боті синхронно: закриваю й відкриваю години
                  або дні, керую записами
                  {isMaster ? ' та показую ваш заробіток.' : ', оновлюю прайс, описи послуг, CRM і налаштування.'}
                </p>

                <div className="ai-prompt-grid">
                  {welcomePrompts.map((p) => (
                    <button
                      key={p.text}
                      type="button"
                      className="ai-prompt-card"
                      onClick={() => sendMessage(p.text)}
                      disabled={sending || !canUseAi}
                    >
                      <span className="ai-prompt-card-title">{p.title}</span>
                      <span className="ai-prompt-card-text">«{p.text}»</span>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="ai-thread">
                {messages.map((m) => (
                  <div key={m.id} className={`ai-msg ${m.role}`}>
                    {m.role === 'assistant' && (
                      <span className="ai-msg-avatar" aria-hidden="true">
                        <IconSparkles size={13} />
                      </span>
                    )}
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

                      <div className="ai-msg-text">{renderFormattedText(m.content)}</div>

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
                              disabled={confirmingToken === m.pendingConfirmation.token || subBlocked}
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
                        <span>{formatClockOnly(m.createdAt)}</span>
                        {m.role === 'assistant' && (
                          <button
                            type="button"
                            className="ai-copy-btn"
                            onClick={() => copyReply(m.id, m.content)}
                            aria-label="Скопіювати відповідь"
                            title="Скопіювати"
                          >
                            {copiedId === m.id ? <IconCheck size={12} /> : <IconCopy size={12} />}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                ))}

                {sending && (
                  <div className="ai-msg assistant" role="progressbar" aria-label="Eleven AI обробляє запит">
                    <span className="ai-msg-avatar" aria-hidden="true">
                      <IconSparkles size={13} />
                    </span>
                    <div className="ai-msg-bubble ai-thinking">
                      <span className="ai-dot" />
                      <span className="ai-dot" />
                      <span className="ai-dot" />
                      <span>Працюю над задачею…</span>
                    </div>
                  </div>
                )}
                <div ref={endRef} />
              </div>
            )}
          </div>

          {showScrollDown && (
            <button
              type="button"
              className="ai-scroll-down"
              onClick={() => scrollToBottom(true)}
              aria-label="Прокрутити до останніх повідомлень"
            >
              ↓ Донизу
            </button>
          )}
        </div>

        <div className="visually-hidden" aria-live="polite" aria-atomic="true">
          {liveStatus}
        </div>

        {error && (
          <div className="ai-error-bar" role="alert">
            <span>
              {error.split(/(@MitsuSane)/g).map((part, i) =>
                part === '@MitsuSane' ? (
                  <a
                    key={i}
                    href="https://t.me/MitsuSane"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="ai-support-link"
                  >
                    @MitsuSane
                  </a>
                ) : (
                  <Fragment key={i}>{part}</Fragment>
                )
              )}
            </span>
            <button type="button" onClick={() => setError(null)} aria-label="Закрити помилку">
              <IconClose size={14} />
            </button>
          </div>
        )}

        {/* Швидкі підказки завжди під рукою над полем вводу */}
        <div className="ai-composer-dock">
          {messages.length > 0 && (
            <div className="ai-quick-strip" role="toolbar" aria-label="Швидкі команди">
              {quickChips.map((chip) => (
                <button
                  key={chip.label}
                  type="button"
                  className="ai-quick-chip"
                  onClick={() => handleQuickChip(chip)}
                  disabled={sending || !canUseAi}
                >
                  {chip.label}
                </button>
              ))}
            </div>
          )}

          <form
            ref={formRef}
            className={`ai-composer ${voiceState === 'recording' ? 'recording' : voiceState === 'transcribing' ? 'transcribing' : ''}`}
            onSubmit={handleSubmit}
          >
            {voiceState === 'recording' ? (
              <>
                <button
                  type="button"
                  className="ai-rec-cancel"
                  onClick={cancelVoiceInput}
                  aria-label="Скасувати запис голосу"
                  title="Скасувати"
                >
                  <IconClose size={16} />
                </button>

                <div className="ai-rec-mid" aria-live="off">
                  <span className="ai-rec-dot" aria-hidden="true" />
                  <div className="ai-rec-bars" aria-hidden="true">
                    {voiceBars.map((h, i) => (
                      <span key={i} className="ai-rec-bar" style={{ height: `${Math.round(h * 0.24)}px` }} />
                    ))}
                  </div>
                  <span className="ai-rec-timer">{formatTimer(recordSecs)}</span>
                </div>

                <button
                  type="button"
                  className="ai-send-fab"
                  onClick={stopVoiceInput}
                  aria-label="Завершити запис і розпізнати"
                  title="Готово"
                >
                  <IconCheck size={18} />
                </button>
              </>
            ) : voiceState === 'transcribing' ? (
              <div className="ai-transcribing-bar" role="status">
                <span className="ai-send-spin light" aria-hidden="true" />
                <span>Розпізнаю голос…</span>
              </div>
            ) : (
              <>
                <label htmlFor={inputId} className="visually-hidden">
                  Повідомлення Eleven AI
                </label>
                <textarea
                  ref={textareaRef}
                  id={inputId}
                  className="ai-textarea"
                  rows={1}
                  placeholder={
                    subBlocked
                      ? 'Підписка Eleven AI завершилась — для продовження зверніться до @MitsuSane'
                      : isMaster
                        ? 'Напишіть або надиктуйте задачу… наприклад: «11:45 закрий у вівторок»'
                        : 'Напишіть або надиктуйте… «Закрий 11:45 у вівторок» або «Зміни ціну»'
                  }
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={handleKeyDown}
                  disabled={sending || !canUseAi}
                />
                <button
                  type="button"
                  className="ai-mic-btn"
                  onClick={startVoiceInput}
                  disabled={sending || !canUseAi}
                  aria-label="Голосовий ввід"
                  title="Надиктувати голосом"
                >
                  <IconMic size={17} />
                </button>
                <button
                  type="submit"
                  className="ai-send-fab"
                  disabled={sending || !canUseAi || !input.trim()}
                  aria-label="Надіслати повідомлення"
                  title="Надіслати"
                >
                  {sending ? (
                    <span className="ai-send-spin" aria-hidden="true" />
                  ) : (
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M12 19V5" />
                      <path d="m5 12 7-7 7 7" />
                    </svg>
                  )}
                </button>
              </>
            )}
          </form>
        </div>
      </div>
    </div>
  );
}

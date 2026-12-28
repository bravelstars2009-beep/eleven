"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useSession, signIn } from "next-auth/react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { IconBell, IconClose, IconDownload, IconSnowflake, IconSparkles, IconTelegram } from "@/components/Icons";
import { FestiveGarland, useFestivePaused } from "@/components/FestiveEffects";

const VAPID_PUBLIC =
  "BIaIjCGcaiJfKgttkCJk7Go4UPfCn3yx2Czl02L5QHkEOwJ9b0r4nxB5QZ-HKWEzki5owK1D5bTaRorqtVftpqc";

function urlBase64ToUint8Array(base64String: string) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = window.atob(base64);
  const output = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; ++i) output[i] = raw.charCodeAt(i);
  return output;
}

interface ClientInfo {
  name: string;
  displayContact: string;
  verified: boolean;
  authType: "google" | "telegram";
}

export function Header({ festiveEnabled = true }: { festiveEnabled?: boolean }) {
  const pathname = usePathname() || "";
  const { data: session } = useSession();
  const [clientMe, setClientMe] = useState<ClientInfo | null>(null);
  const [canInstall, setCanInstall] = useState(false);
  const [pushOn, setPushOn] = useState(false);
  const [staff, setStaff] = useState<{ permissions: string[]; roleLabel: string } | null>(null);
  const { paused: festivePaused, toggle: toggleFestive } = useFestivePaused();

  // Модалка швидкого входу через Telegram
  const [loginOpen, setLoginOpen] = useState(false);
  const [loginLoading, setLoginLoading] = useState(false);
  const [loginToken, setLoginToken] = useState<string | null>(null);
  const [loginBotUrl, setLoginBotUrl] = useState<string | null>(null);
  const [loginStatus, setLoginStatus] = useState<"idle" | "pending" | "awaiting_phone" | "error">("idle");
  const [loginError, setLoginError] = useState<string | null>(null);

  const loginDialogRef = useRef<HTMLDialogElement>(null);
  const loginTitleId = useId();

  const isSignedIn = !!session || !!clientMe;

  const canOpenAdmin = !!staff?.permissions?.some((p) =>
    ["bookings.view.all", "clients.view", "payroll.view.all", "inventory.view"].includes(p)
  );
  const isStaff = !!staff?.permissions?.length;
  const isAdmin = canOpenAdmin;

  const fetchClientMe = useCallback(async () => {
    try {
      const res = await fetch("/api/client/me", { cache: "no-store" });
      const data = await res.json();
      setClientMe(data.signedIn && data.client ? data.client : null);
    } catch {
      setClientMe(null);
    }
  }, []);

  useEffect(() => {
    fetchClientMe();
    const onChanged = () => fetchClientMe();
    window.addEventListener("eleven-client-changed", onChanged);
    return () => window.removeEventListener("eleven-client-changed", onChanged);
  }, [fetchClientMe, session]);

  useEffect(() => {
    if (!isSignedIn) {
      setStaff(null);
      return;
    }
    fetch("/api/staff/session", { cache: "no-store" })
      .then((r) => r.json())
      .then((data) => setStaff(data.signedIn ? data : null))
      .catch(() => setStaff(null));
  }, [isSignedIn, session, clientMe]);

  useEffect(() => {
    const handleInstallable = () => setCanInstall(true);
    window.addEventListener("pwa-installable", handleInstallable);
    if (typeof window !== "undefined" && (window as any).promptPWAInstall) setCanInstall(true);

    if ("serviceWorker" in navigator && "PushManager" in window) {
      navigator.serviceWorker.ready
        .then((reg) => reg.pushManager.getSubscription())
        .then((sub) => setPushOn(!!sub))
        .catch(() => {});
    }

    return () => window.removeEventListener("pwa-installable", handleInstallable);
  }, []);

  // Нативний <dialog> для швидкого входу + fallback light-dismiss для Safari
  useEffect(() => {
    const dialog = loginDialogRef.current;
    if (!dialog) return;
    if (loginOpen) {
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [loginOpen]);

  useEffect(() => {
    const dialog = loginDialogRef.current;
    if (!dialog) return;
    const onClose = () => {
      setLoginOpen(false);
      setLoginToken(null);
      setLoginBotUrl(null);
      setLoginStatus("idle");
      setLoginError(null);
    };
    dialog.addEventListener("close", onClose);

    if (!("closedBy" in HTMLDialogElement.prototype)) {
      const outside = (e: PointerEvent) => {
        const r = dialog.getBoundingClientRect();
        return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
      };
      let pressedOutside = false;
      const onDown = (e: PointerEvent) => {
        pressedOutside = outside(e);
      };
      const onUp = (e: PointerEvent) => {
        if (pressedOutside && outside(e)) dialog.close();
      };
      dialog.addEventListener("pointerdown", onDown);
      dialog.addEventListener("pointerup", onUp);
      return () => {
        dialog.removeEventListener("close", onClose);
        dialog.removeEventListener("pointerdown", onDown);
        dialog.removeEventListener("pointerup", onUp);
      };
    }

    return () => dialog.removeEventListener("close", onClose);
  }, []);

  const openTelegramLogin = async () => {
    setLoginOpen(true);
    setLoginLoading(true);
    setLoginError(null);
    setLoginStatus("idle");
    try {
      const res = await fetch("/api/auth/telegram", { method: "POST" });
      const data = await res.json();
      if (!res.ok || !data.token || !data.botUrl) {
        setLoginError(data.error || "Не вдалося створити посилання для входу.");
        setLoginStatus("error");
      } else {
        setLoginToken(data.token);
        setLoginBotUrl(data.botUrl);
        setLoginStatus("pending");
      }
    } catch {
      setLoginError("Помилка мережі. Спробуйте ще раз.");
      setLoginStatus("error");
    } finally {
      setLoginLoading(false);
    }
  };

  // Опитуємо статус входу в Telegram + миттєво перевіряємо при поверненні з застосунку Telegram
  useEffect(() => {
    if (!loginOpen || !loginToken) return;
    let cancelled = false;

    const poll = async () => {
      if (cancelled) return;
      try {
        const res = await fetch(`/api/auth/telegram?token=${encodeURIComponent(loginToken)}`, {
          cache: "no-store",
        });
        const data = await res.json();
        if (cancelled) return;

        if (data.status === "confirmed") {
          setLoginOpen(false);
          await fetchClientMe();
          window.dispatchEvent(new Event("eleven-client-changed"));
        } else if (data.status === "awaiting_phone") {
          setLoginStatus("awaiting_phone");
        } else if (data.status === "expired") {
          setLoginError("Час входу минув. Натисніть «Спробувати ще раз».");
          setLoginStatus("error");
          setLoginToken(null);
        }
      } catch {
        // silent retry on next tick
      }
    };

    const timer = setInterval(poll, 2000);
    const onResume = () => {
      if (document.visibilityState !== "hidden") poll();
    };
    window.addEventListener("focus", onResume);
    document.addEventListener("visibilitychange", onResume);

    return () => {
      cancelled = true;
      clearInterval(timer);
      window.removeEventListener("focus", onResume);
      document.removeEventListener("visibilitychange", onResume);
    };
  }, [loginOpen, loginToken, fetchClientMe]);

  const enablePush = async () => {
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
      alert("Ваш браузер не підтримує сповіщення.");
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
      await fetch("/api/push/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subscription: sub, role: isAdmin ? "admin" : "client" }),
      });
      setPushOn(true);
    } catch {
      alert("Не вдалося увімкнути сповіщення. Перевірте дозволи сайту в браузері.");
    }
  };

  return (
    <div className="site-header-wrap">
      <header className="site-header container">
        <div className="site-header-top">
          <Link
            href="/"
            className="logo"
            style={{ textDecoration: "none", display: "inline-flex", alignItems: "center", gap: 10 }}
          >
            <span>Eleven</span>
            {festiveEnabled && (
              <span className="logo-winter-mark" aria-hidden="true">
                <IconSnowflake size={14} />
              </span>
            )}
          </Link>

          <nav className="nav-links site-nav-desktop" aria-label="Основна навігація">
            <Link href="/price" className="nav-link" aria-current={pathname === "/price" ? "page" : undefined}>Прайс</Link>
            <Link href="/gallery" className="nav-link" aria-current={pathname === "/gallery" ? "page" : undefined}>Галерея</Link>
            <Link href="/team" className="nav-link" aria-current={pathname === "/team" ? "page" : undefined}>Команда</Link>
            {isSignedIn ? (
              <Link href="/profile" className="nav-link" aria-current={pathname === "/profile" ? "page" : undefined}>Профіль</Link>
            ) : (
              <button
                type="button"
                onClick={openTelegramLogin}
                className="nav-link"
                style={{ background: "none", border: "none", cursor: "pointer", fontFamily: "inherit" }}
              >
                Увійти
              </button>
            )}
            {isStaff && !canOpenAdmin && (
              <Link href="/staff" className="nav-link nav-link-accent" aria-current={pathname === "/staff" ? "page" : undefined}>Мій кабінет</Link>
            )}
            {canOpenAdmin && (
              <Link href="/admin" className="nav-link nav-link-accent" aria-current={pathname === "/admin" ? "page" : undefined}>Панель</Link>
            )}
            {isStaff && (
              <Link href="/ai" className="nav-link nav-link-ai" aria-current={pathname === "/ai" ? "page" : undefined}>
                <IconSparkles size={12} />
                <span>ШІ</span>
              </Link>
            )}
          </nav>

          <div className="site-header-tools">
            {festiveEnabled && (
              <button
                type="button"
                className={`icon-button ${!festivePaused ? "accent" : ""}`}
                onClick={toggleFestive}
                aria-label={festivePaused ? "Увімкнути сніг та гірлянду" : "Зупинити сніг та гірлянду"}
                title={festivePaused ? "Увімкнути сніг та гірлянду" : "Зупинити сніг та гірлянду"}
              >
                <IconSnowflake size={13} />
                <span className="hide-on-mobile">{festivePaused ? "Сніг вимк." : "Зима"}</span>
              </button>
            )}

            {canInstall && (
              <button
                type="button"
                className="icon-button accent"
                onClick={() => (window as any).promptPWAInstall?.()}
                title="Встановити застосунок"
              >
                <IconDownload size={13} />
                <span className="hide-on-mobile">Застосунок</span>
              </button>
            )}

            {isSignedIn && (
              <button
                type="button"
                className={`icon-button ${pushOn ? "accent" : ""}`}
                onClick={enablePush}
                title={pushOn ? "Сповіщення увімкнено" : "Увімкнути сповіщення про візити"}
              >
                <IconBell size={14} />
                <span className="hide-on-mobile">Сповіщення</span>
              </button>
            )}
          </div>
        </div>

        <nav className="nav-links site-nav-mobile" aria-label="Мобільна навігація">
          <Link href="/price" className="nav-link" aria-current={pathname === "/price" ? "page" : undefined}>Прайс</Link>
          <Link href="/gallery" className="nav-link" aria-current={pathname === "/gallery" ? "page" : undefined}>Галерея</Link>
          <Link href="/team" className="nav-link" aria-current={pathname === "/team" ? "page" : undefined}>Команда</Link>
          {isSignedIn ? (
            <Link href="/profile" className="nav-link" aria-current={pathname === "/profile" ? "page" : undefined}>Профіль</Link>
          ) : (
            <button
              type="button"
              onClick={openTelegramLogin}
              className="nav-link"
              style={{ background: "none", border: "none", cursor: "pointer", fontFamily: "inherit" }}
            >
              Увійти
            </button>
          )}
          {isStaff && !canOpenAdmin && (
            <Link href="/staff" className="nav-link nav-link-accent" aria-current={pathname === "/staff" ? "page" : undefined}>Мій кабінет</Link>
          )}
          {canOpenAdmin && (
            <Link href="/admin" className="nav-link nav-link-accent" aria-current={pathname === "/admin" ? "page" : undefined}>Панель</Link>
          )}
          {isStaff && (
            <Link href="/ai" className="nav-link nav-link-ai" aria-current={pathname === "/ai" ? "page" : undefined}>
              <IconSparkles size={11} />
              <span>ШІ</span>
            </Link>
          )}
        </nav>
      </header>
      <FestiveGarland enabled={festiveEnabled} />

      {/* ═══ НАТИВНИЙ <dialog> ШВИДКОГО ВХОДУ ЧЕРЕЗ TELEGRAM ═══ */}
      <dialog
        ref={loginDialogRef}
        className="native-dialog"
        aria-labelledby={loginTitleId}
        {...({ closedby: "any" } as any)}
      >
        <div className="tg-dialog-head">
          <div>
            <h1 id={loginTitleId} className="modal-title" style={{ marginBottom: 4 }}>
              Швидкий вхід
            </h1>
            <p style={{ color: "var(--ink-soft)", fontSize: "13.5px", lineHeight: 1.5, margin: 0 }}>
              Вхід без паролів за 1 клік — переглядайте свої записи та бронюйте миттєво.
            </p>
          </div>
          <button
            type="button"
            className="tg-dialog-close"
            onClick={() => loginDialogRef.current?.close()}
            aria-label="Закрити вікно входу"
          >
            <IconClose size={16} />
          </button>
        </div>

        {loginLoading ? (
          <div className="tg-status-pill">Готуємо посилання в Telegram…</div>
        ) : loginStatus === "error" ? (
          <div>
            <div className="message error" style={{ marginBottom: 14 }}>
              {loginError}
            </div>
            <button type="button" onClick={openTelegramLogin} className="btn-primary" style={{ width: "100%" }}>
              Спробувати ще раз
            </button>
          </div>
        ) : (
          loginBotUrl && (
            <div>
              <a
                href={loginBotUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="btn-telegram"
                autoFocus
              >
                <IconTelegram size={18} />
                <span>Увійти через Telegram</span>
              </a>

              <div className={`tg-status-pill ${loginStatus === "awaiting_phone" ? "waiting-phone" : ""}`}>
                <span className="tg-pulse-dot" aria-hidden="true" />
                <span>
                  {loginStatus === "awaiting_phone"
                    ? "Натисніть «📱 Надіслати номер телефону» у боті (потрібно лише 1 раз)"
                    : "Натисніть «Start» у боті — сторінка увійде автоматично"}
                </span>
              </div>
            </div>
          )
        )}

        <div className="tg-alt-divider">для майстрів або через Google</div>

        <button
          type="button"
          onClick={() => {
            loginDialogRef.current?.close();
            signIn("google");
          }}
          className="btn-google-subtle"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
            <path
              fill="#EA4335"
              d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
            />
            <path
              fill="#34A853"
              d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.16v2.84C3.99 20.53 7.7 23 12 23z"
            />
            <path
              fill="#FBBC05"
              d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.16C1.43 8.55 1 10.22 1 12s.43 3.45 1.16 4.93l3.68-2.84z"
            />
            <path
              fill="#4285F4"
              d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.16 7.07l3.68 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
            />
          </svg>
          <span>Увійти через Google</span>
        </button>
      </dialog>
    </div>
  );
}

"use client";
import Link from "next/link";
import { useSession, signIn } from "next-auth/react";
import { useEffect, useState } from "react";
import { IconBell, IconDownload, IconSnowflake } from "@/components/Icons";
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

export function Header({ festiveEnabled = true }: { festiveEnabled?: boolean }) {
  const { data: session } = useSession();
  const [canInstall, setCanInstall] = useState(false);
  const [pushOn, setPushOn] = useState(false);
  const [staff, setStaff] = useState<{ permissions: string[]; roleLabel: string } | null>(null);
  const { paused: festivePaused, toggle: toggleFestive } = useFestivePaused();

  const canOpenAdmin = !!staff?.permissions?.some((p) =>
    ['bookings.view.all', 'clients.view', 'payroll.view.all', 'inventory.view'].includes(p)
  );
  const isStaff = !!staff?.permissions?.length;
  const isAdmin = canOpenAdmin;

  useEffect(() => {
    if (!session) {
      setStaff(null);
      return;
    }
    fetch("/api/staff/session")
      .then((r) => r.json())
      .then((data) => setStaff(data.signedIn ? data : null))
      .catch(() => setStaff(null));
  }, [session]);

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
          <Link href="/" className="logo" style={{ textDecoration: "none", display: "inline-flex", alignItems: "center", gap: 10 }}>
            <span>Eleven</span>
            {festiveEnabled && (
              <span className="logo-winter-mark" aria-hidden="true">
                <IconSnowflake size={14} />
              </span>
            )}
          </Link>

          <nav className="nav-links site-nav-desktop" aria-label="Основна навігація">
            <Link href="/price" className="nav-link">Прайс</Link>
            <Link href="/gallery" className="nav-link">Галерея</Link>
            <Link href="/team" className="nav-link">Команда</Link>
            {session ? (
              <Link href="/profile" className="nav-link">Профіль</Link>
            ) : (
              <button
                type="button"
                onClick={() => signIn("google")}
                className="nav-link"
                style={{ background: "none", border: "none", cursor: "pointer", fontFamily: "inherit" }}
              >
                Увійти
              </button>
            )}
            {isStaff && !canOpenAdmin && (
              <Link href="/staff" className="nav-link nav-link-accent">Мій кабінет</Link>
            )}
            {canOpenAdmin && (
              <Link href="/admin" className="nav-link nav-link-accent">Панель</Link>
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

            {session && (
              <button
                type="button"
                className={`icon-button ${pushOn ? "accent" : ""}`}
                onClick={enablePush}
                title={pushOn ? "Сповіщення увімкнено" : "Увімкнути сповіщення про візити"}
              >
                <IconBell size={14} />
                <span className="hide-on-mobile">{pushOn ? "Сповіщення" : "Сповіщення"}</span>
              </button>
            )}
          </div>
        </div>

        <nav className="nav-links site-nav-mobile" aria-label="Мобільна навігація">
          <Link href="/price" className="nav-link">Прайс</Link>
          <Link href="/gallery" className="nav-link">Галерея</Link>
          <Link href="/team" className="nav-link">Команда</Link>
          {session ? (
            <Link href="/profile" className="nav-link">Профіль</Link>
          ) : (
            <button
              type="button"
              onClick={() => signIn("google")}
              className="nav-link"
              style={{ background: "none", border: "none", cursor: "pointer", fontFamily: "inherit" }}
            >
              Увійти
            </button>
          )}
          {isStaff && !canOpenAdmin && (
            <Link href="/staff" className="nav-link nav-link-accent">Мій кабінет</Link>
          )}
          {canOpenAdmin && (
            <Link href="/admin" className="nav-link nav-link-accent">Панель</Link>
          )}
        </nav>
      </header>
      <FestiveGarland enabled={festiveEnabled} />
    </div>
  );
}

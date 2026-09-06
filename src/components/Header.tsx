"use client";
import Link from "next/link";
import { useSession, signIn } from "next-auth/react";
import { useEffect, useState } from "react";
import { IconBell, IconDownload } from "@/components/Icons";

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

export function Header() {
  const { data: session } = useSession();
  const [canInstall, setCanInstall] = useState(false);
  const [pushOn, setPushOn] = useState(false);
  const [staff, setStaff] = useState<{ permissions: string[]; roleLabel: string } | null>(null);

  // Роль визначає сервер: у панель пускаємо лише тих, хто там щось бачить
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
    <header className="header container" style={{ flexDirection: "column", gap: "16px", alignItems: "flex-start" }}>
      <div style={{ display: "flex", justifyContent: "space-between", width: "100%", alignItems: "center" }}>
        <Link href="/" className="logo" style={{ textDecoration: "none" }}>
          Eleven
        </Link>

        <div style={{ display: "flex", gap: "10px", alignItems: "center" }}>
          {canInstall && (
            <button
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
              className={`icon-button ${pushOn ? "accent" : ""}`}
              onClick={enablePush}
              title={pushOn ? "Сповіщення увімкнено" : "Увімкнути сповіщення про візити"}
            >
              <IconBell size={14} />
              <span className="hide-on-mobile">{pushOn ? "Сповіщення увімкнено" : "Сповіщення"}</span>
            </button>
          )}
        </div>
      </div>

      <nav className="nav-links" style={{ width: "100%", overflowX: "auto", paddingBottom: "8px" }}>
        <Link href="/price" className="nav-link">
          Прайс
        </Link>
        <Link href="/gallery" className="nav-link">
          Галерея
        </Link>
        <Link href="/team" className="nav-link">
          Команда
        </Link>
        {session ? (
          <Link href="/profile" className="nav-link">
            Профіль
          </Link>
        ) : (
          <button
            onClick={() => signIn("google")}
            className="nav-link"
            style={{ background: "none", border: "none", cursor: "pointer", fontFamily: "inherit" }}
          >
            Увійти
          </button>
        )}
        {isStaff && !canOpenAdmin && (
          <Link href="/staff" className="nav-link" style={{ color: "var(--accent)" }}>
            Мій кабінет
          </Link>
        )}
        {canOpenAdmin && (
          <Link href="/admin" className="nav-link" style={{ color: "var(--accent)" }}>
            Панель
          </Link>
        )}
      </nav>
    </header>
  );
}

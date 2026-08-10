"use client";
import Link from "next/link";
import { useSession, signIn } from "next-auth/react";
import { useEffect, useState } from "react";

export function Header() {
  const { data: session } = useSession();
  const [currentTheme, setCurrentTheme] = useState("classic");

  const [canInstall, setCanInstall] = useState(false);

  useEffect(() => {
    const saved = localStorage.getItem("eleven-theme") || "classic";
    setCurrentTheme(saved);

    const handleThemeChange = () => {
      setCurrentTheme(localStorage.getItem("eleven-theme") || "classic");
    };
    window.addEventListener("eleven-theme-change", handleThemeChange);
    
    const handleInstallable = () => setCanInstall(true);
    window.addEventListener("pwa-installable", handleInstallable);
    if (typeof window !== 'undefined' && (window as any).promptPWAInstall) {
      setCanInstall(true);
    }

    return () => {
      window.removeEventListener("eleven-theme-change", handleThemeChange);
      window.removeEventListener("pwa-installable", handleInstallable);
    }
  }, []);

  const selectTheme = (theme: string) => {
    localStorage.setItem("eleven-theme", theme);
    setCurrentTheme(theme);
    window.dispatchEvent(new Event("eleven-theme-change"));
  };
  
  return (
    <header className="header container" style={{ flexDirection: 'column', gap: '16px', alignItems: 'flex-start' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%', alignItems: 'center' }}>
        <Link href="/" className="logo" style={{ textDecoration: 'none' }}>Eleven</Link>
        
        <div style={{ display: 'flex', gap: '12px', alignItems: 'center' }}>
          {canInstall && (
            <button 
              onClick={() => (window as any).promptPWAInstall?.()}
              style={{
                background: 'rgba(229, 193, 88, 0.1)',
                border: '1px solid rgba(229, 193, 88, 0.3)',
                color: '#E5C158',
                borderRadius: '50px',
                padding: '6px 12px',
                fontSize: '11px',
                fontWeight: 600,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                textTransform: 'uppercase'
              }}
              title="Завантажити додаток"
            >
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                <polyline points="7 10 12 15 17 10" />
                <line x1="12" y1="15" x2="12" y2="3" />
              </svg>
              <span className="hide-on-mobile">Завантажити</span>
            </button>
          )}

          {session && (
            <button 
              onClick={async () => {
                if (!('serviceWorker' in navigator) || !('PushManager' in window)) return alert('Ваш браузер не підтримує Push-сповіщення');
                try {
                  const reg = await navigator.serviceWorker.ready;
                  let sub = await reg.pushManager.getSubscription();
                  if (!sub) {
                    const padding = '='.repeat((4 - 'BIaIjCGcaiJfKgttkCJk7Go4UPfCn3yx2Czl02L5QHkEOwJ9b0r4nxB5QZ-HKWEzki5owK1D5bTaRorqtVftpqc'.length % 4) % 4);
                    const base64 = ('BIaIjCGcaiJfKgttkCJk7Go4UPfCn3yx2Czl02L5QHkEOwJ9b0r4nxB5QZ-HKWEzki5owK1D5bTaRorqtVftpqc' + padding).replace(/\-/g, '+').replace(/_/g, '/');
                    const rawData = window.atob(base64);
                    const outputArray = new Uint8Array(rawData.length);
                    for (let i = 0; i < rawData.length; ++i) { outputArray[i] = rawData.charCodeAt(i); }
                    sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: outputArray });
                  }
                  await fetch('/api/push/subscribe', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ subscription: sub, role: 'admin' }) });
                  alert('Сповіщення успішно увімкнено!');
                } catch(e) {
                  alert('Помилка! Перевірте дозволи.');
                }
              }}
              style={{
                background: 'transparent',
                border: 'none',
                color: 'var(--text-primary)',
                cursor: 'pointer',
                padding: '6px',
                display: 'flex',
                alignItems: 'center'
              }}
              title="Увімкнути сповіщення"
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"></path>
                <path d="M13.73 21a2 2 0 0 1-3.46 0"></path>
              </svg>
            </button>
          )}
        </div>
      </div>

      <nav className="nav-links" style={{ width: '100%', overflowX: 'auto', paddingBottom: '8px' }}>
        <Link href="/price" className="nav-link">Прайс</Link>
        <Link href="/gallery" className="nav-link">Галерея</Link>
        <Link href="/team" className="nav-link">Команда</Link>
        {session ? (
          <Link href="/profile" className="nav-link">Профіль</Link>
        ) : (
          <button onClick={() => signIn("google")} className="nav-link" style={{ background: 'none', border: 'none', cursor: 'pointer', fontFamily: 'inherit' }}>Увійти</button>
        )}
        {session && ["vp4886408@gmail.com", "eleven.barberwork@gmail.com"].includes(session.user?.email || '') && (
          <Link href="/admin" className="nav-link" style={{ color: '#E5C158' }}>Адмін</Link>
        )}
      </nav>
    </header>
  );
}


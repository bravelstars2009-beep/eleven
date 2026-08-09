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
    <header className="header container" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
      <Link href="/" className="logo" style={{ textDecoration: 'none' }}>Eleven</Link>
      
      <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
        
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
            <span style={{ display: 'var(--show-on-desktop, inline-block)' }}>Завантажити</span>
          </button>
        )}

        <nav className="nav-links">
          <Link href="/price" className="nav-link">Прайс</Link>
          <Link href="/gallery" className="nav-link">Галерея</Link>
          <Link href="/team" className="nav-link">Команда</Link>
          {session ? (
            <Link href="/profile" className="nav-link">Профіль</Link>
          ) : (
            <button onClick={() => signIn("google")} className="nav-link" style={{ background: 'none', border: 'none', cursor: 'pointer', fontFamily: 'inherit' }}>Увійти</button>
          )}
        </nav>
      </div>
    </header>
  );
}


"use client";
import { useEffect, useState } from "react";

export function InstallPWA() {
  const [deferredPrompt, setDeferredPrompt] = useState<any>(null);
  const [isInstallable, setIsInstallable] = useState(false);
  const [isInstalled, setIsInstalled] = useState(false);

  useEffect(() => {
    // Register Service Worker
    if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').then((reg) => {
        console.log('Service Worker registered with scope:', reg.scope);
      }).catch((err) => {
        console.error('Service Worker registration failed:', err);
      });
    }

    // Check if already installed
    if (window.matchMedia('(display-mode: standalone)').matches) {
      setIsInstalled(true);
      return;
    }

    const exposeGlobal = (e: any) => {
      (window as any).promptPWAInstall = async () => {
        e.prompt();
        const { outcome } = await e.userChoice;
        if (outcome === 'accepted') {
          setIsInstallable(false);
          setDeferredPrompt(null);
        }
      };
      window.dispatchEvent(new Event("pwa-installable"));
    };

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e);
      
      // Check cooldown
      const lastDismissed = localStorage.getItem('pwa-prompt-dismissed');
      if (lastDismissed) {
        const dismissedAt = parseInt(lastDismissed, 10);
        const now = Date.now();
        const ONE_DAY = 24 * 60 * 60 * 1000;
        if (now - dismissedAt < ONE_DAY) {
           // Skip showing bottom banner, but still expose global method for Header
           exposeGlobal(e);
           return; 
        }
      }

      setIsInstallable(true);
      exposeGlobal(e);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);

    window.addEventListener('appinstalled', () => {
      setIsInstallable(false);
      setIsInstalled(true);
      setDeferredPrompt(null);
    });

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    };
  }, []);

  if (!isInstallable || isInstalled) return null;

  const handleInstallClick = async () => {
    if (!deferredPrompt) return;
    
    deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    
    if (outcome === 'accepted') {
      setIsInstallable(false);
    }
    setDeferredPrompt(null);
  };

  const dismissPrompt = () => {
    setIsInstallable(false);
    localStorage.setItem('pwa-prompt-dismissed', Date.now().toString());
  };

  return (
    <div style={{
      position: 'fixed',
      bottom: '24px',
      left: '50%',
      transform: 'translateX(-50%)',
      zIndex: 9999,
      background: 'rgba(20, 15, 12, 0.85)',
      backdropFilter: 'blur(16px)',
      border: '1px solid rgba(229, 193, 88, 0.3)',
      borderRadius: '50px',
      padding: '8px 8px 8px 20px',
      display: 'flex',
      alignItems: 'center',
      gap: '16px',
      boxShadow: '0 8px 32px rgba(0,0,0,0.4)',
      width: 'max-content',
      maxWidth: '90vw'
    }}>
      <div style={{ display: 'flex', flexDirection: 'column' }}>
        <span style={{ fontSize: '12px', fontWeight: 600, color: '#E5C158', letterSpacing: '0.5px', textTransform: 'uppercase' }}>Додаток Eleven</span>
        <span style={{ fontSize: '10px', color: 'rgba(255,255,255,0.7)' }}>Завантажте для швидкого запису</span>
      </div>
      
      <button 
        onClick={handleInstallClick}
        style={{
          background: 'linear-gradient(135deg, #E5C158 0%, #C69C4E 100%)',
          color: '#120D0A',
          border: 'none',
          borderRadius: '50px',
          padding: '10px 20px',
          fontSize: '12px',
          fontWeight: 700,
          cursor: 'pointer',
          textTransform: 'uppercase',
          letterSpacing: '0.5px'
        }}
      >
        Встановити
      </button>
      
      <button 
        onClick={dismissPrompt}
        style={{
          background: 'transparent',
          border: 'none',
          color: 'rgba(255,255,255,0.5)',
          padding: '8px',
          cursor: 'pointer',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center'
        }}
        aria-label="Закрити"
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M18 6L6 18M6 6l12 12" />
        </svg>
      </button>
    </div>
  );
}

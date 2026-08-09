"use client";
import { SessionProvider } from "next-auth/react";
import { useEffect, useState } from "react";

export function Providers({ children }: { children: React.ReactNode }) {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
    
    // Register Service Worker for PWA
    if ('serviceWorker' in navigator) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('/sw.js').catch(err => {
          console.error('Service Worker registration failed:', err);
        });
      });
    }

    const applyTheme = () => {
      let savedTheme = localStorage.getItem("eleven-theme");
      if (!savedTheme) {
        savedTheme = "warm-luxury";
        localStorage.setItem("eleven-theme", "warm-luxury");
      }
      
      document.documentElement.classList.remove("theme-wood", "theme-warm");
      if (savedTheme === "dark-wood") {
        document.documentElement.classList.add("theme-wood");
      } else if (savedTheme === "warm-luxury") {
        document.documentElement.classList.add("theme-warm");
      }
    };

    applyTheme();

    window.addEventListener("eleven-theme-change", applyTheme);
    return () => window.removeEventListener("eleven-theme-change", applyTheme);
  }, []);

  return <SessionProvider>{children}</SessionProvider>;
}


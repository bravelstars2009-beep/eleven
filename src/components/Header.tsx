"use client";
import Link from "next/link";
import { useSession, signIn } from "next-auth/react";
import { useEffect, useState } from "react";

export function Header() {
  const { data: session } = useSession();
  const [currentTheme, setCurrentTheme] = useState("classic");

  useEffect(() => {
    const saved = localStorage.getItem("eleven-theme") || "classic";
    setCurrentTheme(saved);

    const handleThemeChange = () => {
      setCurrentTheme(localStorage.getItem("eleven-theme") || "classic");
    };
    window.addEventListener("eleven-theme-change", handleThemeChange);
    return () => window.removeEventListener("eleven-theme-change", handleThemeChange);
  }, []);

  const selectTheme = (theme: string) => {
    localStorage.setItem("eleven-theme", theme);
    setCurrentTheme(theme);
    window.dispatchEvent(new Event("eleven-theme-change"));
  };
  
  return (
    <header className="header container" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
      <Link href="/" className="logo" style={{ textDecoration: 'none' }}>Eleven</Link>
      
      <div style={{ display: 'flex', alignItems: 'center', gap: '20px' }}>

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


import type { Metadata } from "next";
import "./globals.css";
import "./festive-calendar.css";

export const metadata: Metadata = {
  title: "Eleven Barbershop",
  description: "Преміальний барбершоп в Україні. Зручний онлайн-запис до професійних майстрів.",
  manifest: "/manifest.json",
  icons: {
    icon: "/icons/icon-192.png",
    apple: "/icons/icon-192.png",
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "Eleven",
  },
};

import { Providers } from "@/components/Providers";
import { Header } from "@/components/Header";
import { InstallPWA } from "@/components/InstallPWA";
import { SiteOnly } from "@/components/SiteOnly";
import { FestiveEffects } from "@/components/FestiveEffects";
import pool from "@/lib/db";

export const dynamic = 'force-dynamic';

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  let settings: any = {};
  try {
    const res = await pool.query(`SELECT key, value FROM site_settings`);
    settings = res.rows.reduce((acc, row) => {
      acc[row.key] = row.value;
      return acc;
    }, {});
  } catch (e) {
    console.error(e);
  }

  const phone = settings.phone || "+38 (000) 000-00-00";
  const displayPhone = phone.replace(/^tel:/i, "");
  const email = settings.email || "hello@eleven.ua";
  const address = settings.address || "Україна, Валенберга 12";
  const festiveEnabled = (settings.festive_theme || "new_year") === "new_year";
  const mapLat = settings.map_lat && /^-?\d+(\.\d+)?$/.test(String(settings.map_lat).trim()) ? String(settings.map_lat).trim() : "48.442420";
  const mapLng = settings.map_lng && /^-?\d+(\.\d+)?$/.test(String(settings.map_lng).trim()) ? String(settings.map_lng).trim() : "22.716545";

  return (
    <html lang="uk" data-festive={festiveEnabled ? "new_year" : "none"} suppressHydrationWarning>
      <head>
        <link rel="manifest" href="/manifest.json" />
        <meta name="theme-color" content="#0A0A0C" />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link href="https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700&family=Playfair+Display:ital,wght@0,400;0,500;0,600;0,700;1,400;1,500&display=swap" rel="stylesheet" />
      </head>
      <body>
        <div className="fixed-bg"></div>
        <div className={`fixed-overlay ${festiveEnabled ? "festive-overlay" : ""}`}></div>
        <Providers>
          <SiteOnly>
            <FestiveEffects enabled={festiveEnabled} />
            <Header festiveEnabled={festiveEnabled} />
            <InstallPWA />
          </SiteOnly>
          {children}
          <SiteOnly>
            <footer className="footer">
              <div className="container">
                <div className="footer-grid">
                  <div>
                    <div className="footer-brand">Eleven</div>
                    <p className="footer-text">
                      Преміальний барбершоп. Ми створюємо не просто зачіски — ми створюємо стиль, з яким ви відчуваєте себе впевнено.
                    </p>
                  </div>
                  <div>
                    <div className="footer-heading">Навігація</div>
                    <a href="/" className="footer-link">Головна</a>
                    <a href="/price" className="footer-link">Прайс</a>
                    <a href="/gallery" className="footer-link">Галерея</a>
                    <a href="/team" className="footer-link">Команда</a>
                  </div>
                  <div>
                    <div className="footer-heading">Контакти</div>
                    <a href={phone.startsWith("tel:") ? phone : `tel:${phone}`} className="footer-link">{displayPhone}</a>
                    <a href={`mailto:${email}`} className="footer-link">{email}</a>
                    <p className="footer-link" style={{ cursor: 'default' }}>{address}</p>
                  </div>
                </div>
                <div className="footer-map-wrap">
                  <iframe
                    src={`https://maps.google.com/maps?q=${mapLat},${mapLng}&t=&z=15&ie=UTF8&iwloc=&output=embed`}
                    width="100%"
                    height="100%"
                    style={{ border: 0 }}
                    allowFullScreen
                    loading="lazy"
                    referrerPolicy="no-referrer-when-downgrade"
                    title="Eleven Barbershop на карті"
                  ></iframe>
                </div>
                <div className="footer-bottom">
                  <span className="footer-copy">© 2026 Eleven Barbershop. Усі права захищено.</span>
                  <a href="https://t.me/MitsuSane" target="_blank" rel="noreferrer" className="footer-copy" style={{ textDecoration: 'none' }}>
                    Зроблено розробником MitsuSane
                  </a>
                </div>
              </div>
            </footer>
          </SiteOnly>
        </Providers>
      </body>
    </html>
  );
}

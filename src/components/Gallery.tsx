"use client";
import React, { useState } from "react";

const GALLERY_ITEMS = [
  { id: 1, type: "image", src: "/gallery/gallery_1.jpg", title: "Преміальна косметика", subtitle: "Професійний догляд для чоловіків" },
  { id: 2, type: "image", src: "/gallery/gallery_2.jpg", title: "Чоловічі шампуні та стайлінг", subtitle: "Тільки брендові засоби" },
  { id: 3, type: "video", src: "/gallery/gallery_video_1.mp4", title: "Атмосфера Eleven Reels", subtitle: "Дивитись відео зі звуком" },
  { id: 4, type: "image", src: "/gallery/gallery_3.jpg", title: "Робоче місце майстра", subtitle: "Комфорт та естетика в кожній деталі" },
  { id: 5, type: "image", src: "/gallery/gallery_4.jpg", title: "Комфорт у кріслі Eleven", subtitle: "Релакс та відпочинок у салоні" },
  { id: 6, type: "video", src: "/gallery/gallery_video_2.mp4", title: "Майстерність у деталях", subtitle: "Дивитись процес роботи" },
  { id: 7, type: "image", src: "/gallery/gallery_5.jpg", title: "Наш барбершоп Eleven", subtitle: "Стильний фасад та вивіска" },
  { id: 8, type: "image", src: "/gallery/gallery_6.jpg", title: "Інтер'єр Eleven", subtitle: "Ваш чоловічий клуб" },
];

export function Gallery() {
  const [filter, setFilter] = useState<"all" | "image" | "video">("all");
  const [activeItem, setActiveItem] = useState<any | null>(null);

  const filteredItems = GALLERY_ITEMS.filter(item => filter === "all" ? true : item.type === filter);

  return (
    <section className="light-section" style={{ padding: "80px 0", borderTop: "1px solid var(--border-dark)" }}>
      <div className="container">
        <div style={{ textAlign: "center", marginBottom: "40px" }}>
          <div style={{ fontSize: "12px", textTransform: "uppercase", letterSpacing: "2px", color: "var(--text-secondary)", marginBottom: "8px" }}>
            Eleven Barbershop · Галерея
          </div>
          <h2 style={{ fontFamily: "var(--font-serif)", fontSize: "42px", marginBottom: "16px" }}>
            Атмосфера нашого салону
          </h2>
          <p style={{ color: "var(--text-secondary)", maxWidth: "600px", margin: "0 auto 28px auto", fontSize: "16px" }}>
            Перегляньте наші роботи, атмосферу та короткі Reels з процесом стрижок і королівського гоління.
          </p>

          {/* LUXURY GLASSMORPHIC SEGMENTED FILTER */}
          <div style={{
            display: "inline-flex",
            alignItems: "center",
            background: "rgba(255, 255, 255, 0.04)",
            border: "1px solid rgba(229, 193, 88, 0.3)",
            borderRadius: "50px",
            padding: "6px",
            gap: "6px",
            boxShadow: "0 8px 32px rgba(0, 0, 0, 0.4)",
            backdropFilter: "blur(16px)",
            maxWidth: "100%",
            overflowX: "auto"
          }}>
            {[
              { id: "all", label: `✨ Усі матеріали (${GALLERY_ITEMS.length})` },
              { id: "image", label: "📸 Фотографії" },
              { id: "video", label: "🎬 Reels Відео" }
            ].map((tab) => {
              const isActive = filter === tab.id;
              return (
                <button
                  key={tab.id}
                  onClick={() => setFilter(tab.id as any)}
                  style={{
                    padding: "10px 24px",
                    borderRadius: "40px",
                    background: isActive ? "linear-gradient(135deg, #E5C158 0%, #C69C4E 100%)" : "transparent",
                    color: isActive ? "#120D0A" : "var(--text-secondary)",
                    border: "none",
                    cursor: "pointer",
                    fontSize: "13px",
                    fontWeight: isActive ? "700" : "500",
                    letterSpacing: "0.5px",
                    whiteSpace: "nowrap",
                    transition: "all 0.3s cubic-bezier(0.2, 0.8, 0.2, 1)",
                    boxShadow: isActive ? "0 4px 15px rgba(229, 193, 88, 0.4)" : "none"
                  }}
                  onMouseEnter={(e) => {
                    if (!isActive) {
                      e.currentTarget.style.color = "#FFF8ED";
                      e.currentTarget.style.background = "rgba(255, 255, 255, 0.06)";
                    }
                  }}
                  onMouseLeave={(e) => {
                    if (!isActive) {
                      e.currentTarget.style.color = "var(--text-secondary)";
                      e.currentTarget.style.background = "transparent";
                    }
                  }}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* MASONRY / GRID */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fill, minmax(270px, 1fr))",
            gap: "20px",
          }}
        >
          {filteredItems.map((item) => (
            <div
              key={item.id}
              onClick={() => setActiveItem(item)}
              style={{
                position: "relative",
                borderRadius: "16px",
                overflow: "hidden",
                cursor: "pointer",
                background: "#0d0a08",
                border: "1px solid var(--border-dark)",
                aspectRatio: item.type === "video" ? "9 / 16" : "4 / 5",
                boxShadow: "0 10px 30px rgba(0,0,0,0.3)",
                transition: "transform 0.3s cubic-bezier(0.2, 0.8, 0.2, 1)",
              }}
              className="gallery-card-item"
            >
              {item.type === "image" ? (
                <img
                  src={item.src}
                  alt={item.title}
                  style={{
                    width: "100%",
                    height: "100%",
                    objectFit: "cover",
                    transition: "transform 0.5s",
                  }}
                />
              ) : (
                <div style={{ position: "relative", width: "100%", height: "100%" }}>
                  <video
                    src={item.src}
                    muted
                    loop
                    autoPlay
                    playsInline
                    style={{
                      width: "100%",
                      height: "100%",
                      objectFit: "cover",
                    }}
                  />
                  <div
                    style={{
                      position: "absolute",
                      top: "16px",
                      right: "16px",
                      background: "rgba(0,0,0,0.7)",
                      color: "white",
                      padding: "6px 12px",
                      borderRadius: "20px",
                      fontSize: "11px",
                      fontWeight: "600",
                      display: "flex",
                      alignItems: "center",
                      gap: "6px",
                      border: "1px solid rgba(255,255,255,0.2)",
                    }}
                  >
                    ▶ REELS
                  </div>
                </div>
              )}

              {/* GRADIENT OVERLAY & TITLE */}
              <div
                style={{
                  position: "absolute",
                  bottom: 0,
                  left: 0,
                  width: "100%",
                  background: "linear-gradient(to top, rgba(0,0,0,0.9) 0%, transparent 100%)",
                  padding: "24px 16px 16px 16px",
                  color: "white",
                }}
              >
                <div style={{ fontWeight: "700", fontSize: "16px", marginBottom: "4px" }}>
                  {item.title}
                </div>
                <div style={{ fontSize: "12px", color: "var(--text-secondary)" }}>
                  {item.subtitle}
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* LIGHTBOX MODAL */}
      {activeItem && (
        <div
          style={{
            position: "fixed",
            top: 0,
            left: 0,
            width: "100vw",
            height: "100vh",
            background: "rgba(0,0,0,0.92)",
            backdropFilter: "blur(16px)",
            WebkitBackdropFilter: "blur(16px)",
            zIndex: 999999,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: "20px",
          }}
          onClick={() => setActiveItem(null)}
        >
          <div
            style={{
              position: "relative",
              maxWidth: "800px",
              maxHeight: "90vh",
              width: "100%",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {activeItem.type === "image" ? (
              <img
                src={activeItem.src}
                alt={activeItem.title}
                style={{
                  maxHeight: "78vh",
                  maxWidth: "100%",
                  borderRadius: "20px",
                  boxShadow: "0 25px 80px rgba(0,0,0,0.8)",
                }}
              />
            ) : (
              <video
                src={activeItem.src}
                controls
                autoPlay
                style={{
                  maxHeight: "78vh",
                  maxWidth: "100%",
                  borderRadius: "20px",
                  boxShadow: "0 25px 80px rgba(0,0,0,0.8)",
                }}
              />
            )}

            <div style={{ marginTop: "16px", textAlign: "center", color: "white" }}>
              <h3 style={{ fontSize: "20px", marginBottom: "4px" }}>{activeItem.title}</h3>
              <p style={{ color: "var(--text-secondary)", fontSize: "14px" }}>{activeItem.subtitle}</p>
            </div>

            <button
              onClick={() => setActiveItem(null)}
              style={{
                position: "absolute",
                top: "-45px",
                right: 0,
                background: "rgba(255,255,255,0.15)",
                color: "white",
                border: "none",
                width: "36px",
                height: "36px",
                borderRadius: "50%",
                cursor: "pointer",
                fontSize: "18px",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              ✕
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

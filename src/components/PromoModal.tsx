"use client";
import React, { useState } from "react";
import { IconScissors } from "@/components/Icons";

export function PromoModal({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
  const [activeStep, setActiveStep] = useState<"video" | "branding">("video");

  if (!isOpen) return null;

  return (
    <div
      style={{
        position: "fixed",
        top: 0,
        left: 0,
        width: "100vw",
        height: "100vh",
        background: "rgba(0, 0, 0, 0.88)",
        backdropFilter: "blur(16px)",
        WebkitBackdropFilter: "blur(16px)",
        zIndex: 999999,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "20px",
      }}
      onClick={onClose}
    >
      <div
        style={{
          position: "relative",
          maxWidth: "420px",
          width: "100%",
          background: "#120D0A",
          border: "2px solid rgba(229, 193, 88, 0.35)",
          borderRadius: "44px",
          padding: "16px",
          boxShadow: "0 25px 80px rgba(0, 0, 0, 0.8), 0 0 40px rgba(229, 193, 88, 0.15)",
          overflow: "hidden",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* PHONE TOP NOTCH / DYNAMIC ISLAND */}
        <div
          style={{
            position: "absolute",
            top: "24px",
            left: "50%",
            transform: "translateX(-50%)",
            width: "110px",
            height: "26px",
            background: "#000",
            borderRadius: "20px",
            zIndex: 10,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            border: "1px solid rgba(255,255,255,0.08)",
          }}
        >
          <div style={{ width: "10px", height: "10px", background: "#111", borderRadius: "50%" }}></div>
        </div>

        {/* PHONE DISPLAY SCREEN */}
        <div
          style={{
            position: "relative",
            width: "100%",
            height: "640px",
            borderRadius: "32px",
            overflow: "hidden",
            background: "#0a0705",
            display: "flex",
            flexDirection: "column",
          }}
        >
          {activeStep === "video" ? (
            <div style={{ position: "relative", width: "100%", height: "100%", display: "flex", flexDirection: "column" }}>
              <video
                src="/gallery/promo_video.mp4"
                autoPlay
                loop
                muted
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
                  bottom: 0,
                  left: 0,
                  width: "100%",
                  background: "linear-gradient(to top, rgba(0,0,0,0.95), transparent)",
                  padding: "40px 24px 24px 24px",
                  textAlign: "center",
                }}
              >
                <div style={{ fontSize: "11px", textTransform: "uppercase", letterSpacing: "2px", color: "#E5C158", marginBottom: "8px" }}>
                  Промо-Відео Eleven
                </div>
                <h3 style={{ fontFamily: "var(--font-serif)", fontSize: "22px", color: "#FFF8ED", marginBottom: "16px" }}>
                  Досвід справжнього барбершопу
                </h3>
                <button
                  onClick={() => setActiveStep("branding")}
                  style={{
                    background: "linear-gradient(135deg, #E5C158 0%, #C69C4E 100%)",
                    color: "#120D0A",
                    border: "none",
                    padding: "12px 24px",
                    borderRadius: "30px",
                    fontSize: "13px",
                    fontWeight: "700",
                    cursor: "pointer",
                    boxShadow: "0 6px 20px rgba(229, 193, 88, 0.4)",
                    transition: "transform 0.2s",
                  }}
                >
                  ПЕРЕЙТИ ДО БРЕНДИНГУ ELEVEN
                </button>
              </div>
            </div>
          ) : (
            <div
              style={{
                position: "relative",
                width: "100%",
                height: "100%",
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                justifyContent: "center",
                padding: "32px",
                textAlign: "center",
                background: "radial-gradient(circle at 50% 20%, #2A1D15 0%, #120D0A 80%)",
                animation: "fadeIn 0.5s ease",
              }}
            >
              <div
                style={{
                  width: "80px",
                  height: "80px",
                  borderRadius: "50%",
                  background: "rgba(229, 193, 88, 0.15)",
                  border: "2px solid #E5C158",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  color: "#E5C158",
                  marginBottom: "24px",
                  boxShadow: "0 0 40px rgba(229, 193, 88, 0.3)",
                }}
              >
                <IconScissors size={34} />
              </div>
              <h2 style={{ fontFamily: "var(--font-serif)", fontSize: "32px", color: "#FFF8ED", marginBottom: "12px" }}>
                Eleven Barbershop
              </h2>
              <p style={{ color: "#C8B8A2", fontSize: "14px", lineHeight: "1.6", marginBottom: "32px" }}>
                Твій стиль. Твої правила. Ми поєднуємо традиції королівського гоління з сучасними трендами та преміальним SPA.
              </p>

              <div style={{ display: "flex", flexDirection: "column", gap: "12px", width: "100%" }}>
                <button
                  onClick={() => {
                    onClose();
                    document.getElementById("booking")?.scrollIntoView({ behavior: "smooth" });
                  }}
                  style={{
                    background: "linear-gradient(135deg, #E5C158 0%, #C69C4E 100%)",
                    color: "#120D0A",
                    border: "none",
                    padding: "16px",
                    borderRadius: "14px",
                    fontSize: "14px",
                    fontWeight: "700",
                    cursor: "pointer",
                  }}
                >
                  ЗАБРОНЮВАТИ ВІЗИТ ЗАРАЗ
                </button>
                <button
                  onClick={() => setActiveStep("video")}
                  style={{
                    background: "transparent",
                    color: "#C8B8A2",
                    border: "1px solid rgba(229, 193, 88, 0.3)",
                    padding: "12px",
                    borderRadius: "14px",
                    fontSize: "13px",
                    cursor: "pointer",
                  }}
                >
                  Дивитись відео знову
                </button>
              </div>
            </div>
          )}
        </div>

        {/* CLOSE BUTTON */}
        <button
          onClick={onClose}
          style={{
            position: "absolute",
            top: "16px",
            right: "16px",
            background: "rgba(255,255,255,0.1)",
            color: "white",
            border: "none",
            width: "32px",
            height: "32px",
            borderRadius: "50%",
            cursor: "pointer",
            fontSize: "16px",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 20,
          }}
        >
          ✕
        </button>
      </div>
    </div>
  );
}

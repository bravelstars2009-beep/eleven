"use client";

import React from "react";
import { Gallery } from "@/components/Gallery";

export default function GalleryPage() {
  return (
    <main>
      <div className="container" style={{ paddingTop: '150px', paddingBottom: '60px' }}>
        <section className="page-hero" style={{ textAlign: 'center', marginBottom: '20px' }}>
          <h1 style={{ fontFamily: 'var(--font-serif)', fontSize: '52px', marginBottom: '16px' }}>
            Атмосфера Eleven
          </h1>
          <p style={{ fontSize: '18px', color: 'var(--text-secondary)', maxWidth: '640px', margin: '0 auto' }}>
            Фотографії нашого салону, процес роботи майстрів, інтер'єр та відео Reels зі звуком.
          </p>
        </section>
        
        <Gallery />
      </div>
    </main>
  );
}

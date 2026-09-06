import pool from "@/lib/db";

export const dynamic = 'force-dynamic';

export default async function TeamPage() {
  let barbers = [];
  try {
    const res = await pool.query(`SELECT * FROM barbers ORDER BY id ASC`);
    barbers = res.rows;
  } catch (e) {
    console.error(e);
  }

  return (
    <main>
      <div className="container">
        <section className="page-hero">
          <h1>Наша команда</h1>
          <p>
            Майстри своєї справи. Професіонали, яким ви можете довірити свій стиль.
          </p>
        </section>
      </div>

      <div className="wave-container">
        <svg viewBox="0 0 2880 100" preserveAspectRatio="none" className="animated-wave" shapeRendering="geometricPrecision">
          <path d="M0,50 C240,100 480,100 720,50 C960,0 1200,0 1440,50 C1680,100 1920,100 2160,50 C2400,0 2640,0 2880,50 L2880,100 L0,100 Z"></path>
        </svg>
      </div>

      <section className="light-section">
        <div className="container">
          <div className="grid-3">
            {barbers.map((b) => {
              const isLilya = b.name.toLowerCase().includes('ліл') || b.name.toLowerCase().includes('лил') || b.title.toLowerCase().includes('топ');
              return (
                <div key={b.id} className="barber-card">
                  <div className="barber-image-wrapper">
                    {b.image_base64 ? (
                      <img src={b.image_base64} className="barber-image" alt={b.name} />
                    ) : (
                      <div className="barber-image" style={{ background: 'var(--surface-3)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                        <span style={{ fontSize: '30px', color: 'var(--ink-faint)' }}>?</span>
                      </div>
                    )}
                  </div>
                  <div className="barber-name" style={isLilya ? { color: 'var(--accent-strong)', fontWeight: 600 } : {}}>
                    {b.name}
                  </div>
                  <div className="barber-role">{b.title}</div>
                </div>
              );
            })}
          </div>
        </div>
      </section>
    </main>
  );
}

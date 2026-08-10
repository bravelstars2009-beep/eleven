import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth/next";
import pool from "@/lib/db";

const ADMIN_EMAILS = ["vp4886408@gmail.com", "eleven.barberwork@gmail.com"];
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const result = await pool.query(`SELECT key, value FROM site_settings`);
    const settings = result.rows.reduce((acc, row) => {
      acc[row.key] = row.value;
      return acc;
    }, {});
    
    // Default settings if empty
    if (!settings.phone) settings.phone = "tel:+380000000000";
    if (!settings.email) settings.email = "hello@eleven.ua";
    if (!settings.address) settings.address = "Україна, Валенберга 12";
    if (!settings.time_slots) settings.time_slots = "10:00, 11:00, 12:00, 13:00, 14:00, 15:00, 16:00, 17:00, 18:00, 19:00";
    if (!settings.days_off) settings.days_off = "";
    if (!settings.hero_title) settings.hero_title = "Твій стиль.<br/><em>Твої правила.</em>";
    if (!settings.hero_description) settings.hero_description = "Не ховайся від світу. Дивись йому прямо в очі. Запишись онлайн за 1 хвилину.";

    return NextResponse.json(settings);
  } catch (error) {
    return NextResponse.json({ error: "Failed to fetch settings" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await getServerSession();
    if (!session || !ADMIN_EMAILS.includes(session.user?.email || '')) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json();
    const { phone, email, address, time_slots, days_off, admin_notify_only_liliya, admin_push_filter, hero_title, hero_description } = body;

    const query = `
      INSERT INTO site_settings (key, value)
      VALUES 
        ('phone', $1),
        ('email', $2),
        ('address', $3),
        ('time_slots', $4),
        ('days_off', $5),
        ('admin_notify_only_liliya', $6),
        ('admin_push_filter', $7),
        ('hero_title', $8),
        ('hero_description', $9)
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;
    `;

    await pool.query(query, [
      phone, 
      email, 
      address, 
      time_slots || "10:00, 11:00, 12:00, 13:00, 14:00, 15:00, 16:00, 17:00, 18:00, 19:00", 
      days_off || "",
      admin_notify_only_liliya === true ? 'true' : 'false',
      admin_push_filter || 'all',
      hero_title || 'Твій стиль.<br/><em>Твої правила.</em>',
      hero_description || 'Не ховайся від світу. Дивись йому прямо в очі. Запишись онлайн за 1 хвилину.'
    ]);
    return NextResponse.json({ success: true });
  } catch (error) {
    return NextResponse.json({ error: "Failed to update settings" }, { status: 500 });
  }
}

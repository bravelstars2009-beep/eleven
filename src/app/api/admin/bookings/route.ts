import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth/next";
import pool from "@/lib/db";

const ADMIN_EMAILS = ["vp4886408@gmail.com", "eleven.barberwork@gmail.com"];
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const session = await getServerSession();
    if (!session || !ADMIN_EMAILS.includes(session.user?.email || '')) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    // Очищаємо всі записи, дата яких вже минула (мінімум 1 день прострочки)
    await pool.query(`DELETE FROM bookings WHERE date < to_char(CURRENT_TIMESTAMP - INTERVAL '1 day', 'YYYY-MM-DD')`);

    const { searchParams } = new URL(req.url);
    const barberId = searchParams.get('barberId');

    let query = `
      SELECT b.*, t.phone as customerPhone 
      FROM bookings b 
      LEFT JOIN telegram_links t ON b.customerEmail = t.email 
      ORDER BY b.id DESC LIMIT 100
    `;
    let params: any[] = [];

    if (barberId && barberId !== 'all') {
      query = `
        SELECT b.*, t.phone as customerPhone 
        FROM bookings b 
        LEFT JOIN telegram_links t ON b.customerEmail = t.email 
        WHERE b.barberId = $1 
        ORDER BY b.id DESC LIMIT 100
      `;
      params = [barberId];
    }

    const result = await pool.query(query, params);
    return NextResponse.json({ bookings: result.rows });
  } catch (error) {
    return NextResponse.json({ error: "Failed to fetch bookings" }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const session = await getServerSession();
    if (!session || !ADMIN_EMAILS.includes(session.user?.email || '')) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const id = searchParams.get('id');

    if (!id) {
      return NextResponse.json({ error: "Missing ID" }, { status: 400 });
    }

    // Instead of completely deleting, we can update status to 'cancelled' or delete it.
    // User requested "delete button so there is no trash". We will DELETE it.
    await pool.query(`DELETE FROM bookings WHERE id = $1`, [id]);
    
    return NextResponse.json({ success: true });
  } catch (error) {
    return NextResponse.json({ error: "Failed to delete" }, { status: 500 });
  }
}

import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth/next";
import pool from "@/lib/db";

const ADMIN_EMAILS = ["vp4886408@gmail.com", "eleven.barberwork@gmail.com"];
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const result = await pool.query(`SELECT * FROM services ORDER BY id ASC`);
    return NextResponse.json({ services: result.rows });
  } catch (error) {
    return NextResponse.json({ error: "Failed to fetch services" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await getServerSession();
    if (!session || !ADMIN_EMAILS.includes(session.user?.email || '')) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json();
    const { id, name, price, description, duration = 60, category = 'haircuts', barber_id = 'all', image_url = null } = body;

    if (id) {
      // Update existing
      await pool.query(
        `UPDATE services SET name = $1, price = $2, description = $3, duration = $4, category = $5, barber_id = $6, image_url = $7 WHERE id = $8`,
        [name, price, description, duration, category, barber_id, image_url, id]
      );
    } else {
      // Insert new
      await pool.query(
        `INSERT INTO services (name, price, description, duration, category, barber_id, image_url) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [name, price, description || '', duration, category, barber_id, image_url]
      );
    }
    
    return NextResponse.json({ success: true });
  } catch (error) {
    return NextResponse.json({ error: "Failed to save service" }, { status: 500 });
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
    if (id) {
      await pool.query(`DELETE FROM services WHERE id = $1`, [id]);
    }
    return NextResponse.json({ success: true });
  } catch (error) {
    return NextResponse.json({ error: "Failed to delete service" }, { status: 500 });
  }
}

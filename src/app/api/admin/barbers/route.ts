import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth/next";
import pool from "@/lib/db";

const ADMIN_EMAILS = ["vp4886408@gmail.com", "eleven.barberwork@gmail.com"];
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    try {
      await pool.query(`ALTER TABLE barbers ADD COLUMN IF NOT EXISTS time_slots TEXT`);
    } catch (e) {
      console.log('Column time_slots might already exist or error adding it', e);
    }
    const result = await pool.query(`SELECT * FROM barbers ORDER BY id ASC`);
    return NextResponse.json({ barbers: result.rows });
  } catch (error) {
    return NextResponse.json({ error: "Failed to fetch barbers" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await getServerSession();
    if (!session || !ADMIN_EMAILS.includes(session.user?.email || '')) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json();
    const { id, name, title, image_base64, days_off, time_slots } = body;

    if (id) {
      // Update existing
      if (image_base64) {
        await pool.query(
          `UPDATE barbers SET name = $1, title = $2, image_base64 = $3, days_off = $4, time_slots = $5 WHERE id = $6`,
          [name, title, image_base64, days_off || '', time_slots || '', id]
        );
      } else {
        await pool.query(
          `UPDATE barbers SET name = $1, title = $2, days_off = $3, time_slots = $4 WHERE id = $5`,
          [name, title, days_off || '', time_slots || '', id]
        );
      }
    } else {
      // Insert new
      await pool.query(
        `INSERT INTO barbers (name, title, image_base64, days_off, time_slots) VALUES ($1, $2, $3, $4, $5)`,
        [name, title, image_base64 || null, days_off || '', time_slots || '']
      );
    }
    
    return NextResponse.json({ success: true });
  } catch (error) {
    return NextResponse.json({ error: "Failed to save barber" }, { status: 500 });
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
      await pool.query(`DELETE FROM barbers WHERE id = $1`, [id]);
    }
    return NextResponse.json({ success: true });
  } catch (error) {
    return NextResponse.json({ error: "Failed to delete barber" }, { status: 500 });
  }
}

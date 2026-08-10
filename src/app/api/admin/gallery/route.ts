import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth/next";
import pool from "@/lib/db";

const ADMIN_EMAILS = ["vp4886408@gmail.com", "eleven.barberwork@gmail.com"];
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const session = await getServerSession();
    if (!session || !ADMIN_EMAILS.includes(session.user?.email || '')) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { type, src, title, subtitle } = await req.json();

    if (!src || !type) {
      return NextResponse.json({ error: "Missing type or src" }, { status: 400 });
    }

    await pool.query(
      `INSERT INTO gallery (type, src, title, subtitle) VALUES ($1, $2, $3, $4)`,
      [type, src, title || '', subtitle || '']
    );

    return NextResponse.json({ success: true });
  } catch (error) {
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const session = await getServerSession();
    if (!session || !ADMIN_EMAILS.includes(session.user?.email || '')) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id } = await req.json();
    if (!id) return NextResponse.json({ error: "Missing id" }, { status: 400 });

    await pool.query(`DELETE FROM gallery WHERE id = $1`, [id]);
    return NextResponse.json({ success: true });
  } catch (error) {
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}

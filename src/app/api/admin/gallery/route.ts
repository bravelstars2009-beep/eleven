import { NextRequest, NextResponse } from "next/server";
import pool from "@/lib/db";
import { requirePerm } from "@/lib/auth";

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    if (!(await requirePerm('catalog.manage'))) {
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
    if (!(await requirePerm('catalog.manage'))) {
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

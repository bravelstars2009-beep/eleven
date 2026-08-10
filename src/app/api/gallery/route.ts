import { NextResponse } from "next/server";
import pool from "@/lib/db";

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const result = await pool.query(`SELECT * FROM gallery ORDER BY id ASC`);
    return NextResponse.json({ gallery: result.rows });
  } catch (error) {
    return NextResponse.json({ error: "Failed to fetch gallery" }, { status: 500 });
  }
}

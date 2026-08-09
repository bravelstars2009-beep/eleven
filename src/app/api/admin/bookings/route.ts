import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth/next";
import pool from "@/lib/db";

const ADMIN_EMAIL = "vp4886408@gmail.com";
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const session = await getServerSession();
    if (!session || session.user?.email !== ADMIN_EMAIL) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const barberId = searchParams.get('barberId');

    let query = `SELECT * FROM bookings ORDER BY id DESC LIMIT 100`;
    let params: any[] = [];

    if (barberId && barberId !== 'all') {
      query = `SELECT * FROM bookings WHERE barberId = $1 ORDER BY id DESC LIMIT 100`;
      params = [barberId];
    }

    const result = await pool.query(query, params);
    return NextResponse.json({ bookings: result.rows });
  } catch (error) {
    return NextResponse.json({ error: "Failed to fetch bookings" }, { status: 500 });
  }
}

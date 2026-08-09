import { NextResponse } from "next/server";
import pool from "@/lib/db";

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const barberId = searchParams.get('barberId');

  try {
    let query = `SELECT * FROM services ORDER BY id ASC`;
    let params: any[] = [];

    if (barberId && barberId !== 'all') {
      query = `SELECT * FROM services WHERE barber_id = 'all' OR barber_id = $1 ORDER BY id ASC`;
      params = [barberId];
    }

    const result = await pool.query(query, params);
    return NextResponse.json({ services: result.rows });
  } catch (error) {
    return NextResponse.json({ error: "Failed to fetch services" }, { status: 500 });
  }
}

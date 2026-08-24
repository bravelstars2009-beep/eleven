import { NextResponse } from 'next/server';
import pool from '@/lib/db';
export const dynamic = 'force-dynamic';
export async function GET() {
  const res = await pool.query('SELECT id, name, title FROM barbers');
  return NextResponse.json(res.rows);
}

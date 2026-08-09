import { NextResponse } from "next/server";
import pool from "@/lib/db";
import { getServerSession } from "next-auth/next";

export async function POST(req: Request) {
  try {
    const session = await getServerSession();
    const userId = session?.user?.email || "anonymous";
    const body = await req.json();
    const { subscription, role } = body;

    // role is either 'admin' or 'client'
    const finalRole = role || 'client';

    if (!subscription || !subscription.endpoint) {
      return NextResponse.json({ error: "Invalid subscription" }, { status: 400 });
    }

    const { endpoint, keys } = subscription;
    const { p256dh, auth } = keys;

    await pool.query(
      `INSERT INTO push_subscriptions (user_id, role, endpoint, p256dh, auth) 
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (endpoint) DO UPDATE 
       SET user_id = EXCLUDED.user_id, role = EXCLUDED.role, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth`,
      [userId, finalRole, endpoint, p256dh, auth]
    );

    return NextResponse.json({ success: true });
  } catch (error: any) {
    console.error("Push subscribe error:", error);
    return NextResponse.json({ error: "Internal Error" }, { status: 500 });
  }
}

export async function DELETE(req: Request) {
  try {
    const body = await req.json();
    const { endpoint } = body;
    if (endpoint) {
      await pool.query(`DELETE FROM push_subscriptions WHERE endpoint = $1`, [endpoint]);
    }
    return NextResponse.json({ success: true });
  } catch (error) {
    return NextResponse.json({ error: "Internal Error" }, { status: 500 });
  }
}

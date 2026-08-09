import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth/next";
import pool from "@/lib/db";
import sharp from "sharp";

export async function POST(req: NextRequest) {
  try {
    const session = await getServerSession();
    if (!session || !session.user?.email) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const formData = await req.formData();
    const file = formData.get("file") as File;
    
    if (!file) {
      return NextResponse.json({ error: "No file provided" }, { status: 400 });
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    
    // Compress and convert to WebP using sharp
    const webpBuffer = await sharp(buffer)
      .resize(200, 200, { fit: 'cover' })
      .webp({ quality: 80 })
      .toBuffer();

    const base64Image = `data:image/webp;base64,${webpBuffer.toString('base64')}`;

    // Save to user_profiles table
    await pool.query(
      `INSERT INTO user_profiles (email, avatar_base64) 
       VALUES ($1, $2) 
       ON CONFLICT (email) DO UPDATE SET avatar_base64 = EXCLUDED.avatar_base64`,
      [session.user.email, base64Image]
    );

    return NextResponse.json({ success: true, avatarUrl: base64Image });
  } catch (error) {
    console.error("Avatar upload error:", error);
    return NextResponse.json({ error: "Failed to upload avatar" }, { status: 500 });
  }
}

export async function GET(req: NextRequest) {
  try {
    const session = await getServerSession();
    if (!session || !session.user?.email) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const result = await pool.query(
      `SELECT avatar_base64 FROM user_profiles WHERE email = $1`,
      [session.user.email]
    );

    if (result.rows.length > 0) {
      return NextResponse.json({ avatarUrl: result.rows[0].avatar_base64 });
    }

    return NextResponse.json({ avatarUrl: null });
  } catch (error) {
    return NextResponse.json({ error: "Failed to fetch avatar" }, { status: 500 });
  }
}

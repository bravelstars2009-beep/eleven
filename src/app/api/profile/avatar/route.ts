import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth/next";
import pool from "@/lib/db";
import sharp from "sharp";

const MAX_FILE_BYTES = 5 * 1024 * 1024; // 5 МБ
const ALLOWED_MIME = new Set(["image/jpeg", "image/png", "image/webp", "image/avif", "image/gif"]);

export async function POST(req: NextRequest) {
  try {
    const session = await getServerSession();
    if (!session || !session.user?.email) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const formData = await req.formData();
    const file = formData.get("file");

    if (!(file instanceof File)) {
      return NextResponse.json({ error: "Файл не передано" }, { status: 400 });
    }
    if (file.size > MAX_FILE_BYTES) {
      return NextResponse.json({ error: "Максимальний розмір фото — 5 МБ" }, { status: 413 });
    }
    if (file.type && !ALLOWED_MIME.has(file.type)) {
      return NextResponse.json({ error: "Дозволені лише зображення (JPEG, PNG, WebP, AVIF)" }, { status: 415 });
    }

    const buffer = Buffer.from(await file.arrayBuffer());

    const webpBuffer = await sharp(buffer, { limitInputPixels: 25_000_000 })
      .resize(200, 200, { fit: "cover" })
      .webp({ quality: 80 })
      .toBuffer();

    const base64Image = `data:image/webp;base64,${webpBuffer.toString("base64")}`;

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

export async function GET() {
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
  } catch {
    return NextResponse.json({ error: "Failed to fetch avatar" }, { status: 500 });
  }
}

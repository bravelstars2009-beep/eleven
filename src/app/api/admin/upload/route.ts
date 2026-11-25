import { NextRequest, NextResponse } from "next/server";
import sharp from "sharp";
import { requirePerm } from "@/lib/auth";

const MAX_FILE_BYTES = 8 * 1024 * 1024; // 8 МБ
const ALLOWED_MIME = new Set(["image/jpeg", "image/png", "image/webp", "image/avif", "image/gif"]);

export async function POST(req: NextRequest) {
  try {
    if (!(await requirePerm("catalog.manage"))) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const formData = await req.formData();
    const file = formData.get("file");
    if (!(file instanceof File)) {
      return NextResponse.json({ error: "Файл не передано" }, { status: 400 });
    }
    if (file.size > MAX_FILE_BYTES) {
      return NextResponse.json({ error: "Максимальний розмір фото — 8 МБ" }, { status: 413 });
    }
    if (file.type && !ALLOWED_MIME.has(file.type)) {
      return NextResponse.json({ error: "Дозволені лише зображення (JPEG, PNG, WebP, AVIF)" }, { status: 415 });
    }

    const buffer = Buffer.from(await file.arrayBuffer());

    const processedBuffer = await sharp(buffer, { limitInputPixels: 25_000_000 })
      .resize(400, 400, { fit: "cover" })
      .webp({ quality: 80 })
      .toBuffer();

    const dataURI = `data:image/webp;base64,${processedBuffer.toString("base64")}`;

    return NextResponse.json({ success: true, url: dataURI });
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: "Failed to upload" }, { status: 500 });
  }
}

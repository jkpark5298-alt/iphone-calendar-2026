import { NextRequest, NextResponse } from "next/server";
import { assertRateLimit, clientIpFromRequest, isSameOriginRequest } from "../../../../lib/apiSecurity";
import { createDriveOriginalUploadSession, DriveAuthRevokedError } from "../../../../lib/googleDrive";

export const dynamic = "force-dynamic";

/** 앨범 원본 사진을 브라우저가 Drive에 직접 올릴 1회용 주소를 내준다. */
export async function POST(request: NextRequest) {
  // 이 앱 화면에서 보낸 요청만 받는다.
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: "요청 권한이 없습니다." }, { status: 401 });
  }
  const limited = assertRateLimit(`drive-original:${clientIpFromRequest(request)}`, 200, 60_000);
  if (limited) return limited;
  try {
    const body = (await request.json().catch(() => ({}))) as {
      albumId?: string; photoId?: string; fileName?: string; mimeType?: string; size?: number;
    };
    const origin = request.headers.get("origin") || request.nextUrl.origin;
    const result = await createDriveOriginalUploadSession({
      albumId: String(body.albumId || "album"),
      photoId: String(body.photoId || "photo"),
      fileName: String(body.fileName || "photo.jpg"),
      mimeType: String(body.mimeType || ""),
      size: Number(body.size),
      origin,
    });
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Drive 업로드를 시작하지 못했습니다.";
    const status = error instanceof DriveAuthRevokedError || /연결되지 않/.test(message) ? 401 : 500;
    console.error("google drive original session failed", message);
    return NextResponse.json({ error: message }, { status });
  }
}

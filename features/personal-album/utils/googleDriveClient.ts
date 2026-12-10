/** 원본 사진을 Drive에 직접 올리고 파일 ID를 돌려준다 (서버를 거치지 않아 큰 파일도 된다). */
export async function uploadOriginalToDrive(file: File, albumId: string, photoId: string): Promise<string> {
  const mimeType = file.type || (/\.hei[cf]$/i.test(file.name) ? "image/heic" : "image/jpeg");
  const response = await fetch("/api/google-drive/original-session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ albumId, photoId, fileName: file.name, mimeType, size: file.size }),
  });
  const session = (await response.json().catch(() => ({}))) as { uploadUrl?: string; error?: string };
  if (!response.ok || !session.uploadUrl) throw new Error(session.error || "Drive 원본 업로드를 시작하지 못했습니다.");
  const uploaded = await fetch(session.uploadUrl, { method: "PUT", headers: { "Content-Type": mimeType }, body: file });
  const created = (await uploaded.json().catch(() => ({}))) as { id?: string; size?: string };
  if (!uploaded.ok || !created.id) throw new Error("Drive 원본 업로드에 실패했습니다.");
  if (created.size && Number(created.size) !== file.size) throw new Error("Drive에 올라간 원본 크기가 다릅니다.");
  return created.id;
}

/** 원본 업로드를 하고, 실패하면 1번 더 시도한다. 두 번 다 실패하면 마지막 오류를 던진다. */
export async function uploadOriginalToDriveWithRetry(file: File, albumId: string, photoId: string): Promise<string> {
  try {
    return await uploadOriginalToDrive(file, albumId, photoId);
  } catch (error) {
    console.warn("original upload failed, retrying once", error);
    await new Promise((resolve) => setTimeout(resolve, 1500));
    return uploadOriginalToDrive(file, albumId, photoId);
  }
}

export async function uploadCompressedJpegToDrive(
  file: Blob,
  albumId: string,
  photoId: string,
): Promise<{ fileId: string; fileUrl: string; bytes: number }> {
  const body = new FormData();
  body.set("file", file, `${photoId}.jpg`);
  body.set("albumId", albumId);
  body.set("photoId", photoId);
  const response = await fetch("/api/google-drive/upload", { method: "POST", body });
  const payload = (await response.json().catch(() => ({}))) as {
    fileId?: string;
    fileUrl?: string;
    bytes?: number;
    error?: string;
  };
  if (!response.ok || !payload.fileId || !payload.fileUrl) {
    throw new Error(payload.error || "Google Drive 업로드에 실패했습니다.");
  }
  return { fileId: payload.fileId, fileUrl: payload.fileUrl, bytes: payload.bytes || file.size };
}

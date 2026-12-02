"use client";

import React, { useRef, useState } from "react";
import { filterUploadImageFiles } from "../lib/compressImageFile";

/** 일정 한 건에 붙는 사진. file이 있으면 아직 서버에 올리기 전(저장할 때 올림)이다. */
export type SchedulePhoto = { url: string; path?: string; file?: File };

export const MAX_SCHEDULE_PHOTOS = 10;

/** 일정 입력 폼의 메모 칸 + 사진 붙이기(사진첩 선택 / 복사한 사진 붙여넣기). */
export function ScheduleExtras({
  ready,
  memo,
  onMemo,
  photos,
  onAddFiles,
  onRemovePhoto,
  onOpenPhoto,
}: {
  /** null: 확인 중, false: DB에 메모·사진 열이 아직 없음, true: 사용 가능 */
  ready: boolean | null;
  memo: string;
  onMemo: (value: string) => void;
  photos: SchedulePhoto[];
  onAddFiles: (files: File[]) => void;
  onRemovePhoto: (index: number) => void;
  onOpenPhoto: (photo: SchedulePhoto) => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [hint, setHint] = useState("");

  if (ready === null) return null;
  if (ready === false) {
    return (
      <p className="scheduleExtrasSetup">
        메모·사진 칸은 Supabase에서 SQL(supabase/migrations/20261202_schedule_memo_photos.sql)을 한 번 실행한 뒤 사용할 수 있습니다.
      </p>
    );
  }

  const full = photos.length >= MAX_SCHEDULE_PHOTOS;

  async function pasteFromClipboard() {
    setHint("");
    try {
      const items = await navigator.clipboard.read();
      const files: File[] = [];
      for (const item of items) {
        for (const type of item.types) {
          if (!type.startsWith("image/")) continue;
          const blob = await item.getType(type);
          const ext = type.split("/")[1]?.replace("jpeg", "jpg").replace(/[^a-z0-9]/gi, "") || "png";
          files.push(new File([blob], `pasted-${Date.now()}-${files.length + 1}.${ext}`, { type }));
        }
      }
      if (files.length) onAddFiles(files);
      else setHint("복사된 사진이 없습니다. 사진을 먼저 복사해 주세요.");
    } catch {
      setHint("붙여넣기 권한이 없습니다. 메모 칸을 길게 눌러 붙여넣거나(PC는 Ctrl+V) 사진첩을 이용해 주세요.");
    }
  }

  return (
    <div className="scheduleExtras">
      <label className="scheduleExtrasMemo">
        <span>📝 메모 (추가 사항)</span>
        <textarea
          value={memo}
          onChange={(event) => onMemo(event.target.value)}
          rows={3}
          placeholder="장소, 준비물, 연락처 등 적어 두세요"
          aria-label="일정 메모"
        />
      </label>
      <div className="scheduleExtrasPhotoBar">
        <span>🖼️ 사진 {photos.length}/{MAX_SCHEDULE_PHOTOS}</span>
        <button type="button" disabled={full} onClick={() => fileRef.current?.click()}>
          📷 사진첩에서 선택
        </button>
        <button type="button" disabled={full} onClick={() => void pasteFromClipboard()}>
          📋 붙여넣기
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          multiple
          hidden
          onChange={(event) => {
            const files = filterUploadImageFiles(Array.from(event.target.files || []));
            event.target.value = "";
            setHint("");
            if (files.length) onAddFiles(files);
          }}
        />
      </div>
      {hint ? <p className="scheduleExtrasHint">{hint}</p> : null}
      {photos.length > 0 ? (
        <div className="scheduleExtrasThumbs">
          {photos.map((photo, index) => (
            <span className="scheduleExtrasThumb" key={`${photo.path || photo.url}-${index}`}>
              <button type="button" className="scheduleExtrasThumbImg" onClick={() => onOpenPhoto(photo)} aria-label={`사진 ${index + 1} 크게 보기`}>
                <img src={photo.url} alt="" draggable={false} />
              </button>
              {photo.file ? <em title="저장할 때 올라갑니다">대기</em> : null}
              <button type="button" className="scheduleExtrasThumbDel" onClick={() => onRemovePhoto(index)} aria-label={`사진 ${index + 1} 빼기`}>
                ×
              </button>
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}

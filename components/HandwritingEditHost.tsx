"use client";

import { useEffect, useState } from "react";
import { HandwritingModal } from "./HandwritingModal";
import { HANDWRITING_EDIT_EVENT, handwritingDrawnSize, isHandwritingImage, loadInk, type HandwritingEditDetail, type InkData } from "../lib/handwritingInk";
import { INLINE_IMG_WIDTH_VAR, applyInlineImageDisplaySize, refreshInlineImageTools } from "../lib/richImageSlots";

/**
 * 본문의 손글씨 그림에서 「✏️ 손글씨 수정」을 누르면(일기장·테마·일반정보수집 공통) 예전 획으로 손글씨 창을 다시 연다.
 * 「수정 완료」를 누르면 같은 자리의 그림만 새것으로 바꾸고, 편집기에 input 이벤트를 보내 각 화면의 저장이 돌게 한다.
 * 일반 사진에서 「✏️ 사진에 쓰기」를 누르면 그 사진을 바탕으로 연다(사진에 쓴 그림은 획 정보의 bg 로 원본 사진을 다시 깐다).
 */
export function HandwritingEditHost() {
  const [target, setTarget] = useState<{ detail: HandwritingEditDetail; ink: InkData | null; photoSrc: string | null } | null>(null);

  useEffect(() => {
    const onEdit = (event: Event) => {
      const detail = (event as CustomEvent<HandwritingEditDetail>).detail;
      if (!detail?.img) return;
      const src = detail.img.getAttribute("src") || "";
      if (!isHandwritingImage(src)) {
        // 일반 사진: 사진을 바탕으로 새로 쓴다
        if (src) setTarget({ detail, ink: null, photoSrc: src });
        return;
      }
      void loadInk(src)
        .then((ink) => setTarget({ detail, ink, photoSrc: ink.bg || null }))
        .catch((error) => {
          console.warn("손글씨 획 정보를 불러오지 못했습니다", error);
          window.alert("이 손글씨의 획 정보를 불러오지 못했습니다. 인터넷 연결을 확인하고 다시 눌러 주세요.");
        });
    };
    document.addEventListener(HANDWRITING_EDIT_EVENT, onEdit);
    return () => document.removeEventListener(HANDWRITING_EDIT_EVENT, onEdit);
  }, []);

  if (!target) return null;

  const { img, frame, editor } = target.detail;
  return (
    <HandwritingModal
      initialInk={target.ink}
      photoSrc={target.photoSrc}
      onCancel={() => setTarget(null)}
      onInsert={(src) => {
        setTarget(null);
        if (!editor.contains(img)) {
          window.alert("편집 중이던 본문이 바뀌어 손글씨를 바꾸지 못했습니다. 다시 열어 주세요.");
          return;
        }
        const resizedWidth = frame.dataset.resized === "1" ? parseFloat(frame.style.getPropertyValue(INLINE_IMG_WIDTH_VAR)) : NaN;
        // 손글씨는 쓴 크기 대비 지금 보이는 배율을 새 그림에도 적용한다(덧쓴 만큼 커지고, 줄여 둔 비율은 유지)
        const oldDrawn = handwritingDrawnSize(img.getAttribute("src"));
        const newDrawn = handwritingDrawnSize(src);
        const editorWidth = editor.clientWidth || Infinity;
        const commit = () => editor.dispatchEvent(new Event("input", { bubbles: true }));
        // 사진은 지금 보이는 크기를 그대로 둔다(손글씨처럼 「쓴 크기」로 다시 맞추지 않게)
        if (target.photoSrc) frame.dataset.hwFit = "1";
        img.addEventListener(
          "load",
          () => {
            // 크기를 직접 정해 둔 그림이면 가로는 그대로 두고 새 그림 비율에 맞춰 세로만 바꾼다
            if (Number.isFinite(resizedWidth) && oldDrawn && newDrawn) {
              const scale = resizedWidth / oldDrawn.w;
              const width = Math.min(newDrawn.w * scale, editorWidth);
              applyInlineImageDisplaySize(frame, width, (width * newDrawn.h) / newDrawn.w);
            } else if (Number.isFinite(resizedWidth) && img.naturalWidth > 0) {
              applyInlineImageDisplaySize(frame, resizedWidth, (resizedWidth * img.naturalHeight) / img.naturalWidth);
            }
            commit();
          },
          { once: true },
        );
        img.setAttribute("src", src);
        refreshInlineImageTools(frame);
        commit();
      }}
    />
  );
}

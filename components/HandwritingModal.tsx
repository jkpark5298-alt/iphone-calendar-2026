"use client";

import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { uploadHandwriting, type InkData } from "../lib/handwritingInk";
import { HIGHLIGHT_COLORS, PEN_COLORS, baseWidth, fromSavedStroke, toSavedStroke, type InkTool } from "../lib/inkCore";
import { InkPad, type InkPadHandle } from "./InkPad";
import { InkTools, handleInkUndoKeys } from "./InkTools";

/**
 * 손글씨 창 (굿노트 스타일) — 일기장·테마·일반정보수집의 [손글씨]
 * - 그리기는 공용 InkPad(필압, 손바닥 무시, 속도 굵기), 도구 줄은 InkTools
 * - 「본문에 넣기」는 그린 부분만 잘라 흰 바탕 PNG로 만들고, 그림과 획 정보를 저장소에 함께 올린다
 *   (나중에 「✏️ 손글씨 수정」으로 다시 열어 고친다. 서버에 못 올리면 그림만 넣는다)
 */

/** 넣을 그림의 최대 가로 크기(px) */
const EXPORT_MAX_WIDTH = 1600;

export function HandwritingModal({
  onCancel,
  onInsert,
  initialInk = null,
}: {
  onCancel: () => void;
  /** 넣을 그림 주소 (저장소 주소, 서버에 못 올렸으면 data: 주소) */
  onInsert: (src: string) => void;
  /** 고치기: 예전에 쓴 획 */
  initialInk?: InkData | null;
}) {
  const padRef = useRef<InkPadHandle>(null);
  const [tool, setTool] = useState<InkTool>("pen");
  const [penColor, setPenColor] = useState(PEN_COLORS[0]);
  const [highlightColor, setHighlightColor] = useState(HIGHLIGHT_COLORS[0]);
  const [size, setSize] = useState(3);
  const [fingerDraw, setFingerDraw] = useState(true);
  const [counts, setCounts] = useState({ undo: 0, redo: 0 });
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 3500);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    // 고치기: 예전 획을 왼쪽 위에 놓는다. 화면보다 크면(아이패드에서 쓰고 아이폰에서 고칠 때) 비율을 지켜 줄인다.
    const pad = padRef.current;
    if (initialInk && pad) {
      const { cssWidth, cssHeight } = pad.metrics();
      const margin = 24;
      const scale = Math.min(1, (cssWidth - margin * 2) / Math.max(1, initialInk.w), (cssHeight - margin * 2) / Math.max(1, initialInk.h));
      pad.setStrokes(initialInk.strokes.map((stroke) => fromSavedStroke(stroke, scale, margin, margin)));
      if (scale < 1) setNotice("화면에 맞게 줄여서 열었습니다.");
    }
    const onKey = (event: KeyboardEvent) => handleInkUndoKeys(event, () => padRef.current?.undo(), () => padRef.current?.redo());
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKey);
    };
    // 처음 열 때 한 번만
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const clearAll = () => {
    if (counts.undo === 0) return;
    if (!window.confirm("그린 내용을 모두 지울까요?")) return;
    padRef.current?.clear();
  };

  const toggleFinger = () => {
    const next = !fingerDraw;
    setFingerDraw(next);
    setNotice(next ? "손가락으로도 그립니다." : "손가락·손바닥 입력은 무시합니다.");
  };

  /** 그린 부분만 잘라 흰 바탕 그림으로 만든다. 획 정보는 잘라 낸 왼쪽 위를 기준으로 담는다. */
  const exportImage = (): { canvas: HTMLCanvasElement; ink: InkData } | null => {
    const pad = padRef.current;
    const canvas = pad?.canvas();
    if (!pad || !canvas) return null;
    const strokes = pad.getStrokes();
    const drawn = strokes.filter((stroke) => stroke.tool !== "eraser");
    if (drawn.length === 0) return null;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const stroke of drawn) {
      const pad2 = (baseWidth(stroke) * (stroke.pressure ? 1.7 : 1)) / 2 + 2;
      for (const point of stroke.points) {
        minX = Math.min(minX, point.x - pad2);
        minY = Math.min(minY, point.y - pad2);
        maxX = Math.max(maxX, point.x + pad2);
        maxY = Math.max(maxY, point.y + pad2);
      }
    }
    const { dpr, cssWidth, cssHeight } = pad.metrics();
    const margin = 16;
    minX = Math.max(0, minX - margin);
    minY = Math.max(0, minY - margin);
    maxX = Math.min(cssWidth, maxX + margin);
    maxY = Math.min(cssHeight, maxY + margin);
    const w = maxX - minX;
    const h = maxY - minY;
    if (w < 2 || h < 2) return null;
    const scale = Math.min(dpr, EXPORT_MAX_WIDTH / w);
    const out = document.createElement("canvas");
    out.width = Math.max(1, Math.round(w * scale));
    out.height = Math.max(1, Math.round(h * scale));
    const ctx = out.getContext("2d");
    if (!ctx) return null;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.drawImage(canvas, minX * dpr, minY * dpr, w * dpr, h * dpr, 0, 0, out.width, out.height);
    const round1 = (value: number) => Math.round(value * 10) / 10;
    const ink: InkData = {
      v: 1,
      w: round1(w),
      h: round1(h),
      strokes: strokes.map((stroke) => toSavedStroke(stroke, minX, minY)),
    };
    return { canvas: out, ink };
  };

  const insert = async () => {
    if (saving) return;
    const result = exportImage();
    if (!result) {
      setNotice("아직 그린 내용이 없습니다.");
      return;
    }
    setSaving(true);
    try {
      const png = await new Promise<Blob | null>((resolve) => result.canvas.toBlob(resolve, "image/png"));
      if (!png) throw new Error("그림을 만들지 못했습니다.");
      const url = await uploadHandwriting(png, result.ink);
      onInsert(url);
    } catch (error) {
      console.warn("손글씨 저장소 업로드 실패, 그림만 넣습니다", error);
      window.alert("인터넷 연결 문제로 손글씨를 서버에 저장하지 못해 그림만 넣습니다. 이 손글씨는 나중에 「손글씨 수정」으로 고칠 수 없습니다.");
      onInsert(result.canvas.toDataURL("image/png"));
    } finally {
      setSaving(false);
    }
  };

  const cancel = () => {
    if (counts.undo > 0 && !window.confirm("그린 내용을 버리고 닫을까요?")) return;
    onCancel();
  };

  return (
    <div className="handwritingOverlay" role="dialog" aria-modal="true" aria-label="손글씨">
      <InkTools
        tool={tool}
        onTool={setTool}
        penColor={penColor}
        onPenColor={setPenColor}
        highlightColor={highlightColor}
        onHighlightColor={setHighlightColor}
        size={size}
        onSize={setSize}
        counts={counts}
        onUndo={() => padRef.current?.undo()}
        onRedo={() => padRef.current?.redo()}
        onClear={clearAll}
        fingerDraw={fingerDraw}
        onToggleFinger={toggleFinger}
      >
        <div className="handwritingGroup handwritingActions">
          <button type="button" onClick={cancel} title="닫기">
            <X size={18} /> <span>닫기</span>
          </button>
          <button type="button" className="handwritingInsert" onClick={() => void insert()} disabled={saving}>
            {saving ? "저장 중…" : initialInk ? "수정 완료" : "본문에 넣기"}
          </button>
        </div>
      </InkTools>
      <InkPad
        ref={padRef}
        tool={tool}
        color={tool === "highlighter" ? highlightColor : penColor}
        size={size}
        fingerDraw={fingerDraw}
        onChange={setCounts}
        onPenDetected={() => {
          setFingerDraw(false);
          setNotice("✏️ 펜이 감지되어 손가락·손바닥 입력은 무시합니다. 손가락으로 그리려면 「손가락」을 켜세요.");
        }}
      >
        {notice ? (
          <p className="handwritingNotice" role="status">
            {notice}
          </p>
        ) : null}
      </InkPad>
    </div>
  );
}

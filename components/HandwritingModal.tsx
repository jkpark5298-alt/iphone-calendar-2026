"use client";

import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { uploadHandwriting, type InkData } from "../lib/handwritingInk";
import { HIGHLIGHT_COLORS, PEN_COLORS, baseWidth, drawStroke, fromSavedStroke, toSavedStroke, type InkTool } from "../lib/inkCore";
import { InkPad, type InkPadHandle } from "./InkPad";
import { InkTools, handleInkUndoKeys } from "./InkTools";

/**
 * 손글씨 창 (굿노트 스타일) — 일기장·테마·일반정보수집의 [손글씨]
 * - 그리기는 공용 InkPad(필압, 손바닥 무시, 속도 굵기), 도구 줄은 InkTools
 * - 「본문에 넣기」는 그린 부분만 잘라 흰 바탕 PNG로 만들고, 그림과 획 정보를 저장소에 함께 올린다
 *   (나중에 「✏️ 손글씨 수정」으로 다시 열어 고친다. 서버에 못 올리면 그림만 넣는다)
 * - 사진에 쓰기(photoSrc): 사진을 바탕으로 깔고 그 위에 쓴다. 「완료」하면 사진+글씨를 합친 JPG를 올리고,
 *   획 정보에 원본 사진 주소(bg)를 적어 두어 다시 열면 원본 위에 획만 다시 올린다. 좌표는 사진 폭 1000 기준.
 */

/** 사진에 쓸 때 획 좌표의 사진 폭 */
const PHOTO_UNITS = 1000;
/** 사진+글씨 결과의 최대 가로(px) */
const PHOTO_EXPORT_MAX = 1600;

/** 그림 픽셀을 읽을 수 있게(교차 출처 허용) 사진을 불러온다. 캐시된 다른 응답과 섞이지 않게 주소에 표시를 붙인다. */
function loadPhotoForCanvas(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const isData = src.startsWith("data:") || src.startsWith("blob:");
    if (!isData) img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("사진을 불러오지 못했습니다."));
    img.src = isData ? src : `${src}${src.includes("?") ? "&" : "?"}ink=1`;
  });
}

/** 넣을 그림의 최대 가로 크기(px) */
const EXPORT_MAX_WIDTH = 1600;

export function HandwritingModal({
  onCancel,
  onInsert,
  initialInk = null,
  photoSrc = null,
}: {
  onCancel: () => void;
  /** 넣을 그림 주소 (저장소 주소, 서버에 못 올렸으면 data: 주소) */
  onInsert: (src: string) => void;
  /** 고치기: 예전에 쓴 획 */
  initialInk?: InkData | null;
  /** 사진에 쓰기: 바탕 사진 주소 */
  photoSrc?: string | null;
}) {
  const padRef = useRef<InkPadHandle>(null);
  const areaRef = useRef<HTMLDivElement>(null);
  const photoRef = useRef<HTMLImageElement | null>(null);
  const [photoBox, setPhotoBox] = useState({ width: 0, height: 0 });
  const [photoReady, setPhotoReady] = useState(false);
  const photoStrokesShownRef = useRef(false);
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
    if (initialInk && pad && !photoSrc) {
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

  // 사진에 쓰기: 사진을 불러와(픽셀을 읽을 수 있어야 합쳐서 저장할 수 있다) 화면에 비율대로 맞춘다
  useEffect(() => {
    if (!photoSrc) return;
    let cancelled = false;
    void loadPhotoForCanvas(photoSrc)
      .then((img) => {
        if (cancelled) return;
        photoRef.current = img;
        setPhotoReady(true);
      })
      .catch(() => {
        if (cancelled) return;
        window.alert("이 사진은 불러오지 못해 글씨를 쓸 수 없습니다. (다른 사이트의 사진이면 사진보관함으로 다시 넣은 뒤 써 주세요.)");
        onCancel();
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [photoSrc]);

  useEffect(() => {
    const area = areaRef.current;
    const img = photoRef.current;
    if (!photoReady || !area || !img) return;
    const fit = () => {
      const { width, height } = area.getBoundingClientRect();
      const ratio = img.naturalHeight / Math.max(1, img.naturalWidth);
      const w = Math.max(50, Math.min(width, height / ratio));
      setPhotoBox({ width: Math.floor(w), height: Math.floor(w * ratio) });
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(area);
    return () => observer.disconnect();
  }, [photoReady]);

  // 사진 크기가 정해지면 예전 획(사진 폭 1000 기준)을 올린다
  useEffect(() => {
    if (!photoSrc || photoBox.width === 0 || photoStrokesShownRef.current) return;
    const pad = padRef.current;
    if (!pad) return;
    photoStrokesShownRef.current = true;
    if (initialInk?.strokes.length) pad.setStrokes(initialInk.strokes.map((stroke) => fromSavedStroke(stroke)));
  }, [photoSrc, photoBox.width, initialInk]);

  /** 사진 + 글씨를 한 장(JPG)으로. 획은 따로 그린 뒤 얹는다(지우개가 사진까지 지우지 않게) */
  const exportPhoto = (): { canvas: HTMLCanvasElement; ink: InkData } | null => {
    const pad = padRef.current;
    const img = photoRef.current;
    if (!pad || !img || !photoSrc) return null;
    const strokes = pad.getStrokes();
    const outW = Math.min(PHOTO_EXPORT_MAX, img.naturalWidth);
    const ratio = img.naturalHeight / Math.max(1, img.naturalWidth);
    const outH = Math.max(1, Math.round(outW * ratio));
    const out = document.createElement("canvas");
    out.width = outW;
    out.height = outH;
    const ctx = out.getContext("2d");
    const layer = document.createElement("canvas");
    layer.width = outW;
    layer.height = outH;
    const layerCtx = layer.getContext("2d");
    if (!ctx || !layerCtx) return null;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, outW, outH);
    ctx.drawImage(img, 0, 0, outW, outH);
    const k = outW / PHOTO_UNITS;
    for (const stroke of strokes) drawStroke(layerCtx, fromSavedStroke(toSavedStroke(stroke), k));
    ctx.drawImage(layer, 0, 0);
    const round1 = (value: number) => Math.round(value * 10) / 10;
    return {
      canvas: out,
      ink: { v: 1, w: PHOTO_UNITS, h: round1(PHOTO_UNITS * ratio), bg: photoSrc, strokes: strokes.map((stroke) => toSavedStroke(stroke)) },
    };
  };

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
    let result: { canvas: HTMLCanvasElement; ink: InkData } | null = null;
    try {
      result = photoSrc ? exportPhoto() : exportImage();
    } catch (error) {
      // 사진 픽셀을 읽을 수 없는 경우(교차 출처) 등
      console.warn("사진과 글씨를 합치지 못했습니다", error);
      window.alert("이 사진에는 글씨를 합쳐 저장할 수 없습니다. 사진보관함으로 다시 넣은 뒤 써 주세요.");
      return;
    }
    if (!result) {
      setNotice(photoSrc ? "사진을 아직 불러오는 중입니다." : "아직 그린 내용이 없습니다.");
      return;
    }
    if (photoSrc && counts.undo === 0 && !initialInk) {
      setNotice("아직 쓴 내용이 없습니다.");
      return;
    }
    const ext = photoSrc ? "jpg" : "png";
    const type = photoSrc ? "image/jpeg" : "image/png";
    setSaving(true);
    try {
      const blob = await new Promise<Blob | null>((resolve) => result!.canvas.toBlob(resolve, type, 0.88));
      if (!blob) throw new Error("그림을 만들지 못했습니다.");
      const url = await uploadHandwriting(blob, result.ink, ext);
      onInsert(url);
    } catch (error) {
      console.warn("손글씨 저장소 업로드 실패, 그림만 넣습니다", error);
      window.alert("인터넷 연결 문제로 손글씨를 서버에 저장하지 못해 그림만 넣습니다. 이 손글씨는 나중에 「손글씨 수정」으로 고칠 수 없습니다.");
      onInsert(result.canvas.toDataURL(type, 0.88));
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
            {saving ? "저장 중…" : initialInk ? "수정 완료" : photoSrc ? "사진에 넣기" : "본문에 넣기"}
          </button>
        </div>
      </InkTools>
      {photoSrc ? (
        <div className="inkNoteArea handwritingPhotoArea" ref={areaRef}>
          {photoReady && photoBox.width > 0 ? (
            <InkPad
              ref={padRef}
              className="handwritingPaper handwritingPhoto"
              style={{
                width: photoBox.width,
                height: photoBox.height,
                flex: "0 0 auto",
                backgroundImage: `url("${photoRef.current?.src || ""}")`,
                backgroundSize: "100% 100%",
              }}
              logicalWidth={PHOTO_UNITS}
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
          ) : (
            <p className="inkNoteLoading">사진을 불러오는 중…</p>
          )}
        </div>
      ) : (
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
      )}
    </div>
  );
}

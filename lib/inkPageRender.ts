/**
 * 손글씨 노트 쪽 그리기 — 쪽 배경(줄·모눈·점·빈 종이), 그림/PDF 내보내기, 본문에 넣을 그림 만들기.
 * 좌표는 모두 쪽 폭 1000(PAGE_WIDTH) 기준이다.
 */
import type { CSSProperties } from "react";
import { baseWidth, drawStroke, fromSavedStroke, toSavedStroke, type SavedStroke } from "./inkCore";
import { PAGE_HEIGHT, PAGE_WIDTH, type InkNote, type InkNotePage, type PageBackground } from "./inkNotes";
import type { InkData } from "./handwritingInk";

export const PAGE_BACKGROUNDS: Array<{ value: PageBackground; label: string }> = [
  { value: "lined", label: "줄" },
  { value: "grid", label: "모눈" },
  { value: "dot", label: "점" },
  { value: "blank", label: "빈 종이" },
];

/** 한 쪽의 줄 수. 모눈·점 간격도 같다 */
const ROWS = 44;
const CELL = PAGE_HEIGHT / ROWS;
const LINE_COLOR = "#e5eaf0";
const DOT_COLOR = "#b8c2cf";

export const pageBackgroundOf = (page: InkNotePage | undefined): PageBackground => page?.background || "lined";

/** 편집 화면의 쪽 배경 (CSS). cellPx = 화면에서 한 칸 높이 */
export function pageBackgroundStyle(background: PageBackground, pageHeightPx: number): CSSProperties {
  const cell = pageHeightPx / ROWS;
  const horizontal = `linear-gradient(to bottom, transparent calc(100% - 1px), ${LINE_COLOR} calc(100% - 1px))`;
  const vertical = `linear-gradient(to right, transparent calc(100% - 1px), ${LINE_COLOR} calc(100% - 1px))`;
  if (background === "blank") return { backgroundImage: "none" };
  if (background === "grid") return { backgroundImage: `${horizontal}, ${vertical}`, backgroundSize: `${cell}px ${cell}px` };
  if (background === "dot") {
    const r = Math.max(1, cell * 0.06);
    return {
      backgroundImage: `radial-gradient(circle, ${DOT_COLOR} ${r}px, transparent ${r + 0.6}px)`,
      backgroundSize: `${cell}px ${cell}px`,
      backgroundPosition: `${-cell / 2}px ${-cell / 2}px`,
    };
  }
  return { backgroundImage: horizontal, backgroundSize: `100% ${cell}px` };
}

/** 캔버스에 쪽 배경을 그린다 (scale = 캔버스 px / 쪽 단위) */
function drawPageBackground(ctx: CanvasRenderingContext2D, background: PageBackground, scale: number) {
  const width = PAGE_WIDTH * scale;
  const height = PAGE_HEIGHT * scale;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);
  if (background === "blank") return;
  const cell = CELL * scale;
  const line = Math.max(1, scale);
  if (background === "dot") {
    ctx.fillStyle = DOT_COLOR;
    const r = Math.max(1, cell * 0.06);
    for (let y = cell; y < height - 1; y += cell) {
      for (let x = cell; x < width - 1; x += cell) {
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    return;
  }
  ctx.fillStyle = LINE_COLOR;
  for (let k = 1; k < ROWS; k += 1) ctx.fillRect(0, k * cell - line, width, line);
  if (background === "grid") {
    for (let x = cell; x < width - 1; x += cell) ctx.fillRect(x - line, 0, line, height);
  }
}

/** 획만 투명 캔버스에 그린다(지우개가 배경까지 지우지 않게 따로 그려 합친다) */
function drawStrokesLayer(strokes: SavedStroke[], width: number, height: number, scale: number, offsetX = 0, offsetY = 0) {
  const layer = document.createElement("canvas");
  layer.width = Math.max(1, Math.round(width));
  layer.height = Math.max(1, Math.round(height));
  const ctx = layer.getContext("2d");
  if (ctx) for (const stroke of strokes) drawStroke(ctx, fromSavedStroke(stroke, scale, offsetX, offsetY));
  return layer;
}

/** 한 쪽 전체(배경 포함)를 그림으로. outWidth = 결과 폭(px) */
export function renderPageCanvas(page: InkNotePage, outWidth: number): HTMLCanvasElement {
  const scale = outWidth / PAGE_WIDTH;
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(PAGE_WIDTH * scale);
  canvas.height = Math.round(PAGE_HEIGHT * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;
  drawPageBackground(ctx, pageBackgroundOf(page), scale);
  ctx.drawImage(drawStrokesLayer(page.strokes, canvas.width, canvas.height, scale), 0, 0);
  return canvas;
}

const safeName = (text: string) => (text.trim() || "노트").replace(/[\\/:*?"<>|]+/g, "_").slice(0, 60);

/** 휴대폰이면 공유 창(사진에 저장 등), 아니면 내려받기 */
async function deliverFile(blob: Blob, fileName: string) {
  const file = new File([blob], fileName, { type: blob.type });
  const coarse = typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
  if (coarse && typeof navigator.share === "function" && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: fileName });
      return;
    } catch (error) {
      if ((error as DOMException)?.name === "AbortError") return; // 사용자가 닫음
      // 공유를 못 하면(시간이 지나 허용이 풀린 경우 등) 내려받기로
    }
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

const EXPORT_WIDTH = 1240; // A4 약 150dpi

export async function exportPagePng(note: InkNote, pageIndex: number) {
  const page = note.pages[pageIndex];
  if (!page) throw new Error("쪽을 찾지 못했습니다.");
  const canvas = renderPageCanvas(page, EXPORT_WIDTH);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("그림을 만들지 못했습니다.");
  await deliverFile(blob, `${safeName(note.title)}-${pageIndex + 1}쪽.png`);
}

export async function exportNotePdf(note: InkNote) {
  const { jsPDF } = await import("jspdf");
  const pdf = new jsPDF({ orientation: "p", unit: "mm", format: "a4", compress: true });
  const pageW = pdf.internal.pageSize.getWidth();
  const pageH = pdf.internal.pageSize.getHeight();
  note.pages.forEach((page, index) => {
    if (index > 0) pdf.addPage();
    const data = renderPageCanvas(page, EXPORT_WIDTH).toDataURL("image/jpeg", 0.9);
    pdf.addImage(data, "JPEG", 0, 0, pageW, pageH, undefined, "FAST");
  });
  await deliverFile(pdf.output("blob"), `${safeName(note.title)}.pdf`);
}

/** 본문에 넣을 때의 최대 폭(화면 px) */
const INSERT_MAX_WIDTH = 640;
const INSERT_MAX_SCALE = 0.8;
const INSERT_PNG_MAX = 1600;

/**
 * 쪽에서 글씨가 있는 부분만 잘라 본문용 그림 + 획 정보로 만든다(손글씨와 같은 형식 → 「손글씨 수정」 가능).
 * 배경 줄은 넣지 않는다. 글씨가 없으면 null.
 */
export function pageToHandwriting(page: InkNotePage): { canvas: HTMLCanvasElement; ink: InkData } | null {
  const drawn = page.strokes.filter((stroke) => stroke.tool !== "eraser" && stroke.points.length > 0);
  if (drawn.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const stroke of drawn) {
    const pad = (baseWidth(stroke) * (stroke.pressure ? 1.7 : 1)) / 2 + 2;
    for (const [x, y] of stroke.points) {
      minX = Math.min(minX, x - pad);
      minY = Math.min(minY, y - pad);
      maxX = Math.max(maxX, x + pad);
      maxY = Math.max(maxY, y + pad);
    }
  }
  const margin = 16;
  minX = Math.max(0, minX - margin);
  minY = Math.max(0, minY - margin);
  maxX = Math.min(PAGE_WIDTH, maxX + margin);
  maxY = Math.min(PAGE_HEIGHT, maxY + margin);
  const cropW = maxX - minX;
  const cropH = maxY - minY;
  if (cropW < 2 || cropH < 2) return null;

  // 화면 크기(획 정보 단위)와 그림 해상도(선명하게 2배까지)
  const scale = Math.min(INSERT_MAX_SCALE, INSERT_MAX_WIDTH / cropW);
  const w = cropW * scale;
  const h = cropH * scale;
  const pixel = Math.min(2, INSERT_PNG_MAX / w);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(w * pixel));
  canvas.height = Math.max(1, Math.round(h * pixel));
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const s = scale * pixel;
  ctx.drawImage(drawStrokesLayer(page.strokes, canvas.width, canvas.height, s, -minX * s, -minY * s), 0, 0);

  const round1 = (value: number) => Math.round(value * 10) / 10;
  const ink: InkData = {
    v: 1,
    w: round1(w),
    h: round1(h),
    strokes: page.strokes.map((stroke) => toSavedStroke(fromSavedStroke(stroke, scale, -minX * scale, -minY * scale))),
  };
  return { canvas, ink };
}

"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Eraser, Hand, Highlighter, PenLine, Redo2, Trash2, Undo2, X } from "lucide-react";
import { uploadHandwriting, type InkData } from "../lib/handwritingInk";

/**
 * 손글씨 창 (굿노트 스타일, 1단계)
 * - 화면 가득 캔버스, 애플 펜슬 필압(누르는 힘)에 따라 굵기가 바뀐다
 * - 손가락·마우스는 힘을 알 수 없어 움직이는 속도로 굵기를 바꾼다(천천히 굵게, 빠르게 가늘게) — 아이폰용
 * - 펜이 한 번 닿으면 손가락·손바닥 입력은 무시한다(「손가락」 버튼으로 다시 켤 수 있음)
 * - 펜 / 형광펜 / 지우개, 실행 취소·다시 실행, 부드러운 선
 * - 「본문에 넣기」는 그린 부분만 잘라 흰 바탕 PNG로 넘긴다 (일기장·테마·일반정보수집 공통)
 * - 2단계: 그림과 획 정보를 저장소에 함께 올려, 나중에 「✏️ 손글씨 수정」으로 다시 열어 고칠 수 있다
 *   (initialInk 로 받은 획을 그대로 펼친다. 서버에 못 올리면 예전처럼 그림만 넣는다)
 */

type Tool = "pen" | "highlighter" | "eraser";
/** p: 굵기용 힘 0~1 (펜은 실제 필압, 손가락·마우스는 속도로 만든 값), t: 시각(ms) */
type Point = { x: number; y: number; p: number; t?: number };
type Stroke = { tool: Tool; color: string; size: number; pressure: boolean; points: Point[] };

const PEN_COLORS = ["#1a2430", "#dc2626", "#2563eb", "#16a34a", "#ea580c", "#7c3aed"];
const HIGHLIGHT_COLORS = ["#facc15", "#4ade80", "#f472b6", "#60a5fa"];
const HIGHLIGHT_ALPHA = 0.35;
/** 넣을 그림의 최대 가로 크기(px) */
const EXPORT_MAX_WIDTH = 1600;

/** 도구별 실제 선 굵기 */
function baseWidth(stroke: Pick<Stroke, "tool" | "size">) {
  if (stroke.tool === "highlighter") return stroke.size * 4 + 6;
  if (stroke.tool === "eraser") return stroke.size * 4 + 10;
  return stroke.size;
}

/** 필압 0~1 → 굵기 배율 (보통 힘 0.5에서 1배) */
function pressureFactor(p: number) {
  return 0.35 + Math.min(1, Math.max(0, p)) * 1.3;
}

/**
 * 획의 중심선(다른 도구와 같은 중간점 곡선)을 약 2px 간격의 점으로 나눈다. 필압은 그 사이를 고르게 잇는다.
 */
function densifyStroke(points: Point[]): Point[] {
  const out: Point[] = [points[0]];
  const pushLine = (a: Point, b: Point) => {
    const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 2));
    for (let k = 1; k <= steps; k += 1) {
      const t = k / steps;
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, p: a.p + (b.p - a.p) * t });
    }
  };
  if (points.length < 3) {
    for (let i = 1; i < points.length; i += 1) pushLine(points[i - 1], points[i]);
    return out;
  }
  let start = points[0];
  for (let i = 1; i < points.length - 1; i += 1) {
    const control = points[i];
    const end = { x: (control.x + points[i + 1].x) / 2, y: (control.y + points[i + 1].y) / 2, p: (control.p + points[i + 1].p) / 2 };
    const approx = Math.hypot(control.x - start.x, control.y - start.y) + Math.hypot(end.x - control.x, end.y - control.y);
    const steps = Math.max(1, Math.ceil(approx / 2));
    for (let k = 1; k <= steps; k += 1) {
      const t = k / steps;
      const u = 1 - t;
      out.push({
        x: u * u * start.x + 2 * u * t * control.x + t * t * end.x,
        y: u * u * start.y + 2 * u * t * control.y + t * t * end.y,
        p: u * u * start.p + 2 * u * t * control.p + t * t * end.p,
      });
    }
    start = end;
  }
  pushLine(start, points[points.length - 1]);
  return out;
}

function drawStroke(ctx: CanvasRenderingContext2D, stroke: Stroke) {
  const points = stroke.points;
  if (points.length === 0) return;
  const width = baseWidth(stroke);
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  if (stroke.tool === "eraser") ctx.globalCompositeOperation = "destination-out";
  if (stroke.tool === "highlighter") ctx.globalAlpha = HIGHLIGHT_ALPHA;
  ctx.strokeStyle = stroke.tool === "eraser" ? "#000" : stroke.color;
  ctx.fillStyle = ctx.strokeStyle;

  if (points.length === 1) {
    const w = stroke.pressure ? width * pressureFactor(points[0].p) : width;
    ctx.beginPath();
    ctx.arc(points[0].x, points[0].y, w / 2, 0, Math.PI * 2);
    ctx.fill();
  } else if (stroke.tool === "pen" && stroke.pressure) {
    // 필압 펜: 점마다 굵기가 다른 외곽선을 만들어 한 번에 채운다.
    // (조각마다 따로 그리면 겹친 테두리가 진해져 이음매 자국이 보인다)
    // 중심선을 다른 도구와 같은 곡선으로 2px 간격으로 촘촘히 나눈 뒤, 점마다 굵기만큼 양옆으로 벌려 외곽선을 만든다.
    // (드문 점으로 바로 외곽선을 만들면 급히 꺾이는 곳에서 선이 부풀어 덩어리가 생긴다)
    const dense = densifyStroke(points);
    const radius = (i: number) => (width * pressureFactor(dense[i].p)) / 2;
    const left: Array<[number, number]> = [];
    const right: Array<[number, number]> = [];
    for (let i = 0; i < dense.length; i += 1) {
      const prev = dense[Math.max(0, i - 1)];
      const next = dense[Math.min(dense.length - 1, i + 1)];
      let dx = next.x - prev.x;
      let dy = next.y - prev.y;
      const len = Math.hypot(dx, dy) || 1;
      dx /= len;
      dy /= len;
      const r = radius(i);
      left.push([dense[i].x - dy * r, dense[i].y + dx * r]);
      right.push([dense[i].x + dy * r, dense[i].y - dx * r]);
    }
    ctx.beginPath();
    ctx.moveTo(left[0][0], left[0][1]);
    for (let i = 1; i < left.length; i += 1) ctx.lineTo(left[i][0], left[i][1]);
    for (let i = right.length - 1; i >= 0; i -= 1) ctx.lineTo(right[i][0], right[i][1]);
    ctx.closePath();
    // 시작·끝을 둥글게 (같은 경로라 한 번에 채워져 겹쳐 진해지지 않는다).
    // 원은 몸통과 같은 방향으로 그려야 한다 — 반대 방향이면 겹친 곳이 비어 끝에 흰 점이 생긴다.
    const polygon = [...left, ...right.slice().reverse()];
    let area = 0;
    for (let i = 0; i < polygon.length; i += 1) {
      const [x1, y1] = polygon[i];
      const [x2, y2] = polygon[(i + 1) % polygon.length];
      area += x1 * y2 - x2 * y1;
    }
    const counterClockwise = area < 0;
    const head = dense[0];
    const tail = dense[dense.length - 1];
    ctx.moveTo(head.x + radius(0), head.y);
    ctx.arc(head.x, head.y, radius(0), 0, Math.PI * 2, counterClockwise);
    ctx.moveTo(tail.x + radius(dense.length - 1), tail.y);
    ctx.arc(tail.x, tail.y, radius(dense.length - 1), 0, Math.PI * 2, counterClockwise);
    ctx.fill("nonzero");
  } else {
    // 형광펜·지우개·손가락: 한 경로로 그려 겹친 자리가 진해지지 않게 한다
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length - 1; i += 1) {
      const midX = (points[i].x + points[i + 1].x) / 2;
      const midY = (points[i].y + points[i + 1].y) / 2;
      ctx.quadraticCurveTo(points[i].x, points[i].y, midX, midY);
    }
    const last = points[points.length - 1];
    ctx.lineTo(last.x, last.y);
    ctx.stroke();
  }
  ctx.restore();
}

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
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  /** 그리는 중인 형광펜 획만 따로 그리는 윗장(겹친 자리가 진해지지 않게) */
  const liveRef = useRef<HTMLCanvasElement>(null);
  const strokesRef = useRef<Stroke[]>([]);
  const redoRef = useRef<Stroke[]>([]);
  const currentRef = useRef<Stroke | null>(null);
  const activePointerRef = useRef<number | null>(null);
  const penSeenRef = useRef(false);
  const fingerRef = useRef(true);
  const dprRef = useRef(1);

  const [tool, setTool] = useState<Tool>("pen");
  const [penColor, setPenColor] = useState(PEN_COLORS[0]);
  const [highlightColor, setHighlightColor] = useState(HIGHLIGHT_COLORS[0]);
  const [size, setSize] = useState(3);
  const [fingerDraw, setFingerDraw] = useState(true);
  const [counts, setCounts] = useState({ undo: 0, redo: 0 });
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);
  const inkLoadedRef = useRef(false);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 3500);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const syncCounts = () => setCounts({ undo: strokesRef.current.length, redo: redoRef.current.length });

  const redrawAll = useCallback(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(dprRef.current, 0, 0, dprRef.current, 0, 0);
    for (const stroke of strokesRef.current) drawStroke(ctx, stroke);
  }, []);

  /** 캔버스를 화면 크기(고해상도)에 맞춘다. 획은 화면 좌표로 보관하므로 다시 그리면 된다. */
  const fitCanvas = useCallback(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    dprRef.current = dpr;
    const { width, height } = wrap.getBoundingClientRect();
    for (const canvas of [canvasRef.current, liveRef.current]) {
      if (!canvas) continue;
      canvas.width = Math.max(1, Math.round(width * dpr));
      canvas.height = Math.max(1, Math.round(height * dpr));
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
    }
    redrawAll();
  }, [redrawAll]);

  useEffect(() => {
    fitCanvas();
    // 고치기: 예전 획을 왼쪽 위에 놓는다. 화면보다 크면(아이패드에서 쓰고 아이폰에서 고칠 때) 비율을 지켜 줄인다.
    if (initialInk && !inkLoadedRef.current && wrapRef.current) {
      inkLoadedRef.current = true;
      const { width, height } = wrapRef.current.getBoundingClientRect();
      const margin = 24;
      const scale = Math.min(1, (width - margin * 2) / Math.max(1, initialInk.w), (height - margin * 2) / Math.max(1, initialInk.h));
      strokesRef.current = initialInk.strokes.map((stroke) => ({
        tool: stroke.tool,
        color: stroke.color,
        size: stroke.size * scale,
        pressure: stroke.pressure,
        points: stroke.points.map(([x, y, p]) => ({ x: margin + x * scale, y: margin + y * scale, p })),
      }));
      redoRef.current = [];
      redrawAll();
      syncCounts();
      if (scale < 1) setNotice("화면에 맞게 줄여서 열었습니다.");
    }
    const observer = new ResizeObserver(() => fitCanvas());
    if (wrapRef.current) observer.observe(wrapRef.current);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      observer.disconnect();
      document.body.style.overflow = prevOverflow;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitCanvas]);

  const undo = useCallback(() => {
    const last = strokesRef.current.pop();
    if (!last) return;
    redoRef.current.push(last);
    redrawAll();
    syncCounts();
  }, [redrawAll]);

  const redo = useCallback(() => {
    const next = redoRef.current.pop();
    if (!next) return;
    strokesRef.current.push(next);
    redrawAll();
    syncCounts();
  }, [redrawAll]);

  // PC: Ctrl+Z / Ctrl+Shift+Z(또는 Ctrl+Y), Esc는 닫기
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const mod = event.ctrlKey || event.metaKey;
      if (mod && event.key.toLowerCase() === "z") {
        event.preventDefault();
        if (event.shiftKey) redo();
        else undo();
      } else if (mod && event.key.toLowerCase() === "y") {
        event.preventDefault();
        redo();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undo, redo]);

  /**
   * 화면 좌표 → 캔버스 점. 펜은 실제 필압을 쓰고, 손가락·마우스는 바로 앞 점과의 속도로 힘을 만든다
   * (빠를수록 가늘게). 갑자기 바뀌지 않게 앞 값과 섞는다.
   */
  const pointFrom = (event: PointerEvent | React.PointerEvent, prev?: Point): Point => {
    const rect = canvasRef.current!.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    const t = event.timeStamp;
    if (event.pointerType === "pen") {
      return { x, y, t, p: event.pressure > 0 ? event.pressure : 0.5 };
    }
    if (!prev || prev.t === undefined) return { x, y, t, p: 0.55 };
    const dt = Math.max(1, t - prev.t);
    const speed = Math.hypot(x - prev.x, y - prev.y) / dt; // px/ms
    const target = Math.min(0.75, Math.max(0.2, 0.75 - speed * 0.28));
    return { x, y, t, p: prev.p * 0.65 + target * 0.35 };
  };

  /** 그리는 중: 펜·형광펜은 윗장에 획 전체를 다시 그리고(끝나면 본장에 옮김), 지우개만 본장에서 바로 지운다 */
  const drawLive = (stroke: Stroke) => {
    if (stroke.tool !== "eraser") {
      const live = liveRef.current;
      const ctx = live?.getContext("2d");
      if (!live || !ctx) return;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, live.width, live.height);
      ctx.setTransform(dprRef.current, 0, 0, dprRef.current, 0, 0);
      drawStroke(ctx, stroke);
      return;
    }
    const ctx = canvasRef.current?.getContext("2d");
    if (!ctx) return;
    const pts = stroke.points;
    const tail: Stroke = { ...stroke, points: pts.slice(Math.max(0, pts.length - 3)) };
    if (pts.length === 1) tail.points = pts;
    drawStroke(ctx, tail);
  };

  const onPointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (event.pointerType === "pen" && !penSeenRef.current) {
      penSeenRef.current = true;
      fingerRef.current = false;
      setFingerDraw(false);
      setNotice("✏️ 펜이 감지되어 손가락·손바닥 입력은 무시합니다. 손가락으로 그리려면 「손가락」을 켜세요.");
    }
    if (event.pointerType === "touch" && !fingerRef.current) return;
    if (activePointerRef.current !== null) return; // 한 번에 한 획만
    if (event.pointerType === "mouse" && event.button !== 0) return;
    event.preventDefault();
    activePointerRef.current = event.pointerId;
    event.currentTarget.setPointerCapture(event.pointerId);
    const stroke: Stroke = {
      tool,
      color: tool === "highlighter" ? highlightColor : penColor,
      size,
      // 펜 도구는 손가락·마우스도 굵기가 변하는 선으로 그린다(속도로 만든 힘)
      pressure: tool === "pen",
      points: [pointFrom(event)],
    };
    currentRef.current = stroke;
    drawLive(stroke);
  };

  const onPointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const stroke = currentRef.current;
    if (!stroke || event.pointerId !== activePointerRef.current) return;
    event.preventDefault();
    const native = event.nativeEvent as PointerEvent;
    const samples = typeof native.getCoalescedEvents === "function" ? native.getCoalescedEvents() : [];
    for (const sample of samples.length ? samples : [native]) {
      const last = stroke.points[stroke.points.length - 1];
      const point = pointFrom(sample, last);
      if (last && Math.abs(last.x - point.x) < 0.5 && Math.abs(last.y - point.y) < 0.5) continue;
      stroke.points.push(point);
    }
    drawLive(stroke);
  };

  const finishStroke = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (event.pointerId !== activePointerRef.current) return;
    activePointerRef.current = null;
    const stroke = currentRef.current;
    currentRef.current = null;
    if (!stroke) return;
    strokesRef.current.push(stroke);
    redoRef.current = [];
    if (stroke.tool !== "eraser") {
      const live = liveRef.current;
      const liveCtx = live?.getContext("2d");
      if (live && liveCtx) {
        liveCtx.setTransform(1, 0, 0, 1, 0, 0);
        liveCtx.clearRect(0, 0, live.width, live.height);
      }
    }
    // 마지막 구간까지 정확히 반영(부드러운 곡선의 끝부분)
    redrawAll();
    syncCounts();
  };

  const clearAll = () => {
    if (strokesRef.current.length === 0) return;
    if (!window.confirm("그린 내용을 모두 지울까요?")) return;
    strokesRef.current = [];
    redoRef.current = [];
    redrawAll();
    syncCounts();
  };

  const toggleFinger = () => {
    const next = !fingerRef.current;
    fingerRef.current = next;
    setFingerDraw(next);
    setNotice(next ? "손가락으로도 그립니다." : "손가락·손바닥 입력은 무시합니다.");
  };

  /** 그린 부분만 잘라 흰 바탕 그림으로 만든다. 획 정보는 잘라 낸 왼쪽 위를 기준으로 담는다. */
  const exportImage = (): { canvas: HTMLCanvasElement; ink: InkData } | null => {
    const canvas = canvasRef.current;
    const drawn = strokesRef.current.filter((stroke) => stroke.tool !== "eraser");
    if (!canvas || drawn.length === 0) return null;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const stroke of drawn) {
      const pad = baseWidth(stroke) * (stroke.pressure ? 1.7 : 1) / 2 + 2;
      for (const point of stroke.points) {
        minX = Math.min(minX, point.x - pad);
        minY = Math.min(minY, point.y - pad);
        maxX = Math.max(maxX, point.x + pad);
        maxY = Math.max(maxY, point.y + pad);
      }
    }
    const margin = 16;
    const cssWidth = canvas.width / dprRef.current;
    const cssHeight = canvas.height / dprRef.current;
    minX = Math.max(0, minX - margin);
    minY = Math.max(0, minY - margin);
    maxX = Math.min(cssWidth, maxX + margin);
    maxY = Math.min(cssHeight, maxY + margin);
    const w = maxX - minX;
    const h = maxY - minY;
    if (w < 2 || h < 2) return null;
    const scale = Math.min(dprRef.current, EXPORT_MAX_WIDTH / w);
    const out = document.createElement("canvas");
    out.width = Math.max(1, Math.round(w * scale));
    out.height = Math.max(1, Math.round(h * scale));
    const ctx = out.getContext("2d");
    if (!ctx) return null;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, out.width, out.height);
    const d = dprRef.current;
    ctx.drawImage(canvas, minX * d, minY * d, w * d, h * d, 0, 0, out.width, out.height);
    const round1 = (value: number) => Math.round(value * 10) / 10;
    const ink: InkData = {
      v: 1,
      w: round1(w),
      h: round1(h),
      strokes: strokesRef.current.map((stroke) => ({
        tool: stroke.tool,
        color: stroke.color,
        size: round1(stroke.size),
        pressure: stroke.pressure,
        points: stroke.points.map((point) => [round1(point.x - minX), round1(point.y - minY), Math.round(point.p * 100) / 100] as [number, number, number]),
      })),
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
    if (strokesRef.current.length > 0 && !window.confirm("그린 내용을 버리고 닫을까요?")) return;
    onCancel();
  };

  const colors = tool === "highlighter" ? HIGHLIGHT_COLORS : PEN_COLORS;
  const activeColor = tool === "highlighter" ? highlightColor : penColor;

  return (
    <div className="handwritingOverlay" role="dialog" aria-modal="true" aria-label="손글씨">
      <div className="handwritingBar">
        <div className="handwritingGroup" role="radiogroup" aria-label="도구">
          <button type="button" className={tool === "pen" ? "active" : ""} aria-pressed={tool === "pen"} onClick={() => setTool("pen")} title="펜">
            <PenLine size={18} /> <span>펜</span>
          </button>
          <button type="button" className={tool === "highlighter" ? "active" : ""} aria-pressed={tool === "highlighter"} onClick={() => setTool("highlighter")} title="형광펜">
            <Highlighter size={18} /> <span>형광펜</span>
          </button>
          <button type="button" className={tool === "eraser" ? "active" : ""} aria-pressed={tool === "eraser"} onClick={() => setTool("eraser")} title="지우개">
            <Eraser size={18} /> <span>지우개</span>
          </button>
        </div>
        {tool !== "eraser" ? (
          <div className="handwritingGroup handwritingColors" aria-label="색">
            {colors.map((color) => (
              <button
                key={color}
                type="button"
                className={`handwritingColor${activeColor === color ? " active" : ""}`}
                style={{ background: color }}
                aria-label={`색 ${color}`}
                aria-pressed={activeColor === color}
                onClick={() => (tool === "highlighter" ? setHighlightColor(color) : setPenColor(color))}
              />
            ))}
          </div>
        ) : null}
        <label className="handwritingSize">
          굵기
          <input type="range" min={1} max={12} value={size} onChange={(event) => setSize(Number(event.target.value))} />
        </label>
        <div className="handwritingGroup">
          <button type="button" onClick={undo} disabled={counts.undo === 0} title="실행 취소 (Ctrl+Z)">
            <Undo2 size={18} /> <span>취소</span>
          </button>
          <button type="button" onClick={redo} disabled={counts.redo === 0} title="다시 실행 (Ctrl+Shift+Z)">
            <Redo2 size={18} /> <span>다시</span>
          </button>
          <button type="button" onClick={clearAll} disabled={counts.undo === 0} title="모두 지우기">
            <Trash2 size={18} /> <span>모두</span>
          </button>
          <button
            type="button"
            className={fingerDraw ? "active" : ""}
            aria-pressed={fingerDraw}
            onClick={toggleFinger}
            title="손가락으로 그리기 켜기/끄기 (펜을 쓰면 자동으로 꺼짐)"
          >
            <Hand size={18} /> <span>손가락 {fingerDraw ? "켬" : "끔"}</span>
          </button>
        </div>
        <div className="handwritingGroup handwritingActions">
          <button type="button" onClick={cancel} title="닫기">
            <X size={18} /> <span>닫기</span>
          </button>
          <button type="button" className="handwritingInsert" onClick={() => void insert()} disabled={saving}>
            {saving ? "저장 중…" : initialInk ? "수정 완료" : "본문에 넣기"}
          </button>
        </div>
      </div>
      <div className="handwritingPaper" ref={wrapRef}>
        {notice ? (
          <p className="handwritingNotice" role="status">
            {notice}
          </p>
        ) : null}
        <canvas
          ref={canvasRef}
          className={`handwritingCanvas tool-${tool}`}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={finishStroke}
          onPointerCancel={finishStroke}
          onContextMenu={(event) => event.preventDefault()}
        />
        <canvas ref={liveRef} className="handwritingLive" aria-hidden="true" />
      </div>
    </div>
  );
}

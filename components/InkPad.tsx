"use client";

import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, type ReactNode } from "react";
import { baseWidth, drawStroke, type InkPoint, type InkTool, type LiveStroke } from "../lib/inkCore";

/**
 * 손글씨 캔버스 (손글씨 창·손글씨 노트 공용)
 * - 펜은 실제 필압, 손가락·마우스는 움직이는 속도로 굵기를 정한다
 * - 펜이 한 번 닿으면 onPenDetected 로 알리고, fingerDraw=false 이면 손가락·손바닥 입력은 무시한다
 * - logicalWidth 를 주면 획을 「캔버스 폭 = logicalWidth」 단위로 보관한다(노트 쪽처럼 기기마다 화면 크기가 달라도 같은 모양)
 *   주지 않으면 화면 px 단위
 */
export type InkPadHandle = {
  undo: () => void;
  redo: () => void;
  clear: () => void;
  getStrokes: () => LiveStroke[];
  setStrokes: (strokes: LiveStroke[]) => void;
  canvas: () => HTMLCanvasElement | null;
  /** dpr: 화면 배율, scale: 화면 px ÷ 보관 단위 */
  metrics: () => { dpr: number; scale: number; cssWidth: number; cssHeight: number };
};

type Props = {
  tool: InkTool;
  color: string;
  /** 굵기(화면 px) */
  size: number;
  fingerDraw: boolean;
  onPenDetected?: () => void;
  onChange?: (counts: { undo: number; redo: number }) => void;
  logicalWidth?: number;
  className?: string;
  style?: React.CSSProperties;
  children?: ReactNode;
};

export const InkPad = forwardRef<InkPadHandle, Props>(function InkPad(
  { tool, color, size, fingerDraw, onPenDetected, onChange, logicalWidth, className = "handwritingPaper", style, children },
  ref,
) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  /** 그리는 중인 펜·형광펜 획만 따로 그리는 윗장(끝나면 본장에 옮김) */
  const liveRef = useRef<HTMLCanvasElement>(null);
  const strokesRef = useRef<LiveStroke[]>([]);
  const redoRef = useRef<LiveStroke[]>([]);
  const currentRef = useRef<LiveStroke | null>(null);
  /** 화면 그리기는 한 화면 주기(requestAnimationFrame)에 한 번만 한다 */
  const frameRef = useRef<number | null>(null);
  /** 펜 예측 점(아직 오지 않은 앞쪽 몇 점): 그리기에만 쓰고 저장하지 않는다 → 펜 끝을 덜 늦게 따라온다 */
  const predictedRef = useRef<InkPoint[]>([]);
  /** 윗장에서 지난번에 그린 영역(캔버스 px). 다음에 이 부분만 지운다 */
  /** 획을 시작할 때 잰 캔버스 위치(점마다 재면 브라우저가 매번 배치를 다시 계산해 느려진다) */
  const rectRef = useRef<DOMRect | null>(null);
  const liveDirtyRef = useRef<{ x: number; y: number; w: number; h: number } | null>(null);
  const activePointerRef = useRef<number | null>(null);
  const penSeenRef = useRef(false);
  const fingerRef = useRef(fingerDraw);
  const dprRef = useRef(1);
  const scaleRef = useRef(1);
  const sizeRef = useRef({ width: 0, height: 0 });
  const onChangeRef = useRef(onChange);
  const onPenRef = useRef(onPenDetected);
  onChangeRef.current = onChange;
  onPenRef.current = onPenDetected;
  fingerRef.current = fingerDraw;

  const notify = () => onChangeRef.current?.({ undo: strokesRef.current.length, redo: redoRef.current.length });

  const prepare = (canvas: HTMLCanvasElement | null) => {
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return null;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const k = dprRef.current * scaleRef.current;
    ctx.setTransform(k, 0, 0, k, 0, 0);
    return ctx;
  };

  const redrawAll = useCallback(() => {
    const ctx = prepare(canvasRef.current);
    if (!ctx) return;
    for (const stroke of strokesRef.current) drawStroke(ctx, stroke);
  }, []);

  /** 캔버스를 감싼 칸 크기(고해상도)에 맞춘다. 획은 보관 단위로 있으므로 다시 그리면 된다. */
  const fitCanvas = useCallback(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const { width, height } = wrap.getBoundingClientRect();
    dprRef.current = dpr;
    scaleRef.current = logicalWidth ? Math.max(0.01, width / logicalWidth) : 1;
    sizeRef.current = { width, height };
    for (const canvas of [canvasRef.current, liveRef.current]) {
      if (!canvas) continue;
      canvas.width = Math.max(1, Math.round(width * dpr));
      canvas.height = Math.max(1, Math.round(height * dpr));
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
    }
    redrawAll();
  }, [logicalWidth, redrawAll]);

  useEffect(() => {
    fitCanvas();
    const observer = new ResizeObserver(() => fitCanvas());
    if (wrapRef.current) observer.observe(wrapRef.current);
    return () => observer.disconnect();
  }, [fitCanvas]);

  useImperativeHandle(
    ref,
    () => ({
      undo: () => {
        const last = strokesRef.current.pop();
        if (!last) return;
        redoRef.current.push(last);
        redrawAll();
        notify();
      },
      redo: () => {
        const next = redoRef.current.pop();
        if (!next) return;
        strokesRef.current.push(next);
        redrawAll();
        notify();
      },
      clear: () => {
        strokesRef.current = [];
        redoRef.current = [];
        redrawAll();
        notify();
      },
      getStrokes: () => strokesRef.current.slice(),
      setStrokes: (strokes) => {
        strokesRef.current = strokes.slice();
        redoRef.current = [];
        redrawAll();
        notify();
      },
      canvas: () => canvasRef.current,
      metrics: () => ({ dpr: dprRef.current, scale: scaleRef.current, cssWidth: sizeRef.current.width, cssHeight: sizeRef.current.height }),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [redrawAll],
  );

  /**
   * 화면 좌표 → 보관 단위 점. 펜은 실제 필압을 쓰고, 손가락·마우스는 바로 앞 점과의 속도(화면 px/ms)로 힘을 만든다
   * (빠를수록 가늘게). 갑자기 바뀌지 않게 앞 값과 섞는다.
   */
  const pointFrom = (event: PointerEvent | React.PointerEvent, prev?: InkPoint): InkPoint => {
    const rect = rectRef.current ?? canvasRef.current!.getBoundingClientRect();
    const scale = scaleRef.current;
    const x = (event.clientX - rect.left) / scale;
    const y = (event.clientY - rect.top) / scale;
    const t = event.timeStamp;
    if (event.pointerType === "pen") {
      const raw = event.pressure > 0 ? event.pressure : 0.5;
      // 필압 값의 잔떨림이 굵기 흔들림으로 보이지 않게 앞 값과 섞는다
      return { x, y, t, p: prev ? prev.p * 0.6 + raw * 0.4 : raw };
    }
    if (!prev || prev.t === undefined) return { x, y, t, p: 0.55 };
    const dt = Math.max(1, t - prev.t);
    const speed = (Math.hypot(x - prev.x, y - prev.y) * scale) / dt;
    const target = Math.min(0.75, Math.max(0.2, 0.75 - speed * 0.28));
    return { x, y, t, p: prev.p * 0.65 + target * 0.35 };
  };

  /** 그리는 중: 펜·형광펜은 윗장에 획 전체를 다시 그리고, 지우개만 본장에서 바로 지운다 */
  const drawLive = (stroke: LiveStroke) => {
    if (stroke.tool !== "eraser") {
      const canvas = liveRef.current;
      const ctx = canvas?.getContext("2d");
      if (!canvas || !ctx) return;
      const predicted = predictedRef.current;
      const shown = predicted.length ? { ...stroke, points: [...stroke.points, ...predicted] } : stroke;
      const k = dprRef.current * scaleRef.current;
      // 쪽 전체가 아니라 지난번 그린 곳만 지운다(아이패드에서 큰 캔버스를 매번 지우는 비용을 줄임)
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      const dirty = liveDirtyRef.current;
      if (dirty) ctx.clearRect(dirty.x, dirty.y, dirty.w, dirty.h);
      else ctx.clearRect(0, 0, canvas.width, canvas.height);
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const point of shown.points) {
        if (point.x < minX) minX = point.x;
        if (point.y < minY) minY = point.y;
        if (point.x > maxX) maxX = point.x;
        if (point.y > maxY) maxY = point.y;
      }
      const pad = baseWidth(shown) * 1.7 + 4 / scaleRef.current;
      const x = Math.max(0, Math.floor((minX - pad) * k));
      const y = Math.max(0, Math.floor((minY - pad) * k));
      liveDirtyRef.current = {
        x,
        y,
        w: Math.min(canvas.width, Math.ceil((maxX + pad) * k)) - x,
        h: Math.min(canvas.height, Math.ceil((maxY + pad) * k)) - y,
      };
      ctx.setTransform(k, 0, 0, k, 0, 0);
      drawStroke(ctx, shown);
      return;
    }
    const ctx = canvasRef.current?.getContext("2d");
    if (!ctx) return;
    const k = dprRef.current * scaleRef.current;
    ctx.setTransform(k, 0, 0, k, 0, 0);
    const pts = stroke.points;
    drawStroke(ctx, { ...stroke, points: pts.length === 1 ? pts : pts.slice(Math.max(0, pts.length - 3)) });
  };

  /** 다음 화면 주기에 한 번 그린다(펜은 1초에 수백 번 움직임을 보내므로 매번 그리면 밀린다) */
  const scheduleLive = () => {
    if (frameRef.current !== null) return;
    frameRef.current = window.requestAnimationFrame(() => {
      frameRef.current = null;
      const stroke = currentRef.current;
      if (stroke) drawLive(stroke);
    });
  };

  const cancelFrame = () => {
    if (frameRef.current !== null) {
      window.cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
    }
  };

  useEffect(() => cancelFrame, []);

  const onPointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (event.pointerType === "pen" && !penSeenRef.current) {
      penSeenRef.current = true;
      fingerRef.current = false;
      onPenRef.current?.();
    }
    if (event.pointerType === "touch" && !fingerRef.current) return;
    if (activePointerRef.current !== null) return; // 한 번에 한 획만
    if (event.pointerType === "mouse" && event.button !== 0) return;
    event.preventDefault();
    activePointerRef.current = event.pointerId;
    rectRef.current = event.currentTarget.getBoundingClientRect();
    event.currentTarget.setPointerCapture(event.pointerId);
    const stroke: LiveStroke = {
      tool,
      color,
      size: size / scaleRef.current,
      // 펜 도구는 손가락·마우스도 굵기가 변하는 선으로 그린다(속도로 만든 힘)
      pressure: tool === "pen",
      points: [pointFrom(event)],
    };
    currentRef.current = stroke;
    predictedRef.current = [];
    drawLive(stroke);
  };

  const onPointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const stroke = currentRef.current;
    if (!stroke || event.pointerId !== activePointerRef.current) return;
    event.preventDefault();
    const native = event.nativeEvent as PointerEvent;
    const samples = typeof native.getCoalescedEvents === "function" ? native.getCoalescedEvents() : [];
    const minStep = 0.5 / scaleRef.current;
    for (const sample of samples.length ? samples : [native]) {
      const last = stroke.points[stroke.points.length - 1];
      const point = pointFrom(sample, last);
      if (last && Math.abs(last.x - point.x) < minStep && Math.abs(last.y - point.y) < minStep) continue;
      stroke.points.push(point);
    }
    // 펜의 예측 점(지원하는 브라우저만). 지우개는 실제로 지우므로 쓰지 않는다
    const predicted = stroke.tool !== "eraser" && typeof native.getPredictedEvents === "function" ? native.getPredictedEvents() : [];
    let prev = stroke.points[stroke.points.length - 1];
    predictedRef.current = predicted.slice(0, 3).map((sample) => (prev = pointFrom(sample, prev)));
    if (stroke.tool === "eraser") drawLive(stroke); // 지우개는 바로 지워야 자연스럽고, 몇 점만 그려 가볍다
    else scheduleLive();
  };

  const finishStroke = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (event.pointerId !== activePointerRef.current) return;
    activePointerRef.current = null;
    rectRef.current = null;
    const stroke = currentRef.current;
    currentRef.current = null;
    if (!stroke) return;
    cancelFrame();
    predictedRef.current = [];
    strokesRef.current.push(stroke);
    redoRef.current = [];
    if (stroke.tool === "eraser") {
      redrawAll(); // 지운 자리를 정확히 반영
    } else {
      // 끝난 획만 본장에 더한다(쪽 전체를 다시 그리지 않아 다음 획을 바로 시작할 수 있다)
      prepare(liveRef.current);
      liveDirtyRef.current = null;
      const ctx = canvasRef.current?.getContext("2d");
      if (ctx) {
        const k = dprRef.current * scaleRef.current;
        ctx.setTransform(k, 0, 0, k, 0, 0);
        drawStroke(ctx, stroke);
      }
    }
    notify();
  };

  return (
    <div className={className} ref={wrapRef} style={style}>
      {children}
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
  );
});

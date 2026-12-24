/**
 * 손글씨 그리기 공용 부분 (손글씨 창·손글씨 노트가 함께 쓴다)
 * - 필압 펜은 외곽선을 한 번에 채워 이음매 자국이 없다
 * - 형광펜·지우개는 한 경로로 그려 겹친 자리가 진해지지 않는다
 */

export type InkTool = "pen" | "highlighter" | "eraser";
/** p: 굵기용 힘 0~1 (펜은 실제 필압, 손가락·마우스는 속도로 만든 값), t: 시각(ms, 저장하지 않음) */
export type InkPoint = { x: number; y: number; p: number; t?: number };
export type LiveStroke = { tool: InkTool; color: string; size: number; pressure: boolean; points: InkPoint[] };
/** 저장용 획: 점은 [x, y, 힘] */
export type SavedStroke = { tool: InkTool; color: string; size: number; pressure: boolean; points: Array<[number, number, number]> };

export const PEN_COLORS = ["#1a2430", "#dc2626", "#2563eb", "#16a34a", "#ea580c", "#7c3aed"];
export const HIGHLIGHT_COLORS = ["#facc15", "#4ade80", "#f472b6", "#60a5fa"];
const HIGHLIGHT_ALPHA = 0.35;

/** 도구별 실제 선 굵기 */
export function baseWidth(stroke: Pick<LiveStroke, "tool" | "size">) {
  if (stroke.tool === "highlighter") return stroke.size * 4 + 6;
  if (stroke.tool === "eraser") return stroke.size * 4 + 10;
  return stroke.size;
}

/** 필압 0~1 → 굵기 배율 (보통 힘 0.5에서 1배) */
export function pressureFactor(p: number) {
  return 0.35 + Math.min(1, Math.max(0, p)) * 1.3;
}

const round1 = (value: number) => Math.round(value * 10) / 10;

/** 그리는 획 → 저장용 (좌표를 dx, dy만큼 옮기고 소수 한 자리로) */
export function toSavedStroke(stroke: LiveStroke, dx = 0, dy = 0): SavedStroke {
  return {
    tool: stroke.tool,
    color: stroke.color,
    size: round1(stroke.size),
    pressure: stroke.pressure,
    points: stroke.points.map((point) => [round1(point.x - dx), round1(point.y - dy), Math.round(point.p * 100) / 100]),
  };
}

/** 저장용 → 그리는 획 (scale배 해서 offset만큼 옮긴다) */
export function fromSavedStroke(stroke: SavedStroke, scale = 1, offsetX = 0, offsetY = 0): LiveStroke {
  return {
    tool: stroke.tool,
    color: stroke.color,
    size: stroke.size * scale,
    pressure: stroke.pressure,
    points: stroke.points.map(([x, y, p]) => ({ x: offsetX + x * scale, y: offsetY + y * scale, p })),
  };
}

/**
 * 획의 중심선(다른 도구와 같은 중간점 곡선)을 약 2px 간격의 점으로 나눈다. 필압은 그 사이를 고르게 잇는다.
 */
function densifyStroke(points: InkPoint[]): InkPoint[] {
  const out: InkPoint[] = [points[0]];
  const pushLine = (a: InkPoint, b: InkPoint) => {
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

/**
 * 촘촘한 중심선을 앞뒤 몇 점의 평균으로 고른다(펜 좌표의 잔떨림 제거). 처음·끝 점은 그대로 둔다.
 * 2px 간격이라 radius 3 = 앞뒤 약 6px: 글씨 모양(꺾임)은 거의 그대로이고 들쭉날쭉만 사라진다.
 */
function smoothLine(points: InkPoint[], radius = 3): InkPoint[] {
  if (points.length <= 2) return points;
  const out: InkPoint[] = new Array(points.length);
  for (let i = 0; i < points.length; i += 1) {
    // 끝에 가까울수록 창을 줄여 처음·끝이 끌려가지 않게 한다
    const r = Math.min(radius, i, points.length - 1 - i);
    let sx = 0;
    let sy = 0;
    for (let j = i - r; j <= i + r; j += 1) {
      sx += points[j].x;
      sy += points[j].y;
    }
    const n = r * 2 + 1;
    out[i] = { x: sx / n, y: sy / n, p: points[i].p };
  }
  return out;
}

export function drawStroke(ctx: CanvasRenderingContext2D, stroke: LiveStroke) {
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
    // 필압 펜: 중심선을 2px 간격으로 촘촘히 나눈 뒤, 점마다 굵기만큼 양옆으로 벌린 외곽선을 한 번에 채운다.
    // (조각마다 따로 그리면 이음매 자국이 보이고, 드문 점으로 외곽선을 만들면 꺾이는 곳이 부푼다)
    const dense = smoothLine(densifyStroke(points));
    const radius = (i: number) => (width * pressureFactor(dense[i].p)) / 2;
    const left: Array<[number, number]> = [];
    const right: Array<[number, number]> = [];
    for (let i = 0; i < dense.length; i += 1) {
      // 방향은 앞뒤 두 점씩(약 8px) 보고 정한다: 펜 위치의 잔떨림이 외곽선 들쭉날쭉으로 번지지 않게
      const prev = dense[Math.max(0, i - 2)];
      const next = dense[Math.min(dense.length - 1, i + 2)];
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
    // 시작·끝을 둥글게. 원은 몸통과 같은 방향으로 그려야 한다(반대 방향이면 겹친 곳이 비어 끝에 흰 점이 생긴다).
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

"use client";

import type { ReactNode } from "react";
import { Eraser, Hand, Highlighter, PenLine, Redo2, Trash2, Undo2 } from "lucide-react";
import { HIGHLIGHT_COLORS, PEN_COLORS, type InkTool } from "../lib/inkCore";

/** 손글씨 도구 줄 (손글씨 창·손글씨 노트 공용). children 은 줄 끝에 붙는 버튼(닫기·넣기 등) */
export function InkTools({
  tool,
  onTool,
  penColor,
  onPenColor,
  highlightColor,
  onHighlightColor,
  size,
  onSize,
  counts,
  onUndo,
  onRedo,
  onClear,
  fingerDraw,
  onToggleFinger,
  children,
}: {
  tool: InkTool;
  onTool: (tool: InkTool) => void;
  penColor: string;
  onPenColor: (color: string) => void;
  highlightColor: string;
  onHighlightColor: (color: string) => void;
  size: number;
  onSize: (size: number) => void;
  counts: { undo: number; redo: number };
  onUndo: () => void;
  onRedo: () => void;
  onClear: () => void;
  fingerDraw: boolean;
  onToggleFinger: () => void;
  children?: ReactNode;
}) {
  const colors = tool === "highlighter" ? HIGHLIGHT_COLORS : PEN_COLORS;
  const activeColor = tool === "highlighter" ? highlightColor : penColor;
  return (
    <div className="handwritingBar">
      <div className="handwritingGroup" role="radiogroup" aria-label="도구">
        <button type="button" className={tool === "pen" ? "active" : ""} aria-pressed={tool === "pen"} onClick={() => onTool("pen")} title="펜">
          <PenLine size={18} /> <span>펜</span>
        </button>
        <button type="button" className={tool === "highlighter" ? "active" : ""} aria-pressed={tool === "highlighter"} onClick={() => onTool("highlighter")} title="형광펜">
          <Highlighter size={18} /> <span>형광펜</span>
        </button>
        <button type="button" className={tool === "eraser" ? "active" : ""} aria-pressed={tool === "eraser"} onClick={() => onTool("eraser")} title="지우개">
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
              onClick={() => (tool === "highlighter" ? onHighlightColor(color) : onPenColor(color))}
            />
          ))}
        </div>
      ) : null}
      <label className="handwritingSize">
        굵기
        <input type="range" min={1} max={12} value={size} onChange={(event) => onSize(Number(event.target.value))} />
      </label>
      <div className="handwritingGroup">
        <button type="button" onClick={onUndo} disabled={counts.undo === 0} title="실행 취소 (Ctrl+Z)">
          <Undo2 size={18} /> <span>취소</span>
        </button>
        <button type="button" onClick={onRedo} disabled={counts.redo === 0} title="다시 실행 (Ctrl+Shift+Z)">
          <Redo2 size={18} /> <span>다시</span>
        </button>
        <button type="button" onClick={onClear} disabled={counts.undo === 0} title="모두 지우기">
          <Trash2 size={18} /> <span>모두</span>
        </button>
        <button
          type="button"
          className={fingerDraw ? "active" : ""}
          aria-pressed={fingerDraw}
          onClick={onToggleFinger}
          title="손가락으로 그리기 켜기/끄기 (펜을 쓰면 자동으로 꺼짐)"
        >
          <Hand size={18} /> <span>손가락 {fingerDraw ? "켬" : "끔"}</span>
        </button>
      </div>
      {children}
    </div>
  );
}

/** 손글씨 화면 공용 키보드: Ctrl+Z 실행 취소, Ctrl+Shift+Z·Ctrl+Y 다시 실행 */
export function handleInkUndoKeys(event: KeyboardEvent, undo: () => void, redo: () => void) {
  const mod = event.ctrlKey || event.metaKey;
  if (mod && event.key.toLowerCase() === "z") {
    event.preventDefault();
    if (event.shiftKey) redo();
    else undo();
  } else if (mod && event.key.toLowerCase() === "y") {
    event.preventDefault();
    redo();
  }
}

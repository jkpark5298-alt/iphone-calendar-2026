"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, FileDown, FileImage, FilePlus2, FileX2, X } from "lucide-react";
import { HIGHLIGHT_COLORS, PEN_COLORS, fromSavedStroke, toSavedStroke, type InkTool } from "../lib/inkCore";
import { PAGE_HEIGHT, PAGE_WIDTH, loadInkNote, newInkId, saveInkNote, type InkNote, type PageBackground } from "../lib/inkNotes";
import { PAGE_BACKGROUNDS, exportNotePdf, exportPagePng, pageBackgroundOf, pageBackgroundStyle } from "../lib/inkPageRender";
import { InkPad, type InkPadHandle } from "./InkPad";
import { InkTools, handleInkUndoKeys } from "./InkTools";

type SaveState = "saved" | "dirty" | "saving" | "error";

/**
 * 손글씨 노트 편집 (굿노트처럼 한 쪽씩). 도구는 손글씨 창과 같다(공용 InkPad·InkTools).
 * - 쪽은 A4 세로 비율로 화면에 맞추고, 획은 쪽 폭 1000 기준으로 보관한다
 * - 바뀌면 1.2초 뒤 자동 저장(한 번에 하나씩, 늘 최신 내용), 실패하면 표시하고 5초 뒤 다시 시도
 * - 닫을 때 저장이 남아 있으면 먼저 저장하고, 실패 중이면 한 번 묻는다
 */
export function InkNoteEditor({ noteId, onClose }: { noteId: string; onClose: () => void }) {
  const padRef = useRef<InkPadHandle>(null);
  const areaRef = useRef<HTMLDivElement>(null);
  const noteRef = useRef<InkNote | null>(null);
  const pageIndexRef = useRef(0);
  /** setStrokes 로 쪽을 펼칠 때 생기는 변경 알림은 「수정」으로 치지 않는다 */
  const loadingPageRef = useRef(false);
  const saveTimerRef = useRef<number | null>(null);
  const saveChainRef = useRef<Promise<void>>(Promise.resolve());
  const dirtyRef = useRef(false);

  const [loadError, setLoadError] = useState("");
  const [ready, setReady] = useState(false);
  const [title, setTitle] = useState("");
  const [pageIndex, setPageIndex] = useState(0);
  const [pageCount, setPageCount] = useState(1);
  const [pageBox, setPageBox] = useState({ width: 0, height: 0 });
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [savedAt, setSavedAt] = useState("");

  const [tool, setTool] = useState<InkTool>("pen");
  const [penColor, setPenColor] = useState(PEN_COLORS[0]);
  const [highlightColor, setHighlightColor] = useState(HIGHLIGHT_COLORS[0]);
  const [size, setSize] = useState(3);
  const [fingerDraw, setFingerDraw] = useState(true);
  const [counts, setCounts] = useState({ undo: 0, redo: 0 });
  const [notice, setNotice] = useState("");
  const [background, setBackground] = useState<PageBackground>("lined");
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 3500);
    return () => window.clearTimeout(timer);
  }, [notice]);

  // 쪽 크기: 남은 공간에 A4 세로 비율로 맞춘다
  useEffect(() => {
    const area = areaRef.current;
    if (!area) return;
    const fit = () => {
      const { width, height } = area.getBoundingClientRect();
      const pageWidth = Math.max(100, Math.min(width, (height * PAGE_WIDTH) / PAGE_HEIGHT));
      setPageBox({ width: Math.floor(pageWidth), height: Math.floor((pageWidth * PAGE_HEIGHT) / PAGE_WIDTH) });
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(area);
    return () => observer.disconnect();
  }, [ready]);

  /** 지금 쪽의 획을 노트에 반영 */
  const captureCurrentPage = () => {
    const note = noteRef.current;
    const pad = padRef.current;
    if (!note || !pad) return;
    const page = note.pages[pageIndexRef.current];
    if (page) page.strokes = pad.getStrokes().map((stroke) => toSavedStroke(stroke));
  };

  const showPage = useCallback((index: number) => {
    const note = noteRef.current;
    const pad = padRef.current;
    if (!note || !pad) return;
    const safe = Math.max(0, Math.min(note.pages.length - 1, index));
    pageIndexRef.current = safe;
    setPageIndex(safe);
    setPageCount(note.pages.length);
    setBackground(pageBackgroundOf(note.pages[safe]));
    loadingPageRef.current = true;
    pad.setStrokes(note.pages[safe].strokes.map((stroke) => fromSavedStroke(stroke)));
    loadingPageRef.current = false;
  }, []);

  const runSave = useCallback(() => {
    // 한 번에 하나씩 저장하고, 매번 그 순간의 최신 노트를 보낸다(늦게 끝난 옛 저장이 새 내용을 덮지 않게)
    const run = saveChainRef.current.then(async () => {
      const note = noteRef.current;
      if (!note || !dirtyRef.current) return;
      captureCurrentPage();
      dirtyRef.current = false;
      setSaveState("saving");
      try {
        const saved = await saveInkNote(JSON.parse(JSON.stringify(note)) as InkNote);
        note.updatedAt = saved.updatedAt;
        if (!dirtyRef.current) setSaveState("saved");
        setSavedAt(new Date(saved.updatedAt).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit", second: "2-digit" }));
      } catch (error) {
        console.warn("손글씨 노트 저장 실패", error);
        dirtyRef.current = true;
        setSaveState("error");
        if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = window.setTimeout(() => runSave(), 5000);
      }
    });
    saveChainRef.current = run.catch(() => undefined);
    return run;
  }, []);

  const markDirty = useCallback(() => {
    dirtyRef.current = true;
    setSaveState("dirty");
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      void runSave();
    }, 1200);
  }, [runSave]);

  // 열기
  useEffect(() => {
    let cancelled = false;
    setLoadError("");
    void loadInkNote(noteId)
      .then((note) => {
        if (cancelled) return;
        noteRef.current = note;
        setTitle(note.title);
        setReady(true);
      })
      .catch((error) => {
        if (!cancelled) setLoadError(error instanceof Error ? error.message : "노트를 불러오지 못했습니다.");
      });
    return () => {
      cancelled = true;
    };
  }, [noteId]);

  // 쪽 크기가 정해진 뒤 첫 쪽을 펼친다
  const firstShownRef = useRef(false);
  useEffect(() => {
    if (!ready || pageBox.width === 0 || firstShownRef.current) return;
    firstShownRef.current = true;
    showPage(0);
  }, [ready, pageBox.width, showPage]);

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.tagName === "INPUT") return;
      handleInkUndoKeys(event, () => padRef.current?.undo(), () => padRef.current?.redo());
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKey);
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    };
  }, []);

  const goPage = (index: number) => {
    captureCurrentPage();
    showPage(index);
  };

  const addPage = () => {
    const note = noteRef.current;
    if (!note) return;
    captureCurrentPage();
    // 새 쪽은 지금 쪽과 같은 배경으로
    note.pages.splice(pageIndexRef.current + 1, 0, { id: newInkId("p"), strokes: [], background: pageBackgroundOf(note.pages[pageIndexRef.current]) });
    showPage(pageIndexRef.current + 1);
    markDirty();
  };

  const deletePage = () => {
    const note = noteRef.current;
    if (!note) return;
    if (note.pages.length <= 1) {
      setNotice("마지막 한 쪽은 지울 수 없습니다. 「모두 지우기」를 쓰세요.");
      return;
    }
    if (!window.confirm(`${pageIndexRef.current + 1}쪽을 지울까요? 되돌릴 수 없습니다.`)) return;
    note.pages.splice(pageIndexRef.current, 1);
    showPage(Math.min(pageIndexRef.current, note.pages.length - 1));
    markDirty();
  };

  const changeBackground = (next: PageBackground) => {
    const page = noteRef.current?.pages[pageIndexRef.current];
    if (!page) return;
    page.background = next;
    setBackground(next);
    markDirty();
  };

  /** 그림(지금 쪽) 또는 PDF(모든 쪽)로 내보내기 */
  const runExport = async (kind: "png" | "pdf") => {
    const note = noteRef.current;
    if (!note || exporting) return;
    captureCurrentPage();
    setExporting(true);
    try {
      if (kind === "png") await exportPagePng(note, pageIndexRef.current);
      else await exportNotePdf(note);
    } catch (error) {
      console.warn("노트 내보내기 실패", error);
      setNotice(`⚠️ 내보내지 못했습니다: ${error instanceof Error ? error.message : "알 수 없는 오류"}`);
    } finally {
      setExporting(false);
    }
  };

  const close = async () => {
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (noteRef.current && dirtyRef.current) await runSave();
    if (dirtyRef.current && !window.confirm("저장하지 못한 내용이 있습니다. 닫으면 마지막 수정이 사라질 수 있습니다. 닫을까요?")) return;
    onClose();
  };

  const statusText =
    saveState === "saving"
      ? "저장 중…"
      : saveState === "dirty"
        ? "수정됨"
        : saveState === "error"
          ? "⚠ 저장 실패 · 자동 재시도"
          : savedAt
            ? `✓ 저장됨 ${savedAt}`
            : "✓ 저장됨";

  if (loadError) {
    return (
      <div className="handwritingOverlay inkNoteOverlay" role="dialog" aria-modal="true" aria-label="손글씨 노트">
        <div className="inkNoteMessage">
          <p>⚠️ {loadError}</p>
          <button type="button" onClick={onClose}>닫기</button>
        </div>
      </div>
    );
  }

  return (
    <div className="handwritingOverlay inkNoteOverlay" role="dialog" aria-modal="true" aria-label="손글씨 노트">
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
        onClear={() => {
          if (counts.undo === 0) return;
          if (window.confirm("이 쪽의 내용을 모두 지울까요?")) padRef.current?.clear();
        }}
        fingerDraw={fingerDraw}
        onToggleFinger={() => {
          const next = !fingerDraw;
          setFingerDraw(next);
          setNotice(next ? "손가락으로도 그립니다." : "손가락·손바닥 입력은 무시합니다.");
        }}
      >
        <div className="handwritingGroup handwritingActions">
          <button type="button" onClick={() => void close()} title="닫기">
            <X size={18} /> <span>닫기</span>
          </button>
        </div>
      </InkTools>
      <div className="inkNoteHead">
        <input
          className="inkNoteTitle"
          value={title}
          placeholder="노트 제목"
          aria-label="노트 제목"
          onChange={(event) => {
            setTitle(event.target.value);
            if (noteRef.current) noteRef.current.title = event.target.value.trim() || "제목 없음";
            markDirty();
          }}
        />
        <span className={`inkNoteStatus is-${saveState}`} role="status">
          {statusText}
        </span>
      </div>
      <div className="inkNoteArea" ref={areaRef}>
        {ready && pageBox.width > 0 ? (
          <InkPad
            ref={padRef}
            className="handwritingPaper inkNotePage"
            style={{ width: pageBox.width, height: pageBox.height, flex: "0 0 auto", ...pageBackgroundStyle(background, pageBox.height) }}
            logicalWidth={PAGE_WIDTH}
            tool={tool}
            color={tool === "highlighter" ? highlightColor : penColor}
            size={size}
            fingerDraw={fingerDraw}
            onChange={(next) => {
              setCounts(next);
              if (!loadingPageRef.current) markDirty();
            }}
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
          <p className="inkNoteLoading">노트를 불러오는 중…</p>
        )}
      </div>
      <div className="inkNotePager">
        <button type="button" onClick={() => goPage(pageIndex - 1)} disabled={pageIndex <= 0} title="앞 쪽">
          <ChevronLeft size={20} />
        </button>
        <span className="inkNotePageNo">
          {pageIndex + 1} / {pageCount}
        </span>
        <button type="button" onClick={() => goPage(pageIndex + 1)} disabled={pageIndex >= pageCount - 1} title="다음 쪽">
          <ChevronRight size={20} />
        </button>
        <button type="button" onClick={addPage} title="쪽 추가 (지금 쪽 다음에)">
          <FilePlus2 size={18} /> <span>쪽 추가</span>
        </button>
        <button type="button" onClick={deletePage} title="이 쪽 지우기">
          <FileX2 size={18} /> <span>쪽 삭제</span>
        </button>
        <select
          className="inkNoteBgSelect"
          value={background}
          onChange={(event) => changeBackground(event.target.value as PageBackground)}
          aria-label="쪽 배경"
          title="이 쪽의 배경"
        >
          {PAGE_BACKGROUNDS.map((item) => (
            <option key={item.value} value={item.value}>
              {item.label}
            </option>
          ))}
        </select>
        <button type="button" onClick={() => void runExport("png")} disabled={exporting} title="이 쪽을 그림(PNG)으로 저장">
          <FileImage size={18} /> <span>그림</span>
        </button>
        <button type="button" onClick={() => void runExport("pdf")} disabled={exporting} title="모든 쪽을 PDF로 저장">
          <FileDown size={18} /> <span>{exporting ? "만드는 중…" : "PDF"}</span>
        </button>
      </div>
    </div>
  );
}

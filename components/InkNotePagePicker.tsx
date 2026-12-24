"use client";

import { useEffect, useState } from "react";
import { ChevronLeft, X } from "lucide-react";
import { uploadHandwriting } from "../lib/handwritingInk";
import { listInkNotes, loadInkNote, type InkNote, type InkNoteSummary } from "../lib/inkNotes";
import { pageToHandwriting, renderPageCanvas } from "../lib/inkPageRender";

const THUMB_WIDTH = 220;

/**
 * 손글씨 노트의 한 쪽을 골라 본문에 넣는다 (일기장·테마 도구 줄의 [노트 쪽]).
 * 글씨가 있는 부분만 잘라 손글씨와 같은 방식으로 올리므로, 넣은 뒤 「✏️ 손글씨 수정」으로 고칠 수 있다.
 * (본문의 그림은 노트와 따로 보관된다: 나중에 노트를 고쳐도 본문 그림은 바뀌지 않는다)
 */
export function InkNotePagePicker({ onCancel, onInsert }: { onCancel: () => void; onInsert: (src: string) => void }) {
  const [notes, setNotes] = useState<InkNoteSummary[] | null>(null);
  const [note, setNote] = useState<InkNote | null>(null);
  const [thumbs, setThumbs] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void listInkNotes()
      .then((items) => {
        if (!cancelled) setNotes(items);
      })
      .catch((reason) => {
        if (!cancelled) setError(reason instanceof Error ? reason.message : "노트 목록을 불러오지 못했습니다.");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onCancel();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [onCancel]);

  const openNote = async (id: string) => {
    setBusy(true);
    setError("");
    try {
      const loaded = await loadInkNote(id);
      setNote(loaded);
      setThumbs(loaded.pages.map((page) => renderPageCanvas(page, THUMB_WIDTH).toDataURL("image/jpeg", 0.8)));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "노트를 불러오지 못했습니다.");
    } finally {
      setBusy(false);
    }
  };

  const pickPage = async (index: number) => {
    if (!note || busy) return;
    const result = pageToHandwriting(note.pages[index]);
    if (!result) {
      setError(`${index + 1}쪽에는 글씨가 없습니다.`);
      return;
    }
    setBusy(true);
    setError("");
    try {
      const png = await new Promise<Blob | null>((resolve) => result.canvas.toBlob(resolve, "image/png"));
      if (!png) throw new Error("그림을 만들지 못했습니다.");
      onInsert(await uploadHandwriting(png, result.ink));
    } catch (reason) {
      console.warn("노트 쪽 업로드 실패", reason);
      setError("서버에 올리지 못했습니다. 인터넷 연결을 확인하고 다시 눌러 주세요.");
      setBusy(false);
    }
  };

  return (
    <div className="inkPickerOverlay" role="dialog" aria-modal="true" aria-label="노트 쪽 넣기" onClick={onCancel}>
      <div className="inkPickerPanel" onClick={(event) => event.stopPropagation()}>
        <div className="inkPickerHead">
          {note ? (
            <button type="button" onClick={() => setNote(null)} title="노트 목록으로">
              <ChevronLeft size={18} />
            </button>
          ) : null}
          <strong>{note ? note.title : "본문에 넣을 노트 쪽"}</strong>
          <button type="button" onClick={onCancel} title="닫기">
            <X size={18} />
          </button>
        </div>
        {error ? <p className="inkPickerError">⚠️ {error}</p> : null}
        {busy ? <p className="inkPickerHint">처리 중…</p> : null}
        {!note ? (
          notes === null ? (
            error ? null : <p className="inkPickerHint">노트 목록을 불러오는 중…</p>
          ) : notes.length === 0 ? (
            <p className="inkPickerHint">아직 손글씨 노트가 없습니다. 달력 위 [노트]에서 먼저 만드세요.</p>
          ) : (
            <ul className="inkPickerNotes">
              {notes.map((item) => (
                <li key={item.id}>
                  <button type="button" disabled={busy} onClick={() => void openNote(item.id)}>
                    <strong>{item.title}</strong>
                    <span>{item.pageCount}쪽</span>
                  </button>
                </li>
              ))}
            </ul>
          )
        ) : (
          <>
            <p className="inkPickerHint">넣을 쪽을 누르세요. 글씨가 있는 부분만 잘라 넣습니다(배경 줄은 빠짐).</p>
            <div className="inkPickerPages">
              {thumbs.map((src, index) => (
                <button key={note.pages[index].id} type="button" disabled={busy} onClick={() => void pickPage(index)} title={`${index + 1}쪽 넣기`}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={src} alt={`${index + 1}쪽`} />
                  <span>{index + 1}쪽</span>
                </button>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

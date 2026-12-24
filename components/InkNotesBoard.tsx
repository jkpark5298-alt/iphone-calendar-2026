"use client";

import { useCallback, useEffect, useState } from "react";
import { createInkNote, deleteInkNote, listInkNotes, saveInkNote, type InkNoteSummary } from "../lib/inkNotes";
import { InkNoteEditor } from "./InkNoteEditor";

const dateLabel = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? ""
    : `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, "0")}.${String(d.getDate()).padStart(2, "0")} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

/** 손글씨 노트 목록: 새 노트·열기·삭제. 노트를 열면 InkNoteEditor 가 화면 가득 뜬다. */
export function InkNotesBoard({ onBack }: { onBack: () => void }) {
  const [notes, setNotes] = useState<InkNoteSummary[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setError("");
    try {
      setNotes(await listInkNotes());
    } catch (err) {
      setError(err instanceof Error ? err.message : "노트 목록을 불러오지 못했습니다.");
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const create = async () => {
    const now = new Date();
    const fallback = `노트 ${now.getFullYear()}.${String(now.getMonth() + 1).padStart(2, "0")}.${String(now.getDate()).padStart(2, "0")}`;
    const title = window.prompt("새 노트 제목", fallback);
    if (title === null) return;
    setBusy(true);
    try {
      const saved = await saveInkNote(createInkNote(title.trim() || fallback));
      await refresh();
      setOpenId(saved.id);
    } catch (err) {
      window.alert(`노트를 만들지 못했습니다. 인터넷 연결을 확인해 주세요.\n${err instanceof Error ? err.message : ""}`);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (note: InkNoteSummary) => {
    if (!window.confirm(`「${note.title}」 노트(${note.pageCount}쪽)를 지울까요? 되돌릴 수 없습니다.`)) return;
    setBusy(true);
    try {
      await deleteInkNote(note.id);
      await refresh();
    } catch (err) {
      window.alert(`노트를 지우지 못했습니다.\n${err instanceof Error ? err.message : ""}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="inkNotesBoard">
      <div className="themeBoardHead">
        <button type="button" className="pill-btn" onClick={onBack}>📅 캘린더</button>
        <h1>손글씨 노트</h1>
        <button type="button" className="pill-btn themeAddBtn" onClick={() => void create()} disabled={busy}>
          + 새 노트
        </button>
      </div>
      <p className="themeBoardHint">굿노트처럼 여러 쪽에 손글씨를 씁니다. 아이패드는 애플 펜슬, 아이폰은 손가락으로 쓰고 자동으로 저장됩니다.</p>

      {error ? (
        <p className="themeBoardHint" role="alert" style={{ color: "#c0392b" }}>
          ⚠️ {error}{" "}
          <button type="button" className="pill-btn" onClick={() => void refresh()}>다시 시도</button>
        </p>
      ) : null}
      {notes === null && !error ? <p className="themeBoardHint">노트를 불러오는 중…</p> : null}
      {notes && notes.length === 0 ? <p className="themeBoardHint">아직 노트가 없습니다. 「+ 새 노트」로 시작하세요.</p> : null}

      {notes && notes.length > 0 ? (
        <ul className="inkNotesList">
          {notes.map((note) => (
            <li key={note.id} className="inkNotesItem">
              <button type="button" className="inkNotesOpen" onClick={() => setOpenId(note.id)}>
                <strong>📒 {note.title}</strong>
                <span>
                  {note.pageCount}쪽 · {dateLabel(note.updatedAt)}
                </span>
              </button>
              <button type="button" className="inkNotesDelete" onClick={() => void remove(note)} disabled={busy} aria-label={`${note.title} 삭제`}>
                삭제
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      {openId ? (
        <InkNoteEditor
          noteId={openId}
          onClose={() => {
            setOpenId(null);
            void refresh();
          }}
        />
      ) : null}
    </section>
  );
}

"use client";

import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import {
  flushTodoQueue,
  hasPendingTodos,
  isAutoCarrySupported,
  isTodoLate,
  loadOpenTodos,
  newTodoId,
  queueTodo,
  todoStartDate,
  type DiaryTodo,
} from "../lib/diaryTodos";

type SaveState = "saved" | "saving" | "error";
const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];

/** 12/25 (금) */
const dateLabel = (date: string) => {
  const [y, m, d] = date.split("-").map(Number);
  if (!y || !m || !d) return date;
  return `${m}/${d} (${WEEKDAYS[new Date(y, m - 1, d).getDay()]})`;
};

/** 안 한 일은 날짜순(같은 날은 적은 순서), 끝낸 일은 맨 아래(최근에 끝낸 것부터) */
const sortAll = (list: DiaryTodo[]) =>
  list.slice().sort((a, b) => {
    if (a.done !== b.done) return a.done ? 1 : -1;
    if (a.done && b.done) return String(b.done_at || "").localeCompare(String(a.done_at || ""));
    if (a.entry_date !== b.entry_date) return a.entry_date < b.entry_date ? -1 : 1;
    return a.sort_order - b.sort_order;
  });

/**
 * 「할 일」 전체 화면: 할 일 | 날짜 한 줄 목록.
 * - 늦어진 일(지난날에서 넘어왔거나 날짜가 지났는데 못 한 일)은 빨간 글자, 날짜는 처음 날짜
 * - 날짜를 누르면 다른 날로 옮긴다(옮기면 늦은 일 표시가 없어진다)
 * - ↻: 못 하면 다음 날로 자동 넘김(기본 켬). 끄면 그날에 남아 늦은 일이 된다
 * - 저장은 일기장 할 일과 같은 기기 대기열(실패하면 보관 후 5초마다 다시 시도)
 */
export function TodoAllBoard({ today, onBack }: { today: string; onBack: () => void }) {
  const [items, setItems] = useState<DiaryTodo[]>([]);
  const [loadState, setLoadState] = useState<"loading" | "ready" | "error">("loading");
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [savedAt, setSavedAt] = useState("");
  const [draft, setDraft] = useState("");
  const [draftDate, setDraftDate] = useState(today);
  const itemsRef = useRef<DiaryTodo[]>([]);
  const timerRef = useRef<number | null>(null);
  const retryRef = useRef<number | null>(null);
  const carryReady = isAutoCarrySupported();

  const flush = useCallback(async () => {
    if (timerRef.current) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setSaveState("saving");
    try {
      const all = await flushTodoQueue();
      if (all) {
        setSaveState("saved");
        setSavedAt(new Date().toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit", second: "2-digit" }));
      } else {
        timerRef.current = window.setTimeout(() => void flush(), 300);
      }
    } catch (error) {
      console.warn("할 일 저장 실패", error);
      setSaveState("error");
      if (retryRef.current) window.clearTimeout(retryRef.current);
      retryRef.current = window.setTimeout(() => void flush(), 5000);
    }
  }, []);

  const load = useCallback(async () => {
    setLoadState("loading");
    try {
      const list = sortAll(await loadOpenTodos(today));
      itemsRef.current = list;
      setItems(list);
      setLoadState("ready");
    } catch (error) {
      console.warn("할 일 불러오기 실패", error);
      setLoadState("error");
    }
  }, [today]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (hasPendingTodos()) void flush();
    const onHide = () => void flushTodoQueue().catch(() => undefined);
    window.addEventListener("pagehide", onHide);
    return () => {
      window.removeEventListener("pagehide", onHide);
      if (timerRef.current) window.clearTimeout(timerRef.current);
      if (retryRef.current) window.clearTimeout(retryRef.current);
      void flushTodoQueue().catch(() => undefined);
    };
  }, [flush]);

  const commit = (next: DiaryTodo[], changed: DiaryTodo[], deleted: DiaryTodo[] = [], delay = 0) => {
    const sorted = sortAll(next);
    itemsRef.current = sorted;
    setItems(sorted);
    for (const row of changed) queueTodo(row);
    for (const row of deleted) queueTodo(row, true);
    setSaveState("saving");
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => void flush(), delay);
  };

  const add = () => {
    const text = draft.trim();
    if (!text) return;
    const row: DiaryTodo = {
      id: newTodoId(),
      entry_date: draftDate || today,
      text,
      done: false,
      done_at: null,
      sort_order: Date.now(),
      origin_date: null,
      moved_to: null,
      ...(carryReady ? { auto_carry: true } : {}),
    };
    setDraft("");
    commit([...itemsRef.current, row], [row]);
  };

  const update = (id: string, patch: Partial<DiaryTodo>, delay = 0) => {
    let changed: DiaryTodo | null = null;
    const next = itemsRef.current.map((item) => {
      if (item.id !== id) return item;
      changed = { ...item, ...patch };
      return changed;
    });
    if (changed) commit(next, [changed], [], delay);
  };

  const remove = (item: DiaryTodo, ask = true) => {
    if (ask && item.text.trim() && !window.confirm(`「${item.text.slice(0, 30)}」을(를) 지울까요?`)) return;
    commit(itemsRef.current.filter((row) => row.id !== item.id), [], [item]);
  };

  /** 다른 날로 옮기기: 직접 정한 날짜이므로 넘어온 기록(늦은 일 표시)은 지운다 */
  const moveTo = (item: DiaryTodo, date: string) => {
    if (!date || (date === item.entry_date && !item.origin_date)) return;
    update(item.id, { entry_date: date, origin_date: null });
  };

  const onDraftKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
    event.preventDefault();
    add();
  };

  const open = items.filter((item) => !item.done);
  const lateCount = open.filter((item) => isTodoLate(item, today)).length;
  const statusText =
    saveState === "saving" ? "저장 중…" : saveState === "error" ? "⚠ 저장 실패 · 자동 재시도 (기기에 보관 중)" : savedAt ? `✓ 저장됨 · ${savedAt}` : "";

  return (
    <section className="todoAll" aria-label="할 일 전체">
      <div className="todoAllTop">
        <button type="button" className="pill-btn" onClick={onBack}>
          ← 달력
        </button>
        <h2>✅ 할 일</h2>
        <span className="todoAllSummary">
          남은 일 {open.length}
          {lateCount > 0 ? <b> · 늦은 일 {lateCount}</b> : null}
        </span>
      </div>

      <div className="todoAllCard">
        <div className="todoAllAdd">
          <input
            className="todoAllAddText"
            value={draft}
            placeholder="할 일 적고 Enter"
            aria-label="새 할 일"
            enterKeyHint="enter"
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={onDraftKey}
          />
          <label className="todoAllDate todoAllAddDate">
            <span>{draftDate === today ? "오늘" : dateLabel(draftDate)}</span>
            <input
              type="date"
              value={draftDate}
              aria-label="할 일 날짜"
              onChange={(event) => setDraftDate(event.target.value || today)}
            />
          </label>
          <button type="button" className="todoAllAddBtn" onClick={add} disabled={!draft.trim()}>
            추가
          </button>
        </div>

        {loadState === "error" ? (
          <p className="diaryTodoMessage">
            ⚠️ 할 일을 불러오지 못했습니다.{" "}
            <button type="button" onClick={() => void load()}>
              다시 시도
            </button>
          </p>
        ) : loadState === "loading" ? (
          <p className="diaryTodoMessage">불러오는 중…</p>
        ) : items.length === 0 ? (
          <p className="diaryTodoMessage">할 일이 없습니다. 위에 적고 Enter를 누르세요.</p>
        ) : (
          <ul className="todoAllList">
            {items.map((item) => {
              const late = isTodoLate(item, today);
              const shownDate = late ? todoStartDate(item) : item.entry_date;
              const carry = item.auto_carry !== false;
              return (
                <li key={item.id} className={`todoAllItem${item.done ? " is-done" : ""}${late ? " is-late" : ""}`}>
                  <button
                    type="button"
                    className="diaryTodoCheck"
                    aria-label={item.done ? "끝냄 취소" : "끝냄"}
                    aria-pressed={item.done}
                    onClick={() => update(item.id, { done: !item.done, done_at: item.done ? null : new Date().toISOString() })}
                  >
                    {item.done ? "✓" : ""}
                  </button>
                  <input
                    className="todoAllText"
                    value={item.text}
                    aria-label="할 일 내용"
                    onChange={(event) => update(item.id, { text: event.target.value }, 700)}
                    onBlur={(event) => {
                      if (!event.target.value.trim()) remove(item, false);
                    }}
                  />
                  <label
                    className="todoAllDate"
                    title={late ? `${dateLabel(shownDate)}부터 늦어짐 · 눌러서 다른 날로 옮기기` : "눌러서 다른 날로 옮기기"}
                  >
                    <span>{item.entry_date === today && !late ? "오늘" : dateLabel(shownDate)}</span>
                    <input
                      type="date"
                      value={item.entry_date}
                      aria-label={`「${item.text.slice(0, 20)}」 날짜 옮기기`}
                      onChange={(event) => moveTo(item, event.target.value)}
                    />
                  </label>
                  {carryReady && !item.done ? (
                    <button
                      type="button"
                      className={`todoAllCarry${carry ? " is-on" : ""}`}
                      aria-pressed={carry}
                      title={carry ? "못 하면 다음 날로 자동 넘김 (켜짐)" : "자동 넘김 꺼짐 · 못 하면 그날에 남아 빨갛게 보임"}
                      onClick={() => update(item.id, { auto_carry: !carry })}
                    >
                      ↻
                    </button>
                  ) : (
                    <span className="todoAllCarrySpace" aria-hidden="true" />
                  )}
                  <button type="button" className="todoAllDel" title="지우기" onClick={() => remove(item)}>
                    ✕
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        <div className="todoAllFoot">
          <span>
            <b className="todoAllLateDot">빨간 글자</b> 늦어진 일 · 날짜를 누르면 옮기기
            {carryReady ? " · ↻ 파랑 = 못 하면 다음 날로 자동 넘김" : ""}
          </span>
          {statusText ? <span className={`diaryTodoStatus is-${saveState}`}>{statusText}</span> : null}
        </div>
      </div>
    </section>
  );
}

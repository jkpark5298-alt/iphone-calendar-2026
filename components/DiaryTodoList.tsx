"use client";

import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import {
  flushTodoQueue,
  hasPendingTodos,
  isAutoCarrySupported,
  isTodoLate,
  loadTodosForDate,
  newTodoId,
  queueTodo,
  sortTodos,
  type DiaryTodo,
  type TodoDayCount,
} from "../lib/diaryTodos";

type SaveState = "saved" | "saving" | "error";
const COLLAPSE_KEY = "iphone-diary-2026-todo-collapsed";

const shortDate = (date: string | null) => {
  if (!date) return "";
  const [, m, d] = date.split("-");
  return `${Number(m)}/${Number(d)}`;
};

export const countTodos = (items: DiaryTodo[]): TodoDayCount => {
  let left = 0;
  let done = 0;
  for (const item of items) {
    if (item.moved_to) continue;
    if (item.done) done += 1;
    else left += 1;
  }
  return { left, done };
};

/**
 * 일기장 「✅ 할 일」 칸 (일기장 화면과 달력 아래 칸에서 함께 쓴다)
 * - Enter로 추가(이어서 계속 적기), 체크하면 줄을 긋고 아래로, ↑↓로 순서, ✕로 지우기
 * - 바뀌면 바로 저장(글자 고침은 0.7초 뒤). 실패하면 「⚠ 저장 실패」를 보이고 5초마다 다시 시도, 내용은 기기에 보관
 * - 늦어진 일(지난날에서 넘어왔거나 날짜가 지났는데 못 한 일)은 빨간 글자
 */
export function DiaryTodoList({
  date,
  today,
  onCountsChange,
  collapsible = true,
}: {
  /** YYYY-MM-DD */
  date: string;
  /** 오늘(YYYY-MM-DD). 늦어진 일을 빨갛게 보이는 기준 */
  today?: string;
  onCountsChange?: (date: string, counts: TodoDayCount) => void;
  collapsible?: boolean;
}) {
  const [items, setItems] = useState<DiaryTodo[]>([]);
  const [loadState, setLoadState] = useState<"loading" | "ready" | "error">("loading");
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [savedAt, setSavedAt] = useState("");
  const [draft, setDraft] = useState("");
  const [collapsed, setCollapsed] = useState(false);
  const itemsRef = useRef<DiaryTodo[]>([]);
  const timerRef = useRef<number | null>(null);
  const retryRef = useRef<number | null>(null);
  const onCountsRef = useRef(onCountsChange);
  onCountsRef.current = onCountsChange;

  useEffect(() => {
    try {
      setCollapsed(collapsible && window.localStorage.getItem(COLLAPSE_KEY) === "1");
    } catch {
      /* 무시 */
    }
  }, [collapsible]);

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
      const list = await loadTodosForDate(date);
      itemsRef.current = list;
      setItems(list);
      setLoadState("ready");
      onCountsRef.current?.(date, countTodos(list));
    } catch (error) {
      console.warn("할 일 불러오기 실패", error);
      setLoadState("error");
    }
  }, [date]);

  useEffect(() => {
    void load();
  }, [load]);

  // 남아 있던 대기열(지난번에 못 보낸 변경)이 있으면 보낸다. 화면을 떠날 때도 보낸다.
  useEffect(() => {
    // 실패해도 5초마다 다시 시도하는 flush 로 보낸다(서버가 돌아오면 저절로 저장)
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

  /** 목록 바꾸기: 화면·대기열에 반영하고 저장 예약(delay ms 뒤) */
  const commit = (next: DiaryTodo[], changed: DiaryTodo[], deleted: DiaryTodo[] = [], delay = 0) => {
    const sorted = sortTodos(next);
    itemsRef.current = sorted;
    setItems(sorted);
    for (const row of changed) queueTodo(row);
    for (const row of deleted) queueTodo(row, true);
    onCountsRef.current?.(date, countTodos(sorted));
    setSaveState("saving");
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => void flush(), delay);
  };

  const add = () => {
    const text = draft.trim();
    if (!text) return;
    const row: DiaryTodo = {
      id: newTodoId(),
      entry_date: date,
      text,
      done: false,
      done_at: null,
      sort_order: Date.now(),
      origin_date: null,
      moved_to: null,
      ...(isAutoCarrySupported() ? { auto_carry: true } : {}),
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

  /** 안 한 일 사이에서 위아래로 */
  const move = (item: DiaryTodo, dir: -1 | 1) => {
    const open = itemsRef.current.filter((row) => !row.done && !row.moved_to);
    const index = open.findIndex((row) => row.id === item.id);
    const other = open[index + dir];
    if (!other) return;
    const a = { ...item, sort_order: other.sort_order };
    const b = { ...other, sort_order: item.sort_order };
    commit(itemsRef.current.map((row) => (row.id === a.id ? a : row.id === b.id ? b : row)), [a, b]);
  };

  const onDraftKey = (event: KeyboardEvent<HTMLInputElement>) => {
    // 한글 조합 중 Enter는 무시(글자가 두 번 들어가지 않게)
    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
    event.preventDefault();
    add();
  };

  const counts = countTodos(items);
  const total = counts.left + counts.done;
  const openItems = items.filter((item) => !item.done && !item.moved_to);
  const statusText =
    saveState === "saving" ? "저장 중…" : saveState === "error" ? "⚠ 저장 실패 · 자동 재시도 (기기에 보관 중)" : savedAt ? `✓ 저장됨 · ${savedAt}` : "";

  return (
    <section className={`diaryTodo${collapsed ? " is-collapsed" : ""}`} aria-label="할 일">
      <div className="diaryTodoHead">
        <strong>✅ 할 일</strong>
        {total > 0 ? (
          <>
            <span className="diaryTodoProgress" aria-hidden="true">
              <i style={{ width: `${Math.round((counts.done / total) * 100)}%` }} />
            </span>
            <span className="diaryTodoCount">
              {counts.done} / {total}
            </span>
          </>
        ) : null}
        {collapsible ? (
          <button
            type="button"
            className="diaryTodoFold"
            onClick={() => {
              const next = !collapsed;
              setCollapsed(next);
              try {
                window.localStorage.setItem(COLLAPSE_KEY, next ? "1" : "0");
              } catch {
                /* 무시 */
              }
            }}
          >
            {collapsed ? "▸ 펼치기" : "▾ 접기"}
          </button>
        ) : null}
      </div>
      {collapsed ? null : loadState === "error" ? (
        <p className="diaryTodoMessage">
          ⚠️ 할 일을 불러오지 못했습니다.{" "}
          <button type="button" onClick={() => void load()}>
            다시 시도
          </button>
        </p>
      ) : loadState === "loading" ? (
        <p className="diaryTodoMessage">불러오는 중…</p>
      ) : (
        <>
          <ul className="diaryTodoList">
            {items.map((item) => {
              const openIndex = openItems.findIndex((row) => row.id === item.id);
              return (
                <li
                  key={item.id}
                  className={`diaryTodoItem${item.done ? " is-done" : ""}${item.moved_to ? " is-moved" : ""}${today && isTodoLate(item, today) ? " is-late" : ""}`}
                >
                  <button
                    type="button"
                    className="diaryTodoCheck"
                    disabled={Boolean(item.moved_to)}
                    aria-label={item.done ? "끝냄 취소" : "끝냄"}
                    aria-pressed={item.done}
                    onClick={() => update(item.id, { done: !item.done, done_at: item.done ? null : new Date().toISOString() })}
                  >
                    {item.moved_to ? "→" : item.done ? "✓" : ""}
                  </button>
                  <input
                    className="diaryTodoText"
                    value={item.text}
                    readOnly={Boolean(item.moved_to)}
                    aria-label="할 일 내용"
                    onChange={(event) => update(item.id, { text: event.target.value }, 700)}
                    onBlur={(event) => {
                      if (!event.target.value.trim()) remove(item, false);
                    }}
                  />
                  {item.origin_date && !item.moved_to ? <span className="diaryTodoTag">{shortDate(item.origin_date)}에서 넘어옴</span> : null}
                  {item.moved_to ? <span className="diaryTodoTag">→{shortDate(item.moved_to)}</span> : null}
                  <span className="diaryTodoCtl">
                    {openIndex >= 0 ? (
                      <>
                        <button type="button" title="위로" disabled={openIndex === 0} onClick={() => move(item, -1)}>
                          ↑
                        </button>
                        <button type="button" title="아래로" disabled={openIndex === openItems.length - 1} onClick={() => move(item, 1)}>
                          ↓
                        </button>
                      </>
                    ) : null}
                    <button type="button" title="지우기" onClick={() => remove(item)}>
                      ✕
                    </button>
                  </span>
                </li>
              );
            })}
          </ul>
          <div className="diaryTodoAdd">
            <span aria-hidden="true">＋</span>
            <input
              value={draft}
              placeholder="할 일 적고 Enter"
              aria-label="새 할 일"
              enterKeyHint="enter"
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={onDraftKey}
            />
            <button type="button" onClick={add} disabled={!draft.trim()}>
              추가
            </button>
          </div>
          {statusText ? <p className={`diaryTodoStatus is-${saveState}`}>{statusText}</p> : null}
        </>
      )}
    </section>
  );
}

/**
 * 일기장 할 일 (diary_todos 표, supabase/migrations/20261224_diary_todos.sql)
 * - 날짜마다 할 일 목록. 다 못 한 일은 오늘로 자동으로 넘긴다(carryOverTodos).
 *   넘긴 원래 항목은 지우지 않고 moved_to(넘긴 날짜)를 적어 「→12/26」으로 남긴다. 새 항목은 origin_date(처음 날짜)를 이어 받는다.
 * - 저장은 항목 단위 upsert. 실패하면 기기에 대기열로 남겨 다시 시도한다(새로 고쳐도 내용이 사라지지 않게).
 * - 전송량: 달력은 그 달의 entry_date·done·moved_to 만, 일기장은 그날 항목만 읽는다. 반복 조회는 하지 않는다.
 * - 자동 넘김(auto_carry, 20261225_diary_todos_auto_carry.sql): 켜진 일만 오늘로 넘긴다. 꺼진 일은 그날에 남아 「늦은 일」(빨간 글자)이 된다.
 *   열이 없으면(SQL 실행 전) 예전처럼 모두 넘기고, 저장할 때 auto_carry 를 보내지 않는다.
 */
import { isSupabaseConfigured, supabase } from "./supabaseClient";

export type DiaryTodo = {
  id: string;
  entry_date: string;
  text: string;
  done: boolean;
  done_at: string | null;
  sort_order: number;
  origin_date: string | null;
  moved_to: string | null;
  /** 못 하면 다음 날로 자동으로 넘길지(기본 켬). SQL 실행 전에는 없음 */
  auto_carry?: boolean;
  created_at?: string;
  updated_at?: string;
};

export type TodoDayCount = { left: number; done: number };

const TABLE = "diary_todos";
const QUEUE_KEY = "iphone-diary-2026-todo-queue";
/** 자동 넘기기는 최근 이만큼의 날만 본다(아주 오래된 일까지 끌고 오지 않게) */
const CARRY_LOOKBACK_DAYS = 60;

export const todoDateKey = (year: number, month: number, day: number) =>
  `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;

export const newTodoId = () => `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

function client() {
  if (!isSupabaseConfigured || !supabase) throw new Error("저장소가 설정되지 않았습니다.");
  return supabase;
}

let autoCarrySupported = false;
/** auto_carry 열이 있는지(자동 넘김 켜고 끄기를 쓸 수 있는지) */
export const isAutoCarrySupported = () => autoCarrySupported;

/** 표가 있는지(SQL을 실행했는지). 없으면 할 일 칸을 숨긴다. auto_carry 열이 있는지도 함께 확인한다. */
export async function probeDiaryTodos(): Promise<boolean> {
  if (!isSupabaseConfigured || !supabase) return false;
  const { error } = await supabase.from(TABLE).select("id").limit(1);
  if (error) return false;
  const carry = await supabase.from(TABLE).select("auto_carry").limit(1);
  autoCarrySupported = !carry.error;
  return true;
}

/**
 * 늦어진 일(빨간 글자): 안 끝냈고 넘기지도 않았는데
 * 날짜가 지났거나(자동 넘김 끈 일), 지난날에서 자동으로 넘어온 일.
 */
export const isTodoLate = (todo: DiaryTodo, today: string) =>
  !todo.done && !todo.moved_to && (todo.entry_date < today || Boolean(todo.origin_date));

/** 늦어진 일이 처음 시작된 날(넘어온 일은 처음 날짜) */
export const todoStartDate = (todo: DiaryTodo) => todo.origin_date || todo.entry_date;

/** 보여 줄 순서: 안 한 일(순서대로) → 넘긴 일 → 끝낸 일(끝낸 순서) */
export function sortTodos(list: DiaryTodo[]): DiaryTodo[] {
  const rank = (todo: DiaryTodo) => (todo.done ? 2 : todo.moved_to ? 1 : 0);
  return list.slice().sort((a, b) => {
    const r = rank(a) - rank(b);
    if (r !== 0) return r;
    if (a.done && b.done) return String(a.done_at || "").localeCompare(String(b.done_at || ""));
    return a.sort_order - b.sort_order;
  });
}

// ---- 기기 대기열 (서버에 아직 못 보낸 변경) ----
type QueueEntry = { row: DiaryTodo; deleted?: boolean };
type Queue = Record<string, QueueEntry>;

function readQueue(): Queue {
  try {
    const raw = window.localStorage.getItem(QUEUE_KEY);
    const parsed = raw ? (JSON.parse(raw) as Queue) : {};
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function writeQueue(queue: Queue) {
  // 아이폰 저장 공간이 가득 차도 예외를 내지 않는다
  try {
    if (Object.keys(queue).length === 0) window.localStorage.removeItem(QUEUE_KEY);
    else window.localStorage.setItem(QUEUE_KEY, JSON.stringify(queue));
  } catch {
    /* 무시: 메모리의 대기열로 계속 다시 시도한다 */
  }
}

let memoryQueue: Queue | null = null;
const queue = () => (memoryQueue ??= typeof window === "undefined" ? {} : readQueue());

export function queueTodo(row: DiaryTodo, deleted = false) {
  const q = queue();
  q[row.id] = { row: { ...row }, deleted };
  writeQueue(q);
}

export const hasPendingTodos = () => Object.keys(queue()).length > 0;

/** 대기열의 변경을 이 날짜 목록에 덮어쓴다(아직 서버에 안 간 내용이 이긴다) */
function applyQueue(date: string, rows: DiaryTodo[]): DiaryTodo[] {
  const q = queue();
  const map = new Map(rows.map((row) => [row.id, row]));
  for (const entry of Object.values(q)) {
    if (entry.row.entry_date !== date && !map.has(entry.row.id)) continue;
    if (entry.deleted) map.delete(entry.row.id);
    else map.set(entry.row.id, entry.row);
  }
  return [...map.values()];
}

let flushing: Promise<boolean> | null = null;

/** 대기열을 서버로 보낸다. 모두 보냈으면 true. 동시에 여러 번 불러도 한 번씩만 돈다. */
export function flushTodoQueue(): Promise<boolean> {
  if (flushing) return flushing.then(() => flushTodoQueue());
  flushing = (async () => {
    const q = queue();
    const entries = Object.values(q);
    if (entries.length === 0) return true;
    const db = client();
    const upserts = entries
      .filter((entry) => !entry.deleted)
      .map((entry) => {
        const row: DiaryTodo = { ...entry.row, updated_at: new Date().toISOString() };
        // 열이 없는 DB에 auto_carry 를 보내면 저장 전체가 실패한다
        if (!autoCarrySupported) delete row.auto_carry;
        return row;
      });
    const deletes = entries.filter((entry) => entry.deleted).map((entry) => entry.row.id);
    if (upserts.length) {
      const { error } = await db.from(TABLE).upsert(upserts, { onConflict: "id" });
      if (error) throw error;
    }
    if (deletes.length) {
      const { error } = await db.from(TABLE).delete().in("id", deletes);
      if (error) throw error;
    }
    // 보내는 동안 다시 바뀐 항목은 남긴다
    const now = queue();
    for (const entry of entries) {
      if (now[entry.row.id] && JSON.stringify(now[entry.row.id]) === JSON.stringify(entry)) delete now[entry.row.id];
    }
    writeQueue(now);
    return Object.keys(now).length === 0;
  })().finally(() => {
    flushing = null;
  });
  return flushing;
}

export async function loadTodosForDate(date: string): Promise<DiaryTodo[]> {
  const { data, error } = await client().from(TABLE).select("*").eq("entry_date", date);
  if (error) throw error;
  return sortTodos(applyQueue(date, (data || []) as DiaryTodo[]));
}

/**
 * 「할 일」 전체 화면용: 아직 안 한 일 전부(넘긴 원래 항목 제외) + 최근 7일 안에 끝낸 일.
 * 화면을 열 때 한 번만 읽는다.
 */
export async function loadOpenTodos(today: string): Promise<DiaryTodo[]> {
  const since = new Date(`${today}T00:00:00`);
  since.setDate(since.getDate() - 7);
  const sinceKey = todoDateKey(since.getFullYear(), since.getMonth() + 1, since.getDate());
  const { data, error } = await client()
    .from(TABLE)
    .select("*")
    .is("moved_to", null)
    .or(`done.eq.false,entry_date.gte.${sinceKey}`)
    .order("entry_date", { ascending: true })
    .limit(1000);
  if (error) throw error;
  // 아직 서버에 못 보낸 변경을 덮어쓴다
  const map = new Map(((data || []) as DiaryTodo[]).map((row) => [row.id, row]));
  for (const entry of Object.values(queue())) {
    if (entry.deleted || entry.row.moved_to) map.delete(entry.row.id);
    else map.set(entry.row.id, entry.row);
  }
  return [...map.values()];
}

/** 달력용: 날짜별 남은 일·끝낸 일 개수 (넘긴 일은 세지 않는다) */
export async function loadTodoCountsForMonth(year: number, month: number): Promise<Record<string, TodoDayCount>> {
  const last = new Date(year, month, 0).getDate();
  const { data, error } = await client()
    .from(TABLE)
    .select("entry_date, done, moved_to")
    .gte("entry_date", todoDateKey(year, month, 1))
    .lte("entry_date", todoDateKey(year, month, last));
  if (error) throw error;
  const counts: Record<string, TodoDayCount> = {};
  for (const row of (data || []) as Array<Pick<DiaryTodo, "entry_date" | "done" | "moved_to">>) {
    if (row.moved_to) continue;
    const item = (counts[row.entry_date] ??= { left: 0, done: 0 });
    if (row.done) item.done += 1;
    else item.left += 1;
  }
  return counts;
}

/**
 * 지난날의 안 한 일을 오늘로 넘긴다. 넘긴 개수를 돌려준다.
 * 먼저 원래 항목에 moved_to 를 적고(이미 다른 기기가 넘겼으면 0건) 그 결과로만 새 항목을 만든다 → 두 기기가 동시에 열어도 겹치지 않는다.
 * 새 항목을 못 만들면 moved_to 를 되돌린다.
 */
export async function carryOverTodos(today: string): Promise<number> {
  const db = client();
  const from = new Date(`${today}T00:00:00`);
  from.setDate(from.getDate() - CARRY_LOOKBACK_DAYS);
  const fromKey = todoDateKey(from.getFullYear(), from.getMonth() + 1, from.getDate());
  let carryQuery = db
    .from(TABLE)
    .update({ moved_to: today, updated_at: new Date().toISOString() })
    .lt("entry_date", today)
    .gte("entry_date", fromKey)
    .eq("done", false)
    .is("moved_to", null);
  // 자동 넘김을 끈 일은 그날에 남긴다(늦은 일로 빨갛게 보임)
  if (autoCarrySupported) carryQuery = carryQuery.eq("auto_carry", true);
  const { data, error } = await carryQuery.select("*");
  if (error) throw error;
  const moved = (data || []) as DiaryTodo[];
  if (moved.length === 0) return 0;
  const copies: DiaryTodo[] = moved.map((row) => ({
    id: newTodoId(),
    entry_date: today,
    text: row.text,
    done: false,
    done_at: null,
    sort_order: row.sort_order,
    origin_date: row.origin_date || row.entry_date,
    moved_to: null,
    ...(autoCarrySupported ? { auto_carry: true } : {}),
  }));
  const { error: insertError } = await db.from(TABLE).insert(copies);
  if (insertError) {
    await db.from(TABLE).update({ moved_to: null }).in("id", moved.map((row) => row.id));
    throw insertError;
  }
  return copies.length;
}

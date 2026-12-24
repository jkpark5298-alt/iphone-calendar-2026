/**
 * 손글씨 노트(여러 쪽) 저장 — SQL 없이 저장소 파일로 둔다.
 * - 목록: diary-photos/ink-notes/index.json  { v, notes: [{ id, title, pageCount, createdAt, updatedAt }] }
 * - 노트: diary-photos/ink-notes/<id>.json   { v, id, title, pages: [{ id, strokes, background? }], createdAt, updatedAt }
 * 쪽 좌표는 폭 1000(PAGE_WIDTH) 기준이라 기기마다 화면 크기가 달라도 같은 모양으로 그려진다.
 * 노트를 열 때만 내려받고 반복 조회는 하지 않는다(Supabase 전송량 절약).
 */
import { isSupabaseConfigured, supabase } from "./supabaseClient";
import type { SavedStroke } from "./inkCore";

export const INK_NOTES_BUCKET = "diary-photos";
const FOLDER = "ink-notes";
const INDEX_PATH = `${FOLDER}/index.json`;
/** 쪽 크기(보관 단위). A4 세로 비율 */
export const PAGE_WIDTH = 1000;
export const PAGE_HEIGHT = 1414;

/** 쪽 배경. 없으면 줄(lined) */
export type PageBackground = "lined" | "grid" | "dot" | "blank";
export type InkNotePage = { id: string; strokes: SavedStroke[]; background?: PageBackground };
export type InkNote = { v: 1; id: string; title: string; pages: InkNotePage[]; createdAt: string; updatedAt: string };
export type InkNoteSummary = { id: string; title: string; pageCount: number; createdAt: string; updatedAt: string };
type InkNoteIndex = { v: 1; notes: InkNoteSummary[] };

const notePath = (id: string) => `${FOLDER}/${id.replace(/[^A-Za-z0-9_-]/g, "")}.json`;

function bucket() {
  if (!isSupabaseConfigured || !supabase) throw new Error("저장소가 설정되지 않았습니다.");
  return supabase.storage.from(INK_NOTES_BUCKET);
}

export const newInkId = (prefix: string) => `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

/** 저장소 JSON 읽기. 아직 없으면 null. (주소에 시각을 붙여 캐시된 옛 내용을 받지 않는다) */
async function readJson<T>(path: string): Promise<T | null> {
  const url = `${bucket().getPublicUrl(path).data.publicUrl}?v=${Date.now()}`;
  const response = await fetch(url, { cache: "no-store" });
  if (response.status === 400 || response.status === 404) return null;
  if (!response.ok) throw new Error(`노트를 불러오지 못했습니다 (${response.status}).`);
  return (await response.json()) as T;
}

async function writeJson(path: string, value: unknown) {
  const { error } = await bucket().upload(path, new Blob([JSON.stringify(value)], { type: "application/json" }), {
    contentType: "application/json",
    cacheControl: "0",
    upsert: true,
  });
  if (error) throw error;
}

async function readIndex(): Promise<InkNoteIndex> {
  const index = await readJson<InkNoteIndex>(INDEX_PATH);
  return index && Array.isArray(index.notes) ? index : { v: 1, notes: [] };
}

export async function listInkNotes(): Promise<InkNoteSummary[]> {
  const index = await readIndex();
  return index.notes.slice().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function loadInkNote(id: string): Promise<InkNote> {
  const note = await readJson<InkNote>(notePath(id));
  if (!note || note.v !== 1 || !Array.isArray(note.pages)) throw new Error("노트를 찾지 못했습니다.");
  if (note.pages.length === 0) note.pages = [{ id: newInkId("p"), strokes: [] }];
  return note;
}

/** 노트를 저장하고 목록도 맞춘다. 노트 파일을 먼저 쓴다(목록만 있고 파일이 없는 일이 없게). */
export async function saveInkNote(note: InkNote): Promise<InkNote> {
  const saved: InkNote = { ...note, updatedAt: new Date().toISOString() };
  await writeJson(notePath(saved.id), saved);
  const index = await readIndex();
  const summary: InkNoteSummary = {
    id: saved.id,
    title: saved.title,
    pageCount: saved.pages.length,
    createdAt: saved.createdAt,
    updatedAt: saved.updatedAt,
  };
  const others = index.notes.filter((item) => item.id !== saved.id);
  await writeJson(INDEX_PATH, { v: 1, notes: [summary, ...others] });
  return saved;
}

export function createInkNote(title: string): InkNote {
  const now = new Date().toISOString();
  return { v: 1, id: newInkId("n"), title, pages: [{ id: newInkId("p"), strokes: [] }], createdAt: now, updatedAt: now };
}

/** 목록에서 빼고 노트 파일을 지운다. */
export async function deleteInkNote(id: string) {
  const index = await readIndex();
  await writeJson(INDEX_PATH, { v: 1, notes: index.notes.filter((item) => item.id !== id) });
  const { error } = await bucket().remove([notePath(id)]);
  if (error) console.warn("노트 파일 삭제 실패(목록에서는 빠짐)", error);
}

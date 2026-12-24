/**
 * 손글씨 그림과 획 정보(다시 고치기용) 저장.
 * - 그림: diary-photos/handwriting/<id>.png
 * - 획 정보: 같은 이름의 <id>.ink.json — 그림 주소만 알면 찾을 수 있어 본문 HTML에 따로 적을 것이 없다
 *   (일반정보수집처럼 HTML을 정리하며 data-* 속성을 지우는 곳에서도 안전하다)
 */
import { isSupabaseConfigured, supabase } from "./supabaseClient";

export const HANDWRITING_BUCKET = "diary-photos";
const HANDWRITING_FOLDER = "handwriting";

export type InkTool = "pen" | "highlighter" | "eraser";
/** 저장용 획: 점은 [x, y, 힘] (그림 왼쪽 위 기준 좌표) */
export type InkStroke = { tool: InkTool; color: string; size: number; pressure: boolean; points: Array<[number, number, number]> };
export type InkData = { v: 1; w: number; h: number; strokes: InkStroke[] };

/** 그림 주소 → 획 정보 주소. 손글씨로 만든 그림이 아니면 null */
export function inkUrlForImage(src: string | null | undefined): string | null {
  const value = String(src || "");
  if (!/\/handwriting\/[A-Za-z0-9_-]+\.png(\?|$)/.test(value)) return null;
  return value.replace(/\.png(\?.*)?$/, ".ink.json");
}

export function isHandwritingImage(src: string | null | undefined) {
  return inkUrlForImage(src) !== null;
}

/** 손글씨 창에서 쓴 크기(화면 px). 파일 이름 끝의 -w264h181 에서 읽는다. 예전 파일이면 null */
export function handwritingDrawnSize(src: string | null | undefined): { w: number; h: number } | null {
  const matched = /-w(\d+)h(\d+)\.png(\?|$)/.exec(String(src || ""));
  if (!matched) return null;
  const w = Number(matched[1]);
  const h = Number(matched[2]);
  return w > 0 && h > 0 ? { w, h } : null;
}

/** 그림과 획 정보를 올리고 그림 주소를 돌려준다. 서버가 없거나 실패하면 예외. */
export async function uploadHandwriting(png: Blob, ink: InkData): Promise<string> {
  if (!isSupabaseConfigured || !supabase) throw new Error("저장소가 설정되지 않았습니다.");
  // 이름 끝에 쓴 크기를 붙여 둔다 → 본문에 넣을 때 그 크기로 자리 잡는다(handwritingDrawnSize)
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}-w${Math.max(1, Math.round(ink.w))}h${Math.max(1, Math.round(ink.h))}`;
  const base = `${HANDWRITING_FOLDER}/${id}`;
  const bucket = supabase.storage.from(HANDWRITING_BUCKET);
  // 획 정보를 먼저 올린다: 그림만 있고 획이 없으면 「손글씨 수정」을 눌러도 열 수 없다
  const inkUpload = await bucket.upload(`${base}.ink.json`, new Blob([JSON.stringify(ink)], { type: "application/json" }), {
    contentType: "application/json",
    cacheControl: "31536000",
    upsert: false,
  });
  if (inkUpload.error) throw inkUpload.error;
  const pngUpload = await bucket.upload(`${base}.png`, png, {
    contentType: "image/png",
    cacheControl: "31536000",
    upsert: false,
  });
  if (pngUpload.error) throw pngUpload.error;
  return bucket.getPublicUrl(`${base}.png`).data.publicUrl;
}

export async function loadInk(imageSrc: string): Promise<InkData> {
  const url = inkUrlForImage(imageSrc);
  if (!url) throw new Error("손글씨로 만든 그림이 아닙니다.");
  const response = await fetch(url, { cache: "force-cache" });
  if (!response.ok) throw new Error(`획 정보를 받지 못했습니다 (${response.status}).`);
  const data = (await response.json()) as InkData;
  if (!data || data.v !== 1 || !Array.isArray(data.strokes)) throw new Error("획 정보 형식이 올바르지 않습니다.");
  return data;
}

/** 손글씨 수정 요청 이벤트 (그림 도구 막대 → HandwritingEditHost) */
export const HANDWRITING_EDIT_EVENT = "rich-image-handwriting-edit";
export type HandwritingEditDetail = { img: HTMLImageElement; frame: HTMLElement; editor: HTMLElement };

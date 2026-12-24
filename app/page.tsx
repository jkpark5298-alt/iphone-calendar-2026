"use client";

import { Chapter3Info } from "../components/Chapter3Info";
import { StorageUsageBar } from "../components/StorageUsageBar";
import GeneralInfoDetailModal from "../components/GeneralInfoDetailModal";
import { GeneralInfoExportActionsModal } from "../components/GeneralInfoExportActionsModal";
import { useTravelDiaryGeneralInfoState } from "../hooks/useTravelDiaryGeneralInfoState";


import { ChangeEvent, ClipboardEvent, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { isSupabaseConfigured, supabase } from "../lib/supabaseClient";
import { loadRedDatesFromSupabase, saveRedDateToSupabase } from "../lib/redDateApi";
import {
  IMAGE_SLOT_GUIDE,
  ensureImageSlot,
  removeImageSlot,
  enhanceRichInlineImages,
  findAwaitingSlotId,
  insertImagesAtSlotOrCaret,
  tryConsumeImageTriggerToSlot,
  tryConsumeDateTimeTrigger,
  handleRichImageSlotPointer,
} from "../lib/richImageSlots";
import { compressImageFile, filterUploadImageFiles, imageFilesFromClipboard } from "../lib/compressImageFile";
import { formatTargetEditor, insertPositionForNewCell, moveWhiteCell, notifyCellFormatted, removeTargetCellId } from "../lib/whiteCellOps";
import { PASTE_IMAGE_FAILED_MESSAGE, pasteClipboardImages, readPastedClipboard } from "../lib/richPaste";
import { makeWhiteCellId, readStackedHtml, removeClassCellFromEvent, splitWhiteCells } from "../lib/collectClassCell";
import { stepCollectFontSize } from "../lib/collectFormatPalette";
import { readClipboardImageFiles, runCollectRichCommand } from "../lib/collectRichFormat";
import { CollectFormatToolbar } from "../components/CollectFormatToolbar";
import { CollectWhiteCell } from "../components/CollectWhiteCell";
import { ScheduleQuickForm, type ScheduleQuickNotice } from "../components/ScheduleQuickForm";
import { ScheduleExtras, MAX_SCHEDULE_PHOTOS, type SchedulePhoto } from "../components/ScheduleExtras";
import { addDaysToYmd, daysBetweenYmd, scheduleOccursOn } from "../lib/scheduleOccurrence";
import { lunarLabel } from "../lib/lunar";
import { getDualPairLabel } from "../lib/pairLabel";
import { CalendarCheck, Plus, Search } from "lucide-react";
import { PushToggle } from "../components/PushToggle";
import { remindLabel } from "../lib/pushSchedule";
import { syncPushOnOpen } from "../lib/pushClient";
import { SlotImagePanel } from "../components/SlotImagePanel";
import { ClassTagSelect } from "../components/ClassTagSelect";
import { EntryLookup, plainSnippet, type LookupHit } from "../components/EntryLookup";
import { ThemeBoard } from "../components/ThemeBoard";
import { InkNotesBoard } from "../components/InkNotesBoard";
import { InkNotePagePicker } from "../components/InkNotePagePicker";
import { DiaryTodoList } from "../components/DiaryTodoList";
import { TodoAllBoard } from "../components/TodoAllBoard";
import { carryOverTodos, loadTodoCountsForMonth, probeDiaryTodos, todoDateKey, type TodoDayCount } from "../lib/diaryTodos";
import { DriveStatusBadge } from "../components/DriveStatusBadge";
import { appendHashtagToEditor } from "../lib/contentClass";
import { HandwritingModal } from "../components/HandwritingModal";
import { TextToImageModal } from "../components/TextToImageModal";
import dynamic from "next/dynamic";
import { PhotobookPersonAlbumGallery } from "../components/PhotobookPersonAlbumGallery";
import { keepPersonPhotosFromDeletedItems } from "../lib/client-photobook-person-album";
import {
  SCENE_ALBUMS,
  sceneAlbumByTab,
  sceneAlbumForCategory,
  type PhotobookPersonSource,
  type SceneAlbumId,
  type SceneAlbumTab,
} from "../lib/photobook-person-album";
import {
  loadInformationEntriesForMonth,
  getInformationAppDayUrl,
  getInformationAppItemUrl,
  groupInformationEntriesByDay,
  type InformationCalendarItem,
} from "../lib/informationEntries";
import { importPartnerShiftsFromFile, importWorkScheduleFromFile, type ImportedWorkMarkType, type PartnerImportResult } from "../lib/workScheduleImport";
import ExternalCalendarModal from "../components/ExternalCalendarModal";
import {
  AUTO_SYNC_AGE_MS, eventsToScheduleItems, loadSources, refreshSources, saveSources, sourceIdPrefix, withSourceIcon, normalizeExternalItems,
  type ExternalSource,
} from "../lib/externalCalendars";
import type { ImportedEvent } from "../lib/icsImport";
import { readAppFileIndexArchive } from "../lib/infoIndex";

// 개인 앨범 (travel-diary Chapter3 개인 앨범 엔진) — heic2any/leaflet 등 브라우저 전용 모듈이라 SSR 제외
const PersonalAlbumApp = dynamic(() => import("../features/personal-album/PersonalAlbumApp"), {
  ssr: false,
  loading: () => <div style={{ padding: 24, color: "#cbd5e1" }}>개인 앨범 불러오는 중…</div>,
});

type View = "calendar" | "diary" | "info" | "schedule" | "redDate" | "markDate" | "theme" | "notes" | "todos";
/** 기기에 보관하는 일기 본문. pending = 아직 서버에 반영되지 않은 최신 내용 */
type LocalDiaryEntry = { diaryText: string; voiceText: string; pending?: boolean; savedAt?: string | null };
type DiarySaveStatus = { date: string; state: "pending" | "saving" | "saved" | "error" | "local" | "loadError"; at: string | null };

/**
 * 날짜(entry_date) 기준 저장. DB에 날짜 유니크 제약이 없으면(42P10) 수정 → 없으면 추가 방식으로 저장합니다.
 * 근본 해결: supabase/migrations/20261021_entry_unique_constraints.sql 실행
 */
async function upsertEntryByDate(table: "diary_entries" | "info_entries", row: Record<string, unknown> & { entry_date: string }) {
  if (!supabase) return { message: "Supabase 미설정" };
  const { error } = await supabase.from(table).upsert(row, { onConflict: "entry_date" });
  if (!error) return null;
  // 42P10: 날짜 유니크 제약 없음 / 23502: id 자동 생성(기본값) 없음 → 수정, 없으면 id를 직접 만들어 추가
  // 근본 해결: supabase/migrations/20261021_restore_id_defaults.sql 실행
  if (error.code !== "42P10" && error.code !== "23502") return error;
  const updated = await supabase.from(table).update(row).eq("entry_date", row.entry_date).select("entry_date");
  if (updated.error) return updated.error;
  if (updated.data && updated.data.length > 0) return null;
  const inserted = await supabase.from(table).insert(row);
  if (!inserted.error) return null;
  if (inserted.error.code !== "23502") return inserted.error;
  const withId = await supabase.from(table).insert({ ...row, id: crypto.randomUUID() });
  return withId.error;
}

function formatDiarySavedAt(iso: string | null) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}.${p(d.getMonth() + 1)}.${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}
type PhotoItem = {
  url: string;
  name: string;
  tag: string;
  extraTag?: string;
  memo?: string;
  memoHidden?: boolean;
  size?: string;
  memoWidth?: string;
  memoHeight?: string;
  storagePath?: string;
  id?: string;
  isCalendarPhoto?: boolean;
  isPinned?: boolean;
};
type ScheduleColor = "yellow" | "blue" | "red" | "green" | "lightGreen" | "orange" | "navy" | "purple" | "gray" | "white";
type OriginalImageTarget = 
  | { type: "diary"; photoKey: string; index: number } 
  | { type: "insta"; id: string }
  | { type: "photobook"; id: string }
  | null;
type ScheduleItem = {
  id: string;
  title: string;
  startDate?: string;
  startTime: string;
  endDate: string;
  endTime?: string;
  repeat: string;
  color: ScheduleColor;
  /** 알림: "" 없음 / at 정시 / 10m / 1h / 1d (전날 저녁 8시) */
  remind?: string;
  /** 추가 사항 메모 (calendar_schedules.memo) */
  memo?: string;
  /** 붙인 사진 (calendar_schedules.photos, 파일은 diary-photos/schedules/…) */
  photos?: { url: string; path: string }[];
};

/** DB에서 읽은 photos 값(배열 또는 JSON 글자)을 사진 목록으로 바꾼다. */
function normalizeSchedulePhotos(value: unknown): { url: string; path: string }[] {
  let list: unknown = value;
  if (typeof list === "string") {
    try {
      list = JSON.parse(list);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(list)) return [];
  return list
    .map(item => ({ url: String((item as { url?: unknown })?.url || ""), path: String((item as { path?: unknown })?.path || "") }))
    .filter(item => /^https?:\/\//i.test(item.url));
}
type InfoTextCard = {
  id: string;
  content: string;
  createdAt: string;
};
type CalendarMarkType = "C" | "A" | "당" | "심야" | "노조" | "休";
type CalendarMarkItem = {
  id: string;
  type: CalendarMarkType;
  plus: boolean;
};
const CALENDAR_MARK_TYPES: CalendarMarkType[] = ["C", "A", "당", "심야", "노조", "休"];
const isCalendarMarkType = (value: unknown): value is CalendarMarkType =>
  typeof value === "string" && (CALENDAR_MARK_TYPES as string[]).includes(value);

type SearchResult = {
  type: "diary" | "info" | "index";
  entryDate: string;
  year: number;
  month: number;
  day: number;
  text: string;
  itemId?: string;
  localNumericId?: number;
  detailUrl?: string;
};
type GoogleScheduleItem = {
  title: string;
  start?: string;
  end?: string;
  allDay?: boolean;
};

const weekdays = ["일", "월", "화", "수", "목", "금", "토"];
const monthDays: Record<number, number> = { 5: 31, 6: 30, 7: 31, 8: 31, 9: 30, 10: 31, 11: 30, 12: 31 };
const scheduleColorLabels: Record<ScheduleColor, string> = {
  yellow: "노란색",
  blue: "파란색",
  red: "빨간색",
  green: "초록색",
  lightGreen: "녹색",
  orange: "주황색",
  navy: "남색",
  purple: "보라색",
  gray: "회색",
  white: "흰색",
};

const calendarMarkLabels: Record<CalendarMarkType, string> = {
  C: "C",
  A: "A",
  당: "당",
  심야: "심야",
  노조: "노조",
  休: "休",
};

function calendarMarkClassSuffix(type: CalendarMarkType) {
  if (type === "심야") return "night";
  if (type === "노조") return "union";
  if (type === "休") return "rest";
  if (type === "당") return "dang";
  return type.toLowerCase();
}

const holidays: Record<string, string> = {
  "5-5": "어린이날",
  "5-24": "부처님오신날",
  "5-25": "대체공휴일",
  "6-3": "지방선거",
  "6-6": "현충일",
  "8-15": "광복절",
  "8-17": "대체공휴일",
  "9-24": "추석",
  "9-25": "추석",
  "9-26": "추석",
  "10-3": "개천절",
  "10-5": "대체공휴일",
  "10-9": "한글날",
  "12-25": "성탄절",
};

/** 일정 저장용 기기 저장소 쓰기. 가득 차도 오류 없이 넘어간다(서버 저장은 계속 진행). */
function writeScheduleStorage(name: string, value: string) {
  try {
    localStorage.setItem(name, value);
  } catch {
    /* 저장 공간 부족 등 */
  }
}

/** 김현숙 "같이 보기" 근무로 가져온 일정의 id 머리말 */
const PARTNER_ID_PREFIX = "partner-";

function isPartnerScheduleItem(item: ScheduleItem) {
  return String(item.id).startsWith(PARTNER_ID_PREFIX);
}

/** 김현숙 휴무(休) 일정인지(달력에서 연한 분홍 막대로 구분해 그린다) */
function isPartnerRestItem(item: ScheduleItem) {
  return isPartnerScheduleItem(item) && /^현숙 休/.test(item.title);
}

function withoutPartnerSchedules(all: Record<string, ScheduleItem[]>) {
  const next: Record<string, ScheduleItem[]> = {};
  for (const [scheduleKey, items] of Object.entries(all)) {
    const kept = items.filter(item => !isPartnerScheduleItem(item));
    if (kept.length) next[scheduleKey] = kept;
  }
  return next;
}

/** "11:00" → "11", "05:40" → "5:40" (좁은 달력 칸용) */
function shortClock(value: string) {
  const [hour, minute] = value.split(":");
  return minute && minute !== "00" ? `${Number(hour)}:${minute}` : String(Number(hour));
}

/** 본문 사진을 캘린더 대표로 지정할 때 diary_photos에 남기는 기록의 sort_order 표시 */
const BODY_PHOTO_REP_SORT_ORDER = 999;

function pad(n: number) {
  return String(n).padStart(2, "0");
}

function key(month: number, day: number, year: number = 2026) {
  if (year === 2026) {
    return `${month}-${day}`;
  }
  return `${year}-${month}-${day}`;
}

function parseScheduleKey(scheduleKey: string) {
  const parts = scheduleKey.split("-");
  if (parts.length === 3) {
    return {
      year: Number(parts[0]),
      month: Number(parts[1]),
      day: Number(parts[2]),
    };
  } else {
    return {
      year: 2026,
      month: Number(parts[0]),
      day: Number(parts[1]),
    };
  }
}

function parseScheduleKeyDate(scheduleKey: string) {
  const { year, month, day } = parseScheduleKey(scheduleKey);
  if (!Number.isFinite(month) || !Number.isFinite(day)) return null;
  return new Date(year, month - 1, day).getTime();
}

function parseScheduleEndDate(value: string | undefined, fallbackTime: number) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return fallbackTime;

  const [yearText, monthText, dayText] = value.split("-");
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);

  if (!Number.isFinite(month) || !Number.isFinite(day)) return fallbackTime;
  return new Date(year, month - 1, day).getTime();
}

function scheduleCoversCalendarDay(scheduleKey: string, item: ScheduleItem, month: number, day: number, year: number = 2026) {
  const fallbackStartTime = parseScheduleKeyDate(scheduleKey);
  if (fallbackStartTime === null) return false;

  const startTime = parseScheduleEndDate(item.startDate, fallbackStartTime);
  const currentTime = new Date(year, month - 1, day).getTime();
  const endTime = parseScheduleEndDate(item.endDate, startTime);

  return scheduleOccursOn(startTime, endTime, item.repeat, currentTime);
}

function getCalendarDaySchedules(allSchedules: Record<string, ScheduleItem[]>, month: number, day: number, year: number = 2026) {
  return Object.entries(allSchedules)
    .flatMap(([scheduleKey, items]) =>
      items
        .filter(item => scheduleCoversCalendarDay(scheduleKey, item, month, day, year))
        .map(item => ({ ...item, calendarSourceKey: scheduleKey }))
    )
    .sort((a, b) => (a.startTime || "").localeCompare(b.startTime || ""));
}

function getDaysInMonth(year: number, month: number) {
  return new Date(year, month, 0).getDate();
}

function dateValueFromYmd(value?: string) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;

  const [yearText, monthText, dayText] = value.split("-");
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);

  if (!Number.isFinite(month) || !Number.isFinite(day)) return null;
  return new Date(year, month - 1, day).getTime();
}

function dateValueFromScheduleKey(scheduleKey: string) {
  const { year, month, day } = parseScheduleKey(scheduleKey);
  if (!Number.isFinite(month) || !Number.isFinite(day)) return null;
  return new Date(year, month - 1, day).getTime();
}

function getVisibleSchedulesForDay(allSchedules: Record<string, ScheduleItem[]>, month: number, day: number, year: number = 2026) {
  const targetTime = new Date(year, month - 1, day).getTime();

  return Object.entries(allSchedules)
    .flatMap(([scheduleKey, items]) => {
      const fallbackStart = dateValueFromScheduleKey(scheduleKey);
      if (fallbackStart === null) return [];

      return items
        .filter(item => {
          const startTime = dateValueFromYmd(item.startDate) ?? fallbackStart;
          const endTime = dateValueFromYmd(item.endDate) ?? startTime;

          return scheduleOccursOn(startTime, endTime, item.repeat, targetTime);
        })
        .map(item => ({ ...item, calendarSourceKey: scheduleKey }));
    })
    .sort((a, b) => (a.startTime || "").localeCompare(b.startTime || ""));
}

function tag(month: number, day: number, year: number = 2026) {
  if (year === 2026) {
    return `#${pad(month)}/${pad(day)}#`;
  }
  return `#${year}/${pad(month)}/${pad(day)}#`;
}

function infoTag(month: number, day: number, year: number = 2026) {
  if (year === 2026) {
    return `#날짜(${pad(month)}/${pad(day)})#`;
  }
  return `#날짜(${year}/${pad(month)}/${pad(day)})#`;
}

function memoWithDateTag(memo: string | undefined, month: number, day: number) {
  const dateTag = tag(month, day);
  const currentMemo = memo || "";
  if (currentMemo.startsWith("#")) return currentMemo;
  if (currentMemo.trim()) return `${dateTag}${currentMemo}`;
  return dateTag;
}

function getWeekday(month: number, day: number, year: number = 2026) {
  return weekdays[new Date(year, month - 1, day).getDay()];
}

function isSunday(month: number, day: number, year: number = 2026) {
  return new Date(year, month - 1, day).getDay() === 0;
}

function getHolidayLabel(month: number, day: number) {
  return holidays[`${month}-${day}`];
}

function isHoliday(month: number, day: number) {
  return Boolean(getHolidayLabel(month, day));
}

function storageKey(type: string, month: number, day: number, year: number = 2026) {
  if (year === 2026) {
    return `iphone-diary-2026-${type}-${pad(month)}-${pad(day)}`;
  }
  return `iphone-diary-${year}-${type}-${pad(month)}-${pad(day)}`;
}

function weatherStorageKey(month: number, day: number, year: number = 2026) {
  if (year === 2026) {
    return `iphone-diary-2026-weather-${pad(month)}-${pad(day)}`;
  }
  return `iphone-diary-${year}-weather-${pad(month)}-${pad(day)}`;
}

function isWeatherForSelectedDate(weatherData: any, month: number, day: number, year: number = 2026) {
  const observedAt = String(weatherData?.observedAt || "");
  if (!observedAt) return false;

  const normalized = observedAt.replace(/\s/g, "");
  const monthPattern = String(month);
  const dayPattern = String(day);

  return (
    normalized.includes(`${year}.${monthPattern}.${dayPattern}.`) ||
    normalized.includes(`${year}.${pad(month)}.${pad(day)}.`) ||
    normalized.includes(`${year}-${pad(month)}-${pad(day)}`)
  );
}

function isSelectedDiaryDateToday(month: number, day: number, year: number = 2026) {
  const now = new Date();
  return now.getFullYear() === year && now.getMonth() + 1 === month && now.getDate() === day;
}


function getWeatherIcon(value: string) {
  const text = String(value || "");

  if (text.includes("눈")) return "❄️";
  if (text.includes("비/눈") || text.includes("빗방울/눈")) return "🌨️";
  if (text.includes("비") || text.includes("빗방울")) return "🌧️";
  if (text.includes("소나기")) return "🌦️";
  if (text.includes("흐림")) return "☁️";
  if (text.includes("구름")) return "⛅";
  if (text.includes("맑음")) return "☀️";

  return "🌤️";
}

function entryDate(month: number, day: number, year: number = 2026) {
  return `${year}-${pad(month)}-${pad(day)}`;
}

function monthDayFromEntryDate(value: string) {
  const match = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const maxDay = getDaysInMonth(year, month);
  if (year === 2026) {
    if (month < 5 || month > 12 || day < 1 || day > maxDay) return null;
  } else {
    if (month < 1 || month > 12 || day < 1 || day > maxDay) return null;
  }
  return { year, month, day };
}

function normalizeInfoPhotoMemo(value: string | undefined) {
  const memo = value || "";
  if (!memo.trim()) return "#";
  return memo.startsWith("#") ? memo : `#${memo}`;
}


function normalizeUrlForHref(url: string) {
  return /^https?:\/\//i.test(url) ? url : `https://${url}`;
}

function extractUrls(text: string) {
  const matches = text.match(/(?:https?:\/\/|www\.)[^\s<>()]+|[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}(?:\/[^\s<>()]*)?/g) || [];
  return Array.from(new Set(matches.map(value => value.replace(/[.,!?;:)]+$/g, ""))));
}

/** 본문 HTML → 글자만 (그림 주소·태그 속성이 링크로 잡히지 않게) */
function htmlToPlainText(html: string) {
  return html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h[1-6])>/gi, "\n")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&");
}

function HyperlinkPreview({ text }: { text: string }) {
  const urls = extractUrls(htmlToPlainText(text));

  if (!urls.length) return null;

  return (
    <div className="auto-link-box">
      <div className="auto-link-title">🔗 자동 생성 링크</div>
      <div className="auto-link-list">
        {urls.map(url => (
          <a key={url} href={normalizeUrlForHref(url)} target="_blank" rel="noreferrer" className="auto-link-item">
            {url}
          </a>
        ))}
      </div>
    </div>
  );
}

function PhotoMemoLinkPreview({ text }: { text: string }) {
  const urls = extractUrls(text);

  if (!urls.length) return null;

  return (
    <div className="info-photo-link-preview">
      {urls.map(url => (
        <a key={url} href={normalizeUrlForHref(url)} target="_blank" rel="noreferrer" className="info-photo-link-item">
          🔗 {url}
        </a>
      ))}
    </div>
  );
}

function getSafeToday() {
  const today = new Date();
  const year = today.getFullYear();
  const month = today.getMonth() + 1;
  const day = today.getDate();

  if (year > 2026) {
    return { year, month, day };
  }
  if (year === 2026 && month >= 5 && month <= 12) {
    return { year: 2026, month, day };
  }

  return { year: 2026, month: 5, day: 24 };
}


type InstaInfoCard = {
  id: string;
  title?: string;
  category: string;
  keyword: string;
  entryDate: string;
  imageUrl?: string;
  imageStoragePath?: string;
  imageUrls?: string[];
  imageStoragePaths?: string[];
  originalText: string;
  extractedText?: string;
  factCheckResult?: string;
  createdAt: string;
};

type UndoState = {
  label: string;
  target: "infoPhotos" | "diaryPhotos" | "schedules" | "diaryText" | "infoText" | "infoTextCards";
  photoKey?: string;
  year?: number;
  month?: number;
  day?: number;
  previousData: string;
  previousCalendarPhotos?: string;
  previousCalendarPhotoIndexes?: string;
  previousInfoMemoHidden?: string;
};

export default function HomePage() {
  // 오늘 날짜. 홈 화면 앱은 며칠씩 켜져 있을 수 있어서, 앱으로 돌아올 때와 1분마다 다시 확인한다.
  const [todayDefault, setTodayDefault] = useState(() => getSafeToday());
  useEffect(() => {
    const refreshToday = () => {
      const next = getSafeToday();
      setTodayDefault(prev => (prev.year === next.year && prev.month === next.month && prev.day === next.day ? prev : next));
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") refreshToday();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", refreshToday);
    window.addEventListener("pageshow", refreshToday);
    const timer = window.setInterval(refreshToday, 60000);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", refreshToday);
      window.removeEventListener("pageshow", refreshToday);
      window.clearInterval(timer);
    };
  }, []);
  // 일정 알림: 앱을 열거나 다시 돌아올 때(1시간에 한 번까지) 이 기기가 서버에 등록돼 있게 맞춘다.
  // 아이폰이 구독을 지운 경우에도 앱을 한 번 열면 다시 연결된다.
  useEffect(() => {
    let lastSyncAt = 0;
    const sync = () => {
      if (Date.now() - lastSyncAt < 60 * 60 * 1000) return;
      lastSyncAt = Date.now();
      void syncPushOnOpen();
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") sync();
    };
    const timer = window.setTimeout(sync, 3000);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);
  const [view, setView] = useState<View>("calendar");
  const [themeFocusId, setThemeFocusId] = useState("");
  const [currentYear, setCurrentYear] = useState(todayDefault.year ?? 2026);
  const [currentMonth, setCurrentMonth] = useState(todayDefault.month);
  const [currentDay, setCurrentDay] = useState(todayDefault.day);
  const [diaryText, setDiaryText] = useState("");
  const [voiceText, setVoiceText] = useState("");
  const [infoText, setInfoText] = useState("");
  const [infoTextCards, setInfoTextCards] = useState<Record<string, InfoTextCard[]>>({});
  const [editingInfoTextCard, setEditingInfoTextCard] = useState<{ index: number; content: string } | null>(null);
  const [photos, setPhotos] = useState<Record<string, PhotoItem[]>>({});
  const [infoPhotos, setInfoPhotos] = useState<Record<string, PhotoItem[]>>({});
  const [calendarPhotos, setCalendarPhotos] = useState<Record<string, string>>({});
  const [calendarPhotoIndexes, setCalendarPhotoIndexes] = useState<Record<string, number>>({});
  const [selectedDiaryPhotoIndex, setSelectedDiaryPhotoIndex] = useState<number | null>(null);
  const [schedules, setSchedules] = useState<Record<string, ScheduleItem[]>>({});
  const [redDates, setRedDates] = useState<Record<number, number[]>>({});
  const [redDateInput, setRedDateInput] = useState("");
  const [calendarMarks, setCalendarMarks] = useState<Record<string, CalendarMarkItem[]>>({});
  /** 가져오기/수동 저장 중 늦게 도착한 Supabase 불러오기가 덮어쓰지 않도록 */
  const calendarMarksWriteGenRef = useRef(0);
  const [informationItems, setInformationItems] = useState<InformationCalendarItem[]>([]);
  const [informationItemsStatus, setInformationItemsStatus] = useState("");
  const [markDateInput, setMarkDateInput] = useState("");
  const [markType, setMarkType] = useState<CalendarMarkType>("C");
  const [markPlus, setMarkPlus] = useState(false);
  const [scheduleTitle, setScheduleTitle] = useState("");
  const [scheduleStartDate, setScheduleStartDate] = useState(`${todayDefault.year ?? 2026}-${pad(todayDefault.month)}-${pad(todayDefault.day)}`);
  const [scheduleStartTime, setScheduleStartTime] = useState("");
  const [scheduleEndDate, setScheduleEndDate] = useState("");
  const [scheduleEndTime, setScheduleEndTime] = useState("24:00");
  const [scheduleRepeat, setScheduleRepeat] = useState("없음");
  const [scheduleColor, setScheduleColor] = useState<ScheduleColor>("yellow");
  const [editingScheduleId, setEditingScheduleId] = useState<string | null>(null);
  const [scheduleRemind, setScheduleRemind] = useState("");
  const [scheduleMemo, setScheduleMemo] = useState("");
  const [schedulePhotos, setSchedulePhotos] = useState<SchedulePhoto[]>([]);
  /** DB에 memo·photos 열이 있는지: null 확인 중 / false 없음(SQL 필요) / true 사용 가능 */
  const [scheduleExtrasReady, setScheduleExtrasReady] = useState<boolean | null>(null);
  /** 할 일(diary_todos 표)이 준비됐는지. SQL 실행 전에는 할 일 칸·달력 표시를 숨긴다 */
  const [todosReady, setTodosReady] = useState(false);
  const [todoCounts, setTodoCounts] = useState<Record<string, TodoDayCount>>({});
  /** 달력 아래에 펼친 할 일 날짜 (YYYY-MM-DD) */
  const [todoPanelDate, setTodoPanelDate] = useState<string | null>(null);
  const carriedTodayRef = useRef("");
  const scheduleSavingRef = useRef(false);
  const [scheduleNotice, setScheduleNotice] = useState<ScheduleQuickNotice>(null);
  const [diaryScheduleFormOpen, setDiaryScheduleFormOpen] = useState(false);
  /** 일기장의 "일정" 박스를 펼쳤는지. 평소에는 한 줄 요약만 보인다. */
  const [diaryScheduleBoxOpen, setDiaryScheduleBoxOpen] = useState(false);
  /** 일기장 본문의 "조회" 입력칸과 서식 도구줄을 보이는지. 평소에는 숨기고, 본문을 선택하면 서식이 나타난다. */
  /** 캘린더 화면의 "보관량"·"검색"을 펼쳤는지. 평소에는 숨긴다. */
  const [calendarStorageOpen, setCalendarStorageOpen] = useState(false);
  const [calendarSearchOpen, setCalendarSearchOpen] = useState(false);
  /** 김현숙 "같이 보기" 근무를 캘린더에 보일지(이 기기 설정) */
  const [showPartnerShifts, setShowPartnerShifts] = useState(true);
  const calendarSwipeRef = useRef<{ x: number; y: number; t: number; lastX: number; lastY: number } | null>(null);
  const [diaryLookupOpen, setDiaryLookupOpen] = useState(false);
  const [diaryToolsOpen, setDiaryToolsOpen] = useState(false);
  const diaryTextBoxRef = useRef<HTMLDivElement | null>(null);
  const displaySchedules = useMemo(
    () => (showPartnerShifts ? schedules : withoutPartnerSchedules(schedules)),
    [schedules, showPartnerShifts],
  );
  const hasPartnerShifts = useMemo(
    () => Object.values(schedules).some(items => items.some(isPartnerScheduleItem)),
    [schedules],
  );
  /** 일기장의 "사진 보관"(갤러리·사진 버튼)을 펼쳤는지. 평소에는 한 줄만 보인다. */
  const [diaryPhotoBoxOpen, setDiaryPhotoBoxOpen] = useState(false);
  const repPhotoHandlerRef = useRef<(src: string, img?: HTMLImageElement | null) => void>(() => {});
  const scheduleTitleInputRef = useRef<HTMLInputElement | null>(null);
  const scheduleSyncChainRef = useRef<Promise<unknown>>(Promise.resolve());
  const scheduleSaveGenRef = useRef(0);
  /** 마지막으로 받은 서버 일정 목록의 확인 값(개수 + 마지막 수정 시각). 같으면 전체를 다시 받지 않는다. */
  const scheduleServerSigRef = useRef("");
  const scheduleLatestRef = useRef<Record<string, ScheduleItem[]> | null>(null);
  const scheduleCopySpanRef = useRef(0);
  // 외부 캘린더(ICS 파일·구독 주소·네이버) 가져오기
  const [showExternalImport, setShowExternalImport] = useState(false);
  const [externalSources, setExternalSources] = useState<ExternalSource[]>([]);
  const schedulesRef = useRef(schedules);
  schedulesRef.current = schedules;

  // 본문 사진의 [★ 대표] 버튼(일기장 편집 칸에서만 보임)을 누르면 그 사진을 캘린더 대표 사진으로 지정한다.
  useEffect(() => {
    const onRepresentative = (event: Event) => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target?.closest("[data-rep-photo]")) return;
      const detail = (event as CustomEvent).detail || {};
      repPhotoHandlerRef.current(String(detail.src || ""), detail.img instanceof HTMLImageElement ? detail.img : null);
    };
    document.addEventListener("rich-image-representative", onRepresentative);
    return () => document.removeEventListener("rich-image-representative", onRepresentative);
  }, []);

  useEffect(() => {
    try {
      if (localStorage.getItem("calendar-show-partner-shifts") === "0") setShowPartnerShifts(false);
    } catch {
      /* 저장소를 못 읽으면 기본값(보이기) */
    }
  }, []);

  // 서식 도구줄은 본문 영역 밖을 누르면 다시 숨긴다.
  useEffect(() => {
    if (!diaryToolsOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const box = diaryTextBoxRef.current;
      if (box && event.target instanceof Node && !box.contains(event.target)) setDiaryToolsOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [diaryToolsOpen]);

  // 날짜를 옮기면 새 일정의 기본 날짜도 따라가게 한다.
  // 일기장에서 날짜를 옮길 때 다른 날의 일정 수정 폼이 남아 있지 않도록, 수정 중이던 폼은 닫는다.
  useEffect(() => {
    if (editingScheduleId) {
      if (view === "diary") {
        cancelScheduleEdit();
        setDiaryScheduleFormOpen(false);
      }
      return;
    }
    setScheduleStartDate(`${currentYear}-${pad(currentMonth)}-${pad(currentDay)}`);
  }, [currentYear, currentMonth, currentDay]);
  const [audioUrl, setAudioUrl] = useState("");
  const [voiceStatus, setVoiceStatus] = useState("녹음 파일 없음");
  const [lastAudioFile, setLastAudioFile] = useState<File | null>(null);
  const [weather, setWeather] = useState("조회 중");
  const [temp, setTemp] = useState("-");
  const [weatherTime, setWeatherTime] = useState("-");
  const [weatherSource, setWeatherSource] = useState("기상청 연결 대기");
  const [originalImageUrl, setOriginalImageUrl] = useState("");
  const [originalImageTarget, setOriginalImageTarget] = useState<OriginalImageTarget>(null);
  const [selectedInfoPhotoMenu, setSelectedInfoPhotoMenu] = useState<{ photoKey: string; index: number } | null>(null);
  const [datePickerMode, setDatePickerMode] = useState<"diary" | "info" | null>(null);
  const [datePickerValue, setDatePickerValue] = useState(`${todayDefault.year ?? 2026}-${pad(todayDefault.month)}-${pad(todayDefault.day)}`);
  const [searchKeyword, setSearchKeyword] = useState("");
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [searchStatus, setSearchStatus] = useState("검색어를 입력하세요.");
  const [googleSchedules, setGoogleSchedules] = useState<GoogleScheduleItem[]>([]);
  const [googleScheduleStatus, setGoogleScheduleStatus] = useState("구글 일정 대기");
  const [undoHistory, setUndoHistory] = useState<UndoState[]>([]);

  // New states for 개편된 정보보관소 (인스타 주요 정보 관리 및 포토북)
  const [infoSubView, setInfoSubView] = useState<"generalInfo" | "photobook">("generalInfo");

  // Chapter 3 General Info hook
  // useCallback으로 안정화 — inline 함수는 매 렌더마다 새 참조를 만들어 useEffect 무한 루프를 유발함
  const showGeneralInfoPasteHint = useCallback((msg: string) => {
    if (
      msg.startsWith("⚠️") ||
      msg.startsWith("❌") ||
      msg.includes("실패") ||
      msg.includes("오류") ||
      msg.includes("제한")
    ) {
      alert(msg);
    } else {
      console.log(msg);
    }
  }, []);

  const infoState = useTravelDiaryGeneralInfoState({
    showPasteHint: showGeneralInfoPasteHint,
    // 정보 화면을 볼 때만 서버 변경을 확인한다(달력·일기장에서는 확인하지 않음)
    syncActive: view === "info",
  });
  const [instaLoading, setInstaLoading] = useState(false);
  const [geminiApiKey, setGeminiApiKey] = useState("");

  // Instagram Info Form states
  const [instaInputText, setInstaInputText] = useState("");
  const [instaInputImageUrl, setInstaInputImageUrl] = useState("");
  const [instaInputImageStoragePath, setInstaInputImageStoragePath] = useState("");
  const [instaInputImageUrls, setInstaInputImageUrls] = useState<string[]>([]);
  const [instaInputImageStoragePaths, setInstaInputImageStoragePaths] = useState<string[]>([]);
  const [instaInputTitle, setInstaInputTitle] = useState("");
  const [instaInputCategory, setInstaInputCategory] = useState("기타");
  const [instaInputKeyword, setInstaInputKeyword] = useState("");
  const [instaInputExtractedText, setInstaInputExtractedText] = useState("");
  const [editingInstaCardId, setEditingInstaCardId] = useState<string | null>(null);
  const [instaInputImage, setInstaInputImage] = useState<File | null>(null);

  // Photo book Form states
  const [photoBookInputImageUrl, setPhotoBookInputImageUrl] = useState("");
  const [photoBookInputImageStoragePath, setPhotoBookInputImageStoragePath] = useState("");
  const [photoBookInputImageUrls, setPhotoBookInputImageUrls] = useState<string[]>([]);
  const [photoBookInputImageStoragePaths, setPhotoBookInputImageStoragePaths] = useState<string[]>([]);
  const [activePreviewPhotoUrl, setActivePreviewPhotoUrl] = useState<string | null>(null);
  const [photoBookInputKeyword, setPhotoBookInputKeyword] = useState("");
  const [photoBookInputCategory2, setPhotoBookInputCategory2] = useState("");
  const [photoBookInputMemo, setPhotoBookInputMemo] = useState("");
  const [editingPhotoBookItemId, setEditingPhotoBookItemId] = useState<string | null>(null);
  const [photoBookInputImage, setPhotoBookInputImage] = useState<File | null>(null);
  const [photoBookInputImageMemos, setPhotoBookInputImageMemos] = useState<string[]>([]);
  const [pbMemoEditIdx, setPbMemoEditIdx] = useState<number | null>(null);
  const [photoBookTab, setPhotoBookTab] = useState<"index" | "register" | "personal-album">("index");
  /** 한 번 연 뒤에는 언마운트하지 않아 앨범 목록이 빈 화면으로 깜빡이지 않게 함 */
  const [personalAlbumKeepAlive, setPersonalAlbumKeepAlive] = useState(false);

  // Google Drive OAuth 콜백 → 포토북 개인앨범 탭으로 복귀
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    if (!params.get("googleDrive") && params.get("personalAlbum") !== "1") return;
    setView("info");
    setInfoSubView("photobook");
    setPhotoBookTab("personal-album");
  }, []);

  useEffect(() => {
    if (photoBookTab === "personal-album") setPersonalAlbumKeepAlive(true);
  }, [photoBookTab]);

  // Restructured Info Repository states for global notes catalog
  const [allInstaCards, setAllInstaCards] = useState<InstaInfoCard[]>([]);
  const [allPhotoBookItems, setAllPhotoBookItems] = useState<PhotoItem[]>([]);
  const [activeItem, setActiveItem] = useState<{ type: "insta" | "photobook"; id: string } | null>(null);
  const [instaSearchKey, setInstaSearchKey] = useState("");
  const [photoSearchKey, setPhotoSearchKey] = useState("");
  const [instaInputDate, setInstaInputDate] = useState("");
  const [photoBookInputDate, setPhotoBookInputDate] = useState("");
  const [selectedPhotoBookIds, setSelectedPhotoBookIds] = useState<string[]>([]);
  const [isPhotoAlbumModalOpen, setIsPhotoAlbumModalOpen] = useState(false);
  const [albumSearchQuery, setAlbumSearchQuery] = useState("");
  const [selectedInstaCardIds, setSelectedInstaCardIds] = useState<string[]>([]);
  const [isInfoBookModalOpen, setIsInfoBookModalOpen] = useState(false);
  const [infoBookSearchQuery, setInfoBookSearchQuery] = useState("");
  const [isPhotoMemoExpanded, setIsPhotoMemoExpanded] = useState(false);
  const [photoListAuto, setPhotoListAuto] = useState<{
    id: string;
    urls: string[];
    memos: string[];
    index: number;
  } | null>(null);
  const photoBookMemoEditRef = useRef<HTMLTextAreaElement | null>(null);
  const photoBookMemoCreateRef = useRef<HTMLTextAreaElement | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<BlobPart[]>([]);
  const diaryTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const diaryRichTextRef = useRef<HTMLDivElement | null>(null);
  const infoTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const diaryEditStartRef = useRef<{ key: string; diaryText: string; voiceText: string } | null>(null);
  const diaryBoundDateRef = useRef("");
  const diaryContentReadyRef = useRef(false);
  const diaryEditorSyncTokenRef = useRef(0);
  const diaryAppliedTokenRef = useRef(0);
  const [diaryEditorSync, setDiaryEditorSync] = useState<{ date: string; html: string; token: number } | null>(null);
  const [diaryWhiteCellIds, setDiaryWhiteCellIds] = useState<string[]>([]);
  const diaryWhiteHtmlRef = useRef<Record<string, string>>({});
  const diarySaveQueueRef = useRef<{ date: string; month: number; day: number; year: number; diaryText: string; voiceText: string } | null>(null);
  const diarySaveTimerRef = useRef<number | null>(null);
  const diarySaveRetryRef = useRef<number | null>(null);
  const diarySaveInFlightRef = useRef(false);
  const [diarySaveStatus, setDiarySaveStatus] = useState<DiarySaveStatus | null>(null);

  function publishDiaryEditorContent(date: string, html: string, ready: boolean) {
    diaryBoundDateRef.current = date;
    diaryContentReadyRef.current = ready;
    const token = ++diaryEditorSyncTokenRef.current;
    setDiaryEditorSync({ date, html, token });
  }
  const infoEditStartRef = useRef<{ key: string; infoText: string } | null>(null);

  function handleDiaryRichCommand(command: string, value?: string) {
    const target = formatTargetEditor(diaryRichTextRef.current);
    runCollectRichCommand(target, command, value);
    notifyCellFormatted(target, diaryRichTextRef.current);
  }

  /** 일기장 본문에 인라인 이미지 업로드 (insta-fact-library onUploadImages 방식) */
  async function uploadDiaryInlineImages(files: File[]): Promise<string[]> {
    const ready = filterUploadImageFiles(files).slice(0, 8);
    const urls: string[] = [];
    for (const file of ready) {
      try {
        const compressed = await compressImageFile(file);
        const item = await uploadPhotoToSupabase(compressed, "diary-photos", currentMonth, currentDay, 999, currentYear);
        if (item?.url) {
          urls.push(item.url);
          continue;
        }
      } catch (error) {
        console.error("다이어리 인라인 이미지 업로드 실패", error);
      }
      try {
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ""));
          reader.onerror = () => reject(reader.error || new Error("read failed"));
          reader.readAsDataURL(file);
        });
        if (dataUrl) urls.push(dataUrl);
      } catch {
        /* skip */
      }
    }
    return urls;
  }

  async function insertDiaryInlineImages(files: File[], slotId?: string | null, extraUrls: string[] = []) {
    const editor = diaryRichTextRef.current;
    const ready = filterUploadImageFiles(files);
    if (!editor || (ready.length === 0 && extraUrls.length === 0)) return;
    const uploaded = ready.length ? await uploadDiaryInlineImages(ready) : [];
    const urls = [...uploaded, ...extraUrls];
    if (!urls.length) return;
    editor.focus();
    enhanceRichInlineImages(editor);
    const inserted = insertImagesAtSlotOrCaret(
      editor,
      urls.map((src) => ({ src })),
      slotId,
    );
    if (inserted) {
      enhanceRichInlineImages(editor);
      saveDiary(readStackedHtml(editor), voiceText);
    }
  }

  const diaryPendingSlotRef = useRef<string | null>(null);
  const diaryImageFileRef = useRef<HTMLInputElement | null>(null);

  function handleDiaryInsertClassCell() {
    const id = makeWhiteCellId();
    diaryWhiteHtmlRef.current[id] = "";
    // 커서가 있는 칸 바로 아래에 끼워 넣습니다(커서 위치를 모르면 맨 아래).
    const position = insertPositionForNewCell(diaryWhiteCellIds);
    setDiaryWhiteCellIds((prev) => [...prev.slice(0, position), id, ...prev.slice(position)]);
    window.setTimeout(() => {
      saveDiary(readStackedHtml(diaryRichTextRef.current), voiceText);
    }, 0);
  }

  function handleDiaryMoveWhiteCell(id: string, direction: -1 | 1) {
    const moved = moveWhiteCell(diaryWhiteCellIds, id, direction, diaryRichTextRef.current);
    if (!moved) return;
    if ("ids" in moved) setDiaryWhiteCellIds(moved.ids);
    window.setTimeout(() => {
      saveDiary(readStackedHtml(diaryRichTextRef.current), voiceText);
    }, 0);
  }

  function handleDiaryRemoveLastWhiteCell() {
    const id = removeTargetCellId(diaryWhiteCellIds);
    if (!id) {
      alert("삭제할 칸이 없습니다.");
      return;
    }
    const cell = document.querySelector(`[data-white-id="${id}"] .collect-white-cell`);
    const text = cell?.textContent?.replace(/\u00a0/g, " ").trim() || "";
    if (text && !window.confirm("이 칸을 지울까요?")) return;
    delete diaryWhiteHtmlRef.current[id];
    setDiaryWhiteCellIds((prev) => prev.filter((item) => item !== id));
    window.setTimeout(() => {
      saveDiary(readStackedHtml(diaryRichTextRef.current), voiceText);
    }, 0);
  }

  function handleDiaryRichInput() {
    const editor = diaryRichTextRef.current;
    if (!editor) return;
    tryConsumeDateTimeTrigger(editor);
    const slotId = tryConsumeImageTriggerToSlot(editor);
    if (slotId) {
      enhanceRichInlineImages(editor);
      setDiaryImageSlotId(slotId);
    } else if (!findAwaitingSlotId(editor)) {
      setDiaryImageSlotId(null);
    }
  }

  function handleDiaryRichEditorClick(event: React.MouseEvent<HTMLDivElement>) {
    const editor = diaryRichTextRef.current;
    if (!editor) return;
    handleDiaryRichInput();
    const target = event.target as HTMLElement;
    if (removeClassCellFromEvent(editor, target)) {
      event.preventDefault();
      event.stopPropagation();
      saveDiary(readStackedHtml(editor), voiceText);
      return;
    }
    const handled = handleRichImageSlotPointer(editor, target);
    if (handled) {
      event.preventDefault();
      event.stopPropagation();
      if (!findAwaitingSlotId(editor)) setDiaryImageSlotId(null);
      saveDiary(readStackedHtml(editor), voiceText);
      return;
    }
    if (!target.closest(".rich-inline-img-del, .generalInfoInlineImageRemove, .rich-img-slot-del")) {
      editor.querySelectorAll(".is-image-selected").forEach((node) => node.classList.remove("is-image-selected"));
      const media = target.closest("img, video");
      if (media && editor.contains(media)) {
        if (media.tagName === "IMG") enhanceRichInlineImages(editor);
        const wrap = media.closest(".rich-inline-img-wrap, .generalInfoInlineImageBlock");
        (wrap || media).classList.add("is-image-selected");
      }
    }
    const slot = target.closest?.(".rich-img-slot") as HTMLElement | null;
    if (!slot || !editor.contains(slot) || slot.classList.contains("rich-inline-img-wrap") || slot.querySelector("img")) {
      return;
    }
    const slotId = slot.getAttribute("data-img-slot");
    if (!slotId) return;
    event.preventDefault();
    // 사진찍기 · 사진보관함 · 붙여넣기 중에서 고르는 창을 띄운다
    setDiaryImageSlotId(slotId);
  }

  const [diaryImageSlotId, setDiaryImageSlotId] = useState<string | null>(null);
  const [showDiaryHandwritingModal, setShowDiaryHandwritingModal] = useState(false);
  const [showDiaryNotePicker, setShowDiaryNotePicker] = useState(false);
  const [showDiaryTextToImageModal, setShowDiaryTextToImageModal] = useState(false);
  const [diaryCollectFontSizePx, setDiaryCollectFontSizePx] = useState(15);
  const [diaryLookup, setDiaryLookup] = useState("");
  const [diaryLookupHits, setDiaryLookupHits] = useState<LookupHit[]>([]);
  const [diaryLookupStatus, setDiaryLookupStatus] = useState("");

  async function lookupDiaryEntries() {
    const keyword = diaryLookup.trim();
    if (!keyword) {
      setDiaryLookupHits([]);
      setDiaryLookupStatus("조회할 내용을 입력하세요.");
      return;
    }
    if (!isSupabaseConfigured || !supabase) {
      setDiaryLookupHits([]);
      setDiaryLookupStatus("저장된 일기를 불러올 수 없습니다.");
      return;
    }
    setDiaryLookupStatus("조회 중...");
    const safe = keyword.replace(/[%_,]/g, " ").trim();
    const pattern = `%${safe}%`;
    const { data, error } = await supabase
      .from("diary_entries")
      .select("entry_date, diary_text, voice_text")
      .or(`diary_text.ilike.${pattern},voice_text.ilike.${pattern}`)
      .order("entry_date", { ascending: false })
      .limit(20);
    if (error) {
      setDiaryLookupHits([]);
      setDiaryLookupStatus("조회하지 못했습니다.");
      return;
    }
    const hits = (data || [])
      .map((row) => {
        const date = monthDayFromEntryDate(String(row.entry_date || ""));
        if (!date) return null;
        const text = plainSnippet([row.diary_text, row.voice_text].filter(Boolean).join(" "));
        return {
          id: String(row.entry_date),
          title: `${date.year}.${pad(date.month)}.${pad(date.day)}`,
          snippet: text,
        };
      })
      .filter((hit): hit is LookupHit => Boolean(hit));
    setDiaryLookupHits(hits);
    setDiaryLookupStatus(hits.length ? `${hits.length}건` : "맞는 일기가 없습니다.");
  }

  function handleDiaryRichImagePick(files: FileList | null) {
    const list = Array.from(files || []);
    const slotId = diaryPendingSlotRef.current;
    diaryPendingSlotRef.current = null;
    if (!list.length) return;
    void insertDiaryInlineImages(list, slotId);
  }

  function insertDiaryDataUrl(dataUrl: string) {
    const editor = diaryRichTextRef.current;
    if (!editor || !dataUrl) return;
    editor.focus();
    enhanceRichInlineImages(editor);
    const inserted = insertImagesAtSlotOrCaret(editor, [{ src: dataUrl }]);
    if (inserted) {
      enhanceRichInlineImages(editor);
      saveDiary(readStackedHtml(editor), voiceText);
    }
  }

  /** 도구줄 사진 버튼: 빈 사진 칸이 없으면 커서 위치에 만든다 (s. 입력 없이도 사용 가능) */
  function diarySlotOrGuide() {
    const result = ensureImageSlot(diaryRichTextRef.current);
    if (!result.slotId) {
      setDiaryImageSlotId(null);
      alert(IMAGE_SLOT_GUIDE);
    }
    return result;
  }

  async function handleDiaryCollectPasteImage() {
    const { slotId, created } = diarySlotOrGuide();
    if (!slotId) return;
    const dropCreatedSlot = () => {
      if (created) removeImageSlot(diaryRichTextRef.current, slotId);
    };
    try {
      const files = await readClipboardImageFiles();
      if (!files.length) {
        dropCreatedSlot();
        alert("클립보드에서 이미지를 찾지 못했습니다. 이미지를 복사한 뒤 다시 눌러 주세요.");
        return;
      }
      void insertDiaryInlineImages(files, slotId);
      setDiaryImageSlotId(null);
    } catch {
      dropCreatedSlot();
      alert("클립보드 읽기가 막혀 있습니다. 사진 칸의 붙여넣기 칸에 직접 붙여넣으세요.");
    }
  }

  function handleDiaryCollectFontSizeStep(delta: number) {
    const next = stepCollectFontSize(diaryCollectFontSizePx, delta);
    setDiaryCollectFontSizePx(next);
    handleDiaryRichCommand("fontSizePx", String(next));
  }

  function resizeTextareaToContent(element: HTMLTextAreaElement | null) {
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${Math.max(element.scrollHeight, 180)}px`;
  }

  function resizePhotoBookMemoField(element: HTMLTextAreaElement | null) {
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${Math.max(element.scrollHeight, 200)}px`;
  }

  function updateVisualViewportHeight() {
    const viewportHeight = window.visualViewport?.height || window.innerHeight;
    document.documentElement.style.setProperty("--ios-vvh", `${viewportHeight}px`);
  }

  function keepTextareaAboveKeyboard(element: HTMLTextAreaElement | null) {
    if (!element) return;

    updateVisualViewportHeight();
    document.body.classList.add("ios-keyboard-editing");

    const updateAndReveal = () => {
      updateVisualViewportHeight();
      element.scrollTop = Math.max(element.scrollTop, 0);
      window.scrollTo({ top: Math.max(window.scrollY - 80, 0), behavior: "smooth" });
    };

    requestAnimationFrame(updateAndReveal);
    window.setTimeout(updateAndReveal, 120);
    window.setTimeout(updateAndReveal, 350);
    window.setTimeout(updateAndReveal, 700);
  }

  function stopTextareaKeyboardMode() {
    window.setTimeout(() => {
      const active = document.activeElement;
      if (active?.tagName !== "TEXTAREA" && active?.tagName !== "INPUT") {
        document.body.classList.remove("ios-keyboard-editing");
        document.documentElement.style.removeProperty("--ios-vvh");
      }
    }, 180);
  }

  function focusDiaryTextarea(element: HTMLTextAreaElement) {
    beginDiaryTextUndoSession();
    resizeTextareaToContent(element);
    keepTextareaAboveKeyboard(element);
  }

  function focusInfoTextarea(element: HTMLTextAreaElement) {
    beginInfoTextUndoSession();
    resizeTextareaToContent(element);
    keepTextareaAboveKeyboard(element);
  }

  function expandInfoPhotoNote(element: HTMLTextAreaElement | null) {
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${Math.max(element.scrollHeight, 74)}px`;
  }

  function collapseInfoPhotoNote(element: HTMLTextAreaElement | null) {
    if (!element) return;
    element.style.height = "";
    requestAnimationFrame(() => {
      element.scrollTop = 0;
      element.setSelectionRange(0, 0);
    });
  }


  function handleDiaryTextPaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    requestAnimationFrame(() => saveDiary(event.currentTarget.value, voiceText));
  }

  function handleInfoTextPaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    requestAnimationFrame(() => saveInfo(event.currentTarget.value));
  }

  async function pasteCopiedTextToInfo() {
    try {
      const text = await navigator.clipboard.readText();
      if (!text.trim()) {
        alert("클립보드에 붙일 글이 없습니다.");
        return;
      }
      beginInfoTextUndoSession();
      const nextText = infoText ? `${infoText}\n${text}` : text;
      saveInfo(nextText);
      requestAnimationFrame(() => resizeTextareaToContent(infoTextareaRef.current));
    } catch {
      alert("브라우저에서 클립보드 읽기를 허용하지 않았습니다. 입력칸을 길게 눌러 붙여넣어 주세요.");
    }
  }

  async function loadDiaryEntryFromSupabase(month: number, day: number, year: number = currentYear) {
    if (!isSupabaseConfigured || !supabase) return null;

    const { data, error } = await supabase
      .from("diary_entries")
      .select("diary_text, voice_text, weather, updated_at")
      .eq("entry_date", entryDate(month, day, year))
      .maybeSingle();

    if (error) {
      console.warn("Supabase diary load error:", error.message);
      return { loadFailed: true } as const;
    }

    return data as { diary_text?: string | null; voice_text?: string | null; weather?: any; updated_at?: string | null } | null;
  }

  async function loadInfoEntryFromSupabase(month: number, day: number, year: number = currentYear) {
    if (!isSupabaseConfigured || !supabase) return null;

    const { data, error } = await supabase
      .from("info_entries")
      .select("info_text")
      .eq("entry_date", entryDate(month, day, year))
      .maybeSingle();

    if (error) {
      console.warn("Supabase info load error:", error.message);
      return null;
    }

    return data as { info_text?: string | null } | null;
  }


  function photoItemFromSupabaseRow(row: any, month: number, day: number, year: number = 2026): PhotoItem {
    const storagePath = row.storage_path || "";
    const fallbackName = storagePath.split("/").pop() || "photo.jpg";

    return {
      id: row.id,
      url: row.public_url,
      name: fallbackName,
      tag: tag(month, day),
      extraTag: "",
      memo: normalizeInfoPhotoMemo(row.caption || ""),
      size: "360",
      memoWidth: "360",
      memoHeight: "110",
      storagePath,
      isCalendarPhoto: Boolean(row.is_calendar_photo),
    };
  }

  function deletedPhotoStorageKey(photoType: "diary" | "info", year: number = currentYear) {
    return `iphone-calendar-${year}-deleted-${photoType}-photos`;
  }

  function photoDeleteIdentity(item: PhotoItem | { storagePath?: string; url?: string; name?: string }) {
    return item.storagePath || item.url || item.name || "";
  }

  function getDeletedPhotoIdentities(photoType: "diary" | "info", year: number = currentYear) {
    try {
      const raw = localStorage.getItem(deletedPhotoStorageKey(photoType, year));
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.filter(Boolean).map(String) : [];
    } catch {
      return [];
    }
  }

  function saveDeletedPhotoIdentities(photoType: "diary" | "info", identities: string[], year: number = currentYear) {
    const uniqueIdentities = Array.from(new Set(identities.filter(Boolean)));
    try {
      localStorage.setItem(deletedPhotoStorageKey(photoType, year), JSON.stringify(uniqueIdentities));
    } catch {
      // 삭제 표시 저장 실패 시 화면 상태만 유지합니다.
    }
  }

  function markPhotoAsDeleted(photoType: "diary" | "info", item: PhotoItem, year: number = currentYear) {
    const identity = photoDeleteIdentity(item);
    if (!identity) return;
    saveDeletedPhotoIdentities(photoType, [...getDeletedPhotoIdentities(photoType, year), identity], year);
  }

  function clearDeletedPhotoMarkers(photoType: "diary" | "info", items: PhotoItem[], year: number = currentYear) {
    const identitiesToRestore = new Set(items.map(photoDeleteIdentity).filter(Boolean));
    if (!identitiesToRestore.size) return;
    const remaining = getDeletedPhotoIdentities(photoType, year).filter(identity => !identitiesToRestore.has(identity));
    saveDeletedPhotoIdentities(photoType, remaining, year);
  }

  function isPhotoMarkedDeleted(photoType: "diary" | "info", item: PhotoItem | { storagePath?: string; url?: string; name?: string }, year: number = currentYear) {
    const identity = photoDeleteIdentity(item);
    if (!identity) return false;
    return getDeletedPhotoIdentities(photoType, year).includes(identity);
  }

  async function loadDiaryPhotosFromSupabase(month: number, day: number, year: number = currentYear) {
    if (!isSupabaseConfigured || !supabase) return null;

    const { data, error } = await supabase
      .from("diary_photos")
      .select("id, storage_path, public_url, sort_order, is_calendar_photo")
      .eq("entry_date", entryDate(month, day, year))
      .order("sort_order", { ascending: true })
      .order("created_at", { ascending: true });

    if (error) {
      console.warn("Supabase diary photo load error:", error.message);
      return null;
    }

    return (data || [])
      // sort_order 999 = 본문 사진을 대표로 지정하면서 만든 기록. 갤러리에는 보이지 않게 한다.
      .filter(row => Number(row.sort_order) !== BODY_PHOTO_REP_SORT_ORDER)
      .map(row => photoItemFromSupabaseRow(row, month, day, year))
      .filter(item => !isPhotoMarkedDeleted("diary", item, year));
  }

  async function loadInfoPhotosFromSupabase(month: number, day: number, year: number = currentYear) {
    if (!isSupabaseConfigured || !supabase) return null;

    const { data, error } = await supabase
      .from("info_photos")
      .select("id, storage_path, public_url, caption, sort_order")
      .eq("entry_date", entryDate(month, day, year))
      .order("sort_order", { ascending: true })
      .order("created_at", { ascending: true });

    if (error) {
      console.warn("Supabase info photo load error:", error.message);
      return null;
    }

    return (data || [])
      .map(row => photoItemFromSupabaseRow(row, month, day, year))
      .filter(item => !isPhotoMarkedDeleted("info", item, year));
  }

  async function loadCalendarPhotosFromSupabase() {
    if (!isSupabaseConfigured || !supabase) return;

    const { data, error } = await supabase
      .from("diary_photos")
      .select("entry_date, public_url, storage_path, sort_order")
      .eq("is_calendar_photo", true);

    if (error) {
      console.warn("Supabase calendar photo load error:", error.message);
      return;
    }

    const nextCalendarPhotos: Record<string, string> = {};
    const nextCalendarPhotoIndexes: Record<string, number> = {};

    (data || []).forEach(row => {
      const parts = String(row.entry_date || "").split("-");
      if (parts.length !== 3) return;
      const year = Number(parts[0]);
      const month = Number(parts[1]);
      const day = Number(parts[2]);
      if (isPhotoMarkedDeleted("diary", { storagePath: row.storage_path || "", url: row.public_url || "" }, year)) return;
      const photoKey = key(month, day, year);
      nextCalendarPhotos[photoKey] = row.public_url;
      nextCalendarPhotoIndexes[photoKey] = Number(row.sort_order || 0);
    });

    // Supabase 사용 시 캘린더 대표사진도 서버값을 기준으로 맞춥니다.
    // 예전 localStorage 대표사진이 남아서 기기마다 다르게 보이는 문제를 줄입니다.
    setCalendarPhotos(nextCalendarPhotos);
    setCalendarPhotoIndexes(nextCalendarPhotoIndexes);
    setLocalStorageSafely("iphone-diary-2026-calendar-photos", JSON.stringify(nextCalendarPhotos));
    setLocalStorageSafely("iphone-diary-2026-calendar-photo-indexes", JSON.stringify(nextCalendarPhotoIndexes));
  }

  async function loadCalendarMarksFromSupabase() {
    if (!isSupabaseConfigured || !supabase) return;

    const genAtStart = calendarMarksWriteGenRef.current;

    const { data, error } = await supabase
      .from("calendar_marks")
      .select("id, month, day, mark_type, plus")
      .order("month", { ascending: true })
      .order("day", { ascending: true });

    if (error) {
      console.warn("Supabase calendar mark load error:", error.message);
      return;
    }

    // 불러오는 동안 사용자가 가져오기/저장했으면 서버 결과로 덮지 않음
    if (calendarMarksWriteGenRef.current !== genAtStart) return;

    const nextMarks: Record<string, CalendarMarkItem[]> = {};
    (data || []).forEach((row: any) => {
      let month = Number(row.month);
      let year = 2026;
      if (month > 100) {
        year = Math.floor(month / 100);
        month = month % 100;
      }
      const day = Number(row.day);
      const type = row.mark_type;
      const maxDay = getDaysInMonth(year, month);
      if (day < 1 || day > maxDay) return;
      // 당·休 포함 — 이전에는 C/A/심야/노조만 허용해 가져오기 후 새로고침 시 표시가 사라졌음
      if (!isCalendarMarkType(type)) return;

      const markKey = key(month, day, year);
      nextMarks[markKey] = [
        ...(nextMarks[markKey] || []),
        {
          id: row.id || `${markKey}-${type}-${row.plus ? "plus" : "base"}`,
          type,
          plus: Boolean(row.plus),
        },
      ];
    });

    if (calendarMarksWriteGenRef.current !== genAtStart) return;

    setCalendarMarks(nextMarks);
    localStorage.setItem("iphone-calendar-2026-marks", JSON.stringify(nextMarks));
  }

  function calendarSchedulesSig(count: number, latestUpdatedAt: unknown) {
    const time = typeof latestUpdatedAt === "string" ? Date.parse(latestUpdatedAt) : NaN;
    return `${count}:${Number.isFinite(time) ? time : 0}`;
  }

  /** 서버 일정이 바뀌었는지 가볍게 확인한다(1KB 미만). 실패하면 null. */
  async function probeCalendarSchedulesSig(): Promise<string | null> {
    if (!isSupabaseConfigured || !supabase) return null;
    const { data, count, error } = await supabase
      .from("calendar_schedules")
      .select("updated_at", { count: "exact" })
      .order("updated_at", { ascending: false, nullsFirst: false })
      .limit(1);
    if (error) return null;
    return calendarSchedulesSig(count ?? 0, (data?.[0] as { updated_at?: unknown } | undefined)?.updated_at);
  }

  async function loadCalendarSchedulesFromSupabase() {
    if (!isSupabaseConfigured || !supabase) return null;

    const { data, error } = await supabase
      .from("calendar_schedules")
      .select("*")
      .order("month", { ascending: true })
      .order("day", { ascending: true })
      .order("start_time", { ascending: true });

    if (error) {
      console.warn("Supabase schedule load error:", error.message);
      return null;
    }

    let latestUpdatedAt = "";
    let latestTime = -1;
    (data || []).forEach((row: any) => {
      const time = typeof row.updated_at === "string" ? Date.parse(row.updated_at) : NaN;
      if (Number.isFinite(time) && time > latestTime) {
        latestTime = time;
        latestUpdatedAt = row.updated_at;
      }
    });
    scheduleServerSigRef.current = calendarSchedulesSig((data || []).length, latestUpdatedAt || null);

    const nextSchedules: Record<string, ScheduleItem[]> = {};
    (data || []).forEach((row: any) => {
      const startParts = String(row.start_date || "").split("-");
      let year = 2026;
      let month = Number(row.month);
      let day = Number(row.day);
      if (startParts.length === 3) {
        year = Number(startParts[0]);
        month = Number(startParts[1]);
        day = Number(startParts[2]);
      }
      const maxDay = getDaysInMonth(year, month);
      if (month < 1 || month > 12 || day < 1 || day > maxDay) return;

      const scheduleKey = row.schedule_key || key(month, day, year);
      const color = String(row.color || "yellow") as ScheduleColor;
      const item: ScheduleItem = {
        id: String(row.schedule_id || row.id || `${scheduleKey}-${Date.now()}`),
        title: String(row.title || ""),
        startDate: row.start_date || `${year}-${pad(month)}-${pad(day)}`,
        startTime: row.start_time ?? "",
        endDate: row.end_date || `${year}-${pad(month)}-${pad(day)}`,
        endTime: row.end_time ?? "",
        repeat: row.repeat || "없음",
        remind: row.remind || "",
        ...(typeof row.memo === "string" && row.memo ? { memo: row.memo } : {}),
        ...(normalizeSchedulePhotos(row.photos).length ? { photos: normalizeSchedulePhotos(row.photos) } : {}),
        color: ["yellow", "blue", "red", "green", "lightGreen", "orange", "navy", "purple", "gray", "white"].includes(color) ? color : "yellow",
      };
      nextSchedules[scheduleKey] = [...(nextSchedules[scheduleKey] || []), item];
    });

    return nextSchedules;
  }

  // 서버 일정을 이 기기의 일정과 같게 맞춘다. 새 일정 추가 → 바뀐 일정 수정 → 없어진 일정 삭제 순서이며,
  // 전부 지운 뒤 다시 넣지 않으므로 중간에 실패해도 서버가 빈 상태가 되지 않는다.
  // 저장 요청은 한 번에 하나씩 순서대로 처리한다(동시에 보내면 같은 일정이 두 번 들어갈 수 있음).
  // 성공 시 true, 실패 시 false 반환 — 호출부에서 pending 플래그 처리에 사용
  function saveSchedulesToSupabase(nextSchedules: Record<string, ScheduleItem[]>): Promise<boolean> {
    const run = scheduleSyncChainRef.current.then(() => syncSchedulesOnce(nextSchedules));
    scheduleSyncChainRef.current = run.catch(() => false);
    return run.catch((error) => {
      console.warn("Supabase schedule save error:", error);
      return false;
    });
  }

  async function syncSchedulesOnce(nextSchedules: Record<string, ScheduleItem[]>): Promise<boolean> {
    if (!isSupabaseConfigured || !supabase) return false;

    const rows = Object.entries(nextSchedules).flatMap(([scheduleKey, items]) => {
      const { year, month, day } = parseScheduleKey(scheduleKey);

      return items.map(item => ({
        schedule_id: item.id,
        schedule_key: scheduleKey,
        month,
        day,
        title: item.title,
        entry_date: item.startDate || `${year}-${pad(month)}-${pad(day)}`,
        start_date: item.startDate || `${year}-${pad(month)}-${pad(day)}`,
        start_time: item.startTime || "",
        end_date: item.endDate || item.startDate || `${year}-${pad(month)}-${pad(day)}`,
        end_time: item.endTime || "",
        repeat: item.repeat || "없음",
        color: item.color || "yellow",
        // remind 열은 알림 SQL을 실행한 뒤에만 있으므로, 값이 있을 때만 보낸다.
        ...(item.remind ? { remind: item.remind } : {}),
        // memo·photos 열도 SQL을 실행한 뒤에만 있으므로, 값이 있을 때만 보낸다.
        ...(item.memo ? { memo: item.memo } : {}),
        ...(item.photos?.length ? { photos: item.photos } : {}),
        updated_at: new Date().toISOString(),
      }));
    });

    const { data: remoteRows, error: loadError } = await supabase
      .from("calendar_schedules")
      .select("*");
    if (loadError) {
      console.warn("Supabase schedule load before save error:", loadError.message);
      return false;
    }

    const remoteById = new Map<string, any>();
    const staleIds: string[] = [];
    (remoteRows || []).forEach((row: any) => {
      const scheduleId = row.schedule_id ? String(row.schedule_id) : "";
      // 일정 번호가 없거나 같은 번호가 두 번 있는 행은 정리 대상
      if (!scheduleId || remoteById.has(scheduleId)) staleIds.push(String(row.id));
      else remoteById.set(scheduleId, row);
    });

    const nextIds = new Set(rows.map(row => row.schedule_id));
    remoteById.forEach((row, scheduleId) => {
      if (!nextIds.has(scheduleId)) staleIds.push(String(row.id));
    });

    const toInsert: typeof rows = [];
    const toUpdate: { id: string; row: (typeof rows)[number] }[] = [];
    const compared = ["schedule_key", "title", "start_date", "start_time", "end_date", "end_time", "repeat", "color", "remind"] as const;
    rows.forEach(row => {
      const old = remoteById.get(row.schedule_id);
      if (!old) toInsert.push(row);
      else if (
        compared.some(field => String(old[field] ?? "") !== String(row[field] ?? "")) ||
        String(old.memo ?? "") !== String(row.memo ?? "") ||
        JSON.stringify(old.photos ?? []) !== JSON.stringify(row.photos ?? [])
      ) {
        // 비운 값은 열이 있을 때만 서버에서도 비운다
        toUpdate.push({
          id: String(old.id),
          row: {
            ...row,
            ...(!row.remind && "remind" in old ? { remind: "" } : {}),
            ...(!row.memo && "memo" in old ? { memo: "" } : {}),
            ...(!row.photos && "photos" in old ? { photos: [] } : {}),
          },
        });
      }
    });

    if (toInsert.length) {
      let { error } = await supabase.from("calendar_schedules").insert(toInsert);
      // id 기본값이 없는 DB면 id를 직접 넣어 다시 시도
      if (error && error.code === "23502") {
        ({ error } = await supabase.from("calendar_schedules").insert(toInsert.map(row => ({ ...row, id: crypto.randomUUID() }))));
      }
      if (error) {
        console.warn("Supabase schedule insert error:", error.message);
        return false;
      }
    }

    for (const { id, row } of toUpdate) {
      const { error } = await supabase.from("calendar_schedules").update(row).eq("id", id);
      if (error) {
        console.warn("Supabase schedule update error:", error.message);
        return false;
      }
    }

    for (let index = 0; index < staleIds.length; index += 100) {
      const { error } = await supabase.from("calendar_schedules").delete().in("id", staleIds.slice(index, index + 100));
      if (error) {
        console.warn("Supabase schedule delete error:", error.message);
        return false;
      }
    }

    return true;
  }



  /** 일기 본문 서버 저장: 입력이 멈추면 잠시 뒤 한 번만, 한 번에 하나씩 순서대로 보냅니다. */
  function saveDiaryEntryToSupabase(month: number, day: number, nextDiaryText: string, nextVoiceText: string, year: number = currentYear) {
    const date = entryDate(month, day, year);
    diarySaveQueueRef.current = { date, month, day, year, diaryText: nextDiaryText, voiceText: nextVoiceText };
    if (!isSupabaseConfigured || !supabase) {
      setDiarySaveStatus({ date, state: "local", at: new Date().toISOString() });
      diarySaveQueueRef.current = null;
      return;
    }
    setDiarySaveStatus((prev) => ({ date, state: "pending", at: prev?.date === date ? prev.at : null }));
    if (diarySaveTimerRef.current) window.clearTimeout(diarySaveTimerRef.current);
    diarySaveTimerRef.current = window.setTimeout(() => {
      diarySaveTimerRef.current = null;
      void flushDiarySave();
    }, 700);
  }

  async function flushDiarySave() {
    if (diarySaveTimerRef.current) {
      window.clearTimeout(diarySaveTimerRef.current);
      diarySaveTimerRef.current = null;
    }
    if (diarySaveInFlightRef.current) return;
    const job = diarySaveQueueRef.current;
    if (!job || !isSupabaseConfigured || !supabase) return;
    diarySaveQueueRef.current = null;
    diarySaveInFlightRef.current = true;
    setDiarySaveStatus((prev) => ({ date: job.date, state: "saving", at: prev?.date === job.date ? prev.at : null }));

    const savedAt = new Date().toISOString();
    let ok = false;
    try {
      const error = await upsertEntryByDate("diary_entries", {
        entry_date: job.date,
        diary_text: job.diaryText,
        voice_text: job.voiceText,
        updated_at: savedAt,
      });
      if (error) console.warn("Supabase diary save error:", error.message);
      ok = !error;
    } catch (error) {
      console.warn("Supabase diary save error:", error);
    }
    diarySaveInFlightRef.current = false;

    if (ok) {
      // 기기 저장본이 방금 보낸 내용과 같을 때만 '서버 반영 완료'로 표시합니다.
      const storageName = storageKey("diary", job.month, job.day, job.year);
      const local = readLocalDiaryEntry(storageName);
      if (local && local.diaryText === job.diaryText && local.voiceText === job.voiceText) {
        writeLocalDiaryEntry(storageName, { ...local, pending: false, savedAt });
      }
      if (!diarySaveQueueRef.current) setDiarySaveStatus({ date: job.date, state: "saved", at: savedAt });
    } else {
      if (!diarySaveQueueRef.current) diarySaveQueueRef.current = job;
      setDiarySaveStatus((prev) => ({ date: job.date, state: "error", at: prev?.date === job.date ? prev.at : null }));
      if (diarySaveRetryRef.current) window.clearTimeout(diarySaveRetryRef.current);
      diarySaveRetryRef.current = window.setTimeout(() => {
        diarySaveRetryRef.current = null;
        void flushDiarySave();
      }, 5000);
      return;
    }

    if (diarySaveQueueRef.current) void flushDiarySave();
  }

  function readLocalDiaryEntry(storageName: string): LocalDiaryEntry | null {
    try {
      const raw = localStorage.getItem(storageName);
      if (!raw) return null;
      const data = JSON.parse(raw);
      return {
        diaryText: String(data?.diaryText || ""),
        voiceText: String(data?.voiceText || ""),
        pending: Boolean(data?.pending),
        savedAt: typeof data?.savedAt === "string" ? data.savedAt : null,
      };
    } catch {
      return null;
    }
  }

  function writeLocalDiaryEntry(storageName: string, entry: LocalDiaryEntry) {
    try {
      localStorage.setItem(storageName, JSON.stringify(entry));
    } catch {
      // 기기 저장 공간이 부족해도 서버 저장은 계속 진행합니다.
    }
  }

  function saveInfoEntryToSupabase(month: number, day: number, nextInfoText: string, year: number = currentYear) {
    if (!isSupabaseConfigured || !supabase) return;

    void upsertEntryByDate("info_entries", {
      entry_date: entryDate(month, day, year),
      info_text: nextInfoText,
      updated_at: new Date().toISOString(),
    }).then((error) => {
      if (error) console.warn("Supabase info save error:", error.message);
    });
  }

  function saveInfoTextCards(month: number, day: number, nextCards: InfoTextCard[], year: number = currentYear) {
    const cardKey = key(month, day, year);
    setInfoTextCards(previousCards => ({ ...previousCards, [cardKey]: nextCards }));
    localStorage.setItem(storageKey("infoTextCards", month, day, year), JSON.stringify(nextCards));
    
    // Optimistically update allInstaCards to instantly reflect edits/saves in the sidebar index
    setAllInstaCards(prevAllCards => {
      const dateStr = entryDate(month, day, year);
      const nextCardIds = nextCards.map(c => c.id);
      
      const filteredPrev = prevAllCards.filter(c => {
        if (c.entryDate === dateStr) {
          return nextCardIds.includes(c.id);
        }
        return true;
      });
      
      const newParsedCards = nextCards.map(c => 
        parseInstaCardContent(c.content, c.id, dateStr, c.createdAt || new Date().toISOString())
      );
      
      const result = [...filteredPrev];
      newParsedCards.forEach(nc => {
        const idx = result.findIndex(c => c.id === nc.id);
        if (idx > -1) {
          result[idx] = nc;
        } else {
          result.push(nc);
        }
      });
      
      return result;
    });

    void saveInfoTextCardsToSupabase(month, day, nextCards, year);
  }

  async function loadInfoTextCardsFromSupabase(month: number, day: number, year: number = currentYear) {
    if (!isSupabaseConfigured || !supabase) return null;

    const { data, error } = await supabase
      .from("info_text_cards")
      .select("card_id, content, created_at, sort_order")
      .eq("entry_date", entryDate(month, day, year))
      .order("sort_order", { ascending: true })
      .order("created_at", { ascending: true });

    if (error) {
      console.warn("Supabase info text card load error:", error.message);
      return null;
    }

    return (data || []).map((row: any) => ({
      id: String(row.card_id || row.id || `${Date.now()}`),
      content: String(row.content || ""),
      createdAt: row.created_at || new Date().toISOString(),
    })) as InfoTextCard[];
  }

  async function saveInfoTextCardsToSupabase(month: number, day: number, nextCards: InfoTextCard[], year: number = currentYear) {
    if (!isSupabaseConfigured || !supabase) return;

    const targetDate = entryDate(month, day, year);
    const { error: deleteError } = await supabase.from("info_text_cards").delete().eq("entry_date", targetDate);
    if (deleteError) {
      console.warn("Supabase info text card clear error:", deleteError.message);
      return;
    }

    if (!nextCards.length) return;

    const rows = nextCards.map((card, index) => ({
      entry_date: targetDate,
      month,
      day,
      card_id: card.id,
      content: card.content,
      sort_order: index,
      updated_at: new Date().toISOString(),
    }));

    const { error: insertError } = await supabase.from("info_text_cards").insert(rows);
    if (insertError) console.warn("Supabase info text card save error:", insertError.message);
  }

  async function getInfoTextCardContent() {
    const selectedText = (() => {
      const textarea = infoTextareaRef.current;
      if (!textarea) return "";
      const start = textarea.selectionStart;
      const end = textarea.selectionEnd;
      if (start === end) return "";
      return textarea.value.slice(start, end).trim();
    })();

    if (selectedText) return selectedText;

    try {
      const clipboardText = await navigator.clipboard.readText();
      if (clipboardText.trim()) return clipboardText.trim();
    } catch {
      // 아이폰/Safari에서 클립보드 권한이 막힌 경우 직접 입력으로 진행
    }

    const manualText = window.prompt("글 카드에 추가할 내용을 붙여넣으세요.");
    if (manualText?.trim()) return manualText.trim();

    return "";
  }

  async function addInfoTextCardFromBody() {
    const content = await getInfoTextCardContent();

    if (!content) {
      alert("글 카드에 저장할 내용이 없습니다. 글을 복사한 뒤 다시 눌러 주세요.");
      return;
    }

    const cardKey = key(currentMonth, currentDay);
    const previousCards = infoTextCards[cardKey] || [];

    registerUndo({
      label: "정보보관소 글 카드 추가",
      target: "infoTextCards",
      month: currentMonth,
      day: currentDay,
      previousData: JSON.stringify(previousCards),
    });

    if (previousCards.length === 0) {
      const nextCard: InfoTextCard = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        content,
        createdAt: new Date().toISOString(),
      };

      saveInfoTextCards(currentMonth, currentDay, [nextCard]);
      alert("복사글 카드를 저장했습니다.");
      return;
    }

    const lastIndex = previousCards.length - 1;
    const nextCards = previousCards.map((card, index) =>
      index === lastIndex
        ? { ...card, content: `${card.content.trim()}\n\n${content}`.trim() }
        : card
    );

    saveInfoTextCards(currentMonth, currentDay, nextCards);
    alert("기존 글 카드에 복사글을 추가했습니다.");
  }

  function editInfoTextCard(cardIndex: number) {
    const cardKey = key(currentMonth, currentDay, currentYear);
    const previousCards = infoTextCards[cardKey] || [];
    const targetCard = previousCards[cardIndex];

    if (!targetCard) return;

    setEditingInfoTextCard({
      index: cardIndex,
      content: targetCard.content,
    });
  }

  function saveEditingInfoTextCard() {
    if (!editingInfoTextCard) return;

    const cardKey = key(currentMonth, currentDay, currentYear);
    const previousCards = infoTextCards[cardKey] || [];
    const targetCard = previousCards[editingInfoTextCard.index];

    if (!targetCard) {
      setEditingInfoTextCard(null);
      return;
    }

    const trimmedContent = editingInfoTextCard.content.trim();
    if (!trimmedContent) {
      alert("글 카드 내용은 비워둘 수 없습니다.");
      return;
    }

    registerUndo({
      label: "정보보관소 글 카드 수정",
      target: "infoTextCards",
      year: currentYear,
      month: currentMonth,
      day: currentDay,
      previousData: JSON.stringify(previousCards),
    });

    const nextCards = previousCards.map((card, index) =>
      index === editingInfoTextCard.index
        ? { ...card, content: trimmedContent }
        : card
    );

    saveInfoTextCards(currentMonth, currentDay, nextCards, currentYear);
    setEditingInfoTextCard(null);
  }

  function deleteInfoTextCard(cardIndex: number) {
    const cardKey = key(currentMonth, currentDay, currentYear);
    const previousCards = infoTextCards[cardKey] || [];
    if (!previousCards[cardIndex]) return;
    if (!window.confirm("이 글 카드를 삭제할까요?")) return;

    registerUndo({
      label: "정보보관소 글 카드 삭제",
      target: "infoTextCards",
      year: currentYear,
      month: currentMonth,
      day: currentDay,
      previousData: JSON.stringify(previousCards),
    });

    const nextCards = previousCards.filter((_, index) => index !== cardIndex);
    saveInfoTextCards(currentMonth, currentDay, nextCards, currentYear);
  }

  function saveWeatherToSupabase(month: number, day: number, weatherData: Record<string, string>, year: number = currentYear) {
    if (!isSupabaseConfigured || !supabase) return;

    void upsertEntryByDate("diary_entries", {
      entry_date: entryDate(month, day, year),
      weather: weatherData,
    }).then((error) => {
      if (error) console.warn("Supabase weather save error:", error.message);
    });
  }
  async function searchDiaryAndInfo() {
    const keyword = searchKeyword.trim();

    if (!keyword) {
      setSearchResults([]);
      setSearchStatus("검색어를 입력하세요.");
      return;
    }

    setSearchStatus("검색 중...");
    const q = keyword.toLowerCase();
    const pattern = `%${keyword}%`;
    const nextResults: SearchResult[] = [];

    const dateFromIndexValue = (value: string) => {
      const match = String(value || "").match(/(\d{4})[-.](\d{1,2})[-.](\d{1,2})/);
      if (!match) {
        return { year: currentYear, month: currentMonth, day: currentDay, entryDate: entryDate(currentMonth, currentDay, currentYear) };
      }
      const year = Number(match[1]);
      const month = Number(match[2]);
      const day = Number(match[3]);
      return { year, month, day, entryDate: entryDate(month, day, year) };
    };

    const pushIndex = (item: {
      id?: string;
      title?: string;
      category?: string;
      tags?: string[];
      createdAt?: string;
      dateKey?: string;
      createdAtLabel?: string;
      source?: string;
      sourceLabel?: string;
      detailUrl?: string;
      localNumericId?: number;
      text?: string;
      summary?: string;
      keywords?: string[];
      primaryCategory?: string;
      secondaryCategory?: string;
    }) => {
      const blob = [
        item.title,
        item.category,
        item.primaryCategory,
        item.secondaryCategory,
        item.source,
        item.sourceLabel,
        item.summary,
        item.text,
        item.createdAtLabel,
        ...(item.tags || []),
        ...(item.keywords || []),
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      if (!blob.includes(q)) return;
      const date = dateFromIndexValue(item.dateKey || item.createdAt || item.createdAtLabel || "");
      const sourceLabel = item.sourceLabel || item.source || "정보인덱스";
      nextResults.push({
        type: "index",
        entryDate: date.entryDate,
        year: date.year,
        month: date.month,
        day: date.day,
        text: `정보인덱스 · ${item.title || "제목 없음"}${item.category || item.primaryCategory ? ` / ${item.category || item.primaryCategory}` : ""} · ${sourceLabel}`,
        itemId: item.id ? String(item.id) : undefined,
        localNumericId: item.localNumericId,
        detailUrl: item.detailUrl,
      });
    };

    infoState.generalInfoItems.forEach((item) => {
      pushIndex({
        id: `local:${item.id}`,
        title: item.title,
        primaryCategory: item.primaryCategory,
        secondaryCategory: item.secondaryCategory,
        keywords: item.keywords,
        text: item.text,
        summary: item.summary,
        createdAt: item.createdAt,
        source: "local",
        sourceLabel: "일반정보수집",
        localNumericId: item.id,
      });
    });

    readAppFileIndexArchive().forEach((entry) => {
      if (infoState.generalInfoItems.some((item) => item.id === entry.id)) return;
      pushIndex({
        id: `local-removed:${entry.id}`,
        title: entry.title,
        primaryCategory: entry.primaryCategory,
        secondaryCategory: entry.secondaryCategory,
        keywords: entry.keywords,
        createdAt: entry.createdAt,
        source: "local",
        sourceLabel: "일반정보수집 · 앱에서 삭제됨",
      });
    });

    try {
      const rawManual = localStorage.getItem("travel-diary-info-index-manual-v1");
      const parsedManual = rawManual ? JSON.parse(rawManual) : [];
      if (Array.isArray(parsedManual)) parsedManual.forEach((item) => pushIndex(item));
    } catch {
      /* ignore */
    }
    try {
      const rawIfl = localStorage.getItem("travel-diary-ifl-index-v1");
      const parsedIfl = rawIfl ? JSON.parse(rawIfl) : [];
      if (Array.isArray(parsedIfl)) parsedIfl.forEach((item) => pushIndex(item));
    } catch {
      /* ignore */
    }

    const iflToken = typeof window !== "undefined" ? localStorage.getItem("travel-diary-ifl-api-token") || "" : "";
    const indexFetch = fetch("/api/info-index", {
      cache: "no-store",
      headers: iflToken ? { "x-ifl-token": iflToken } : undefined,
    })
      .then((response) => response.json())
      .catch(() => ({ items: [] }));

    if (isSupabaseConfigured && supabase) {
      const [diaryRes, infoCardsRes, infoMemoRes, indexPayload] = await Promise.all([
        supabase
          .from("diary_entries")
          .select("entry_date, diary_text, voice_text")
          .or(`diary_text.ilike.${pattern},voice_text.ilike.${pattern}`)
          .order("entry_date", { ascending: true }),
        supabase
          .from("info_text_cards")
          .select("entry_date, content")
          .ilike("content", pattern)
          .order("entry_date", { ascending: true }),
        supabase
          .from("info_photos")
          .select("entry_date, caption")
          .ilike("caption", pattern)
          .order("entry_date", { ascending: true }),
        indexFetch,
      ]);

      const errors = [diaryRes.error, infoCardsRes.error, infoMemoRes.error].filter(Boolean);
      if (errors.length) {
        console.warn("Supabase search error:", errors.map((error) => error?.message).join(" / "));
      }

      (diaryRes.data || []).forEach((row: any) => {
        const date = monthDayFromEntryDate(row.entry_date);
        if (!date) return;
        const text = [row.diary_text, row.voice_text].filter(Boolean).join(" / ");
        nextResults.push({
          type: "diary",
          entryDate: row.entry_date,
          year: date.year,
          month: date.month,
          day: date.day,
          text: text || "일기장 검색 결과",
        });
      });

      (infoCardsRes.data || []).forEach((row: any) => {
        const date = monthDayFromEntryDate(row.entry_date);
        if (!date) return;
        let cardText = row.content || "";
        if (cardText.startsWith("{")) {
          try {
            const parsed = JSON.parse(cardText);
            cardText = `[인스타 정보 - ${parsed.category}] #${parsed.keyword} / ${parsed.originalText}`;
          } catch {
            /* keep */
          }
        }
        nextResults.push({
          type: "info",
          entryDate: row.entry_date,
          year: date.year,
          month: date.month,
          day: date.day,
          text: cardText || "인스타 주요 정보 검색 결과",
        });
      });

      (infoMemoRes.data || []).forEach((row: any) => {
        const date = monthDayFromEntryDate(row.entry_date);
        if (!date) return;
        let captionText = row.caption || "";
        if (captionText.startsWith("{")) {
          try {
            const parsed = JSON.parse(captionText);
            captionText = `[포토북] #${parsed.keyword} / ${parsed.memo}`;
          } catch {
            /* keep */
          }
        }
        nextResults.push({
          type: "info",
          entryDate: row.entry_date,
          year: date.year,
          month: date.month,
          day: date.day,
          text: captionText || "포토북 사진 메모 검색 결과",
        });
      });

      const remoteItems = Array.isArray(indexPayload?.items) ? indexPayload.items : [];
      remoteItems.forEach((item: any) => pushIndex(item));
    } else {
      const indexPayload = await indexFetch;
      const remoteItems = Array.isArray(indexPayload?.items) ? indexPayload.items : [];
      remoteItems.forEach((item: any) => pushIndex(item));
    }

    Object.entries(schedules).forEach(([scheduleKey, items]) => {
      const { year, month, day } = parseScheduleKey(scheduleKey);
      if (!month || !day) return;

      items.forEach((item) => {
        const scheduleText = `${item.startTime ? `${item.startTime} ` : ""}${item.title}`;
        const searchText = [scheduleText, item.repeat, item.endDate].filter(Boolean).join(" / ");
        if (!searchText.toLowerCase().includes(q)) return;

        nextResults.push({
          type: "diary",
          entryDate: entryDate(month, day, year),
          year,
          month,
          day,
          text: `캘린더 일정 · ${scheduleText}`,
        });
      });
    });

    googleSchedules.forEach((item) => {
      const googleText = [item.title, item.start, item.end, item.allDay ? "종일" : ""].filter(Boolean).join(" / ");
      if (!googleText.toLowerCase().includes(q)) return;

      nextResults.push({
        type: "diary",
        entryDate: entryDate(currentMonth, currentDay, currentYear),
        year: currentYear,
        month: currentMonth,
        day: currentDay,
        text: `구글 일정 · ${item.allDay ? "종일" : item.start || "시간 없음"} ${item.title}`,
      });
    });

    const unique = new Map<string, SearchResult>();
    nextResults.forEach((result) => {
      const uniqueKey = `${result.type}-${result.itemId || result.localNumericId || result.entryDate}-${result.text.slice(0, 40)}`;
      if (!unique.has(uniqueKey)) unique.set(uniqueKey, result);
    });

    const results = Array.from(unique.values()).slice(0, 40);
    setSearchResults(results);
    setSearchStatus(results.length ? `${results.length}개 검색 결과` : "검색 결과가 없습니다.");
  }

  async function loadGoogleSchedulesForDay(month: number, day: number, year: number = currentYear) {
    setGoogleScheduleStatus("구글 일정 조회 중");
    setGoogleSchedules([]);

    try {
      const response = await fetch(`/api/google-calendar?date=${entryDate(month, day, year)}`, { cache: "no-store" });
      const data = await response.json();

      if (!response.ok || !data.ok) {
        throw new Error(data.message || "google calendar error");
      }

      const items = Array.isArray(data.items) ? data.items : [];
      setGoogleSchedules(items);
      setGoogleScheduleStatus(items.length ? `${items.length}개 일정` : "구글 일정 없음");
    } catch (error) {
      console.warn("Google calendar load error:", error instanceof Error ? error.message : error);
      setGoogleSchedules([]);
      setGoogleScheduleStatus("구글 일정 연결 필요");
    }
  }


  useEffect(() => {
    setActivePreviewPhotoUrl(null);
  }, [activeItem]);

  useEffect(() => {
    let localSchedules: Record<string, ScheduleItem[]> = {};

    try {
      const rawCalendar = localStorage.getItem("iphone-diary-2026-calendar-photos");
      if (rawCalendar) setCalendarPhotos(JSON.parse(rawCalendar));
      const rawCalendarIndexes = localStorage.getItem("iphone-diary-2026-calendar-photo-indexes");
      if (rawCalendarIndexes) setCalendarPhotoIndexes(JSON.parse(rawCalendarIndexes));
      const rawSchedules = localStorage.getItem("iphone-calendar-2026-schedules");
      if (rawSchedules) {
        localSchedules = JSON.parse(rawSchedules);
        setSchedules(localSchedules);
      }
      const rawRedDates = localStorage.getItem("iphone-calendar-2026-red-dates");
      if (rawRedDates) setRedDates(JSON.parse(rawRedDates));
      const rawMarks = localStorage.getItem("iphone-calendar-2026-marks");
      if (rawMarks) setCalendarMarks(JSON.parse(rawMarks));
    } catch {
      setCalendarPhotos({});
    }

    try {
      const rawApiKey = localStorage.getItem("gemini_api_key");
      if (rawApiKey) setGeminiApiKey(rawApiKey);
    } catch (e) {}

    void loadCalendarPhotosFromSupabase();
    void loadCalendarMarksFromSupabase();

    const pendingSave = localStorage.getItem("iphone-calendar-schedule-pending") === "true";

    if (pendingSave && Object.keys(localSchedules).length > 0) {
      // 이전 저장 실패 → 로컬 데이터를 Supabase에 재업로드
      void saveSchedulesToSupabase(localSchedules).then((success) => {
        if (success) {
          localStorage.setItem("iphone-calendar-schedule-pending", "false");
          localStorage.setItem("iphone-calendar-schedule-saved-at", String(Date.now()));
        }
      });
    } else {
      const genAtStart = scheduleSaveGenRef.current;
      void loadCalendarSchedulesFromSupabase().then(remoteSchedules => {
        if (!remoteSchedules) return; // 네트워크 오류 → 로컬 유지
        // 조회하는 동안 이 기기에서 저장했다면 오래된 서버 목록이므로 버린다
        if (scheduleSaveGenRef.current !== genAtStart) return;

        if (Object.keys(remoteSchedules).length > 0) {
          // Supabase에 데이터 있음 → 다른 기기의 최신 상태로 로컬 업데이트
          setSchedules(remoteSchedules);
          localStorage.setItem("iphone-calendar-2026-schedules", JSON.stringify(remoteSchedules));
          return;
        }

        // Supabase가 비어있음 = 다른 기기에서 전부 삭제 → 로컬도 비워야 함
        setSchedules({});
        localStorage.setItem("iphone-calendar-2026-schedules", "{}");
      });
    }

    // 탭/창이 다시 활성화될 때 Supabase에서 최신 일정 재조회
    // → 다른 기기(PC)  에서 추가/삭제한 내용이 반영됨
    function syncSchedulesFromSupabase() {
      // pending=true면 로컬 저장 진행 중 → 폴링 스킵
      if (localStorage.getItem("iphone-calendar-schedule-pending") === "true") return;
      // 저장 완료 후 35초 이내면 스킵 → 저장 직후 Supabase 덮어씌움 방지
      const savedAt = Number(localStorage.getItem("iphone-calendar-schedule-saved-at") || "0");
      if (Date.now() - savedAt < 35000) return;

      const genAtStart = scheduleSaveGenRef.current;
      // 30초마다 전체(약 17KB)를 받던 것을, 개수·수정 시각만 먼저 확인하고 바뀌었을 때만 전체를 받도록 바꿈(Supabase 전송량 절약)
      void probeCalendarSchedulesSig().then(sig => {
        if (sig && scheduleServerSigRef.current && sig === scheduleServerSigRef.current) return null;
        if (scheduleSaveGenRef.current !== genAtStart) return null;
        return loadCalendarSchedulesFromSupabase();
      }).then(remoteSchedules => {
        if (!remoteSchedules) return; // 바뀐 것 없음 또는 네트워크 오류 → 로컬 유지
        // 조회하는 동안 이 기기에서 저장했다면 오래된 서버 목록이므로 버린다(연속 입력 중 방금 입력한 일정이 사라지는 문제)
        if (scheduleSaveGenRef.current !== genAtStart) return;
        if (localStorage.getItem("iphone-calendar-schedule-pending") === "true") return;
        if (Object.keys(remoteSchedules).length === 0) {
          // Supabase가 비어있음 = 다른 기기에서 전부 삭제 → 로컬도 비워야 함
          setSchedules({});
          localStorage.setItem("iphone-calendar-2026-schedules", "{}");
          return;
        }
        setSchedules(remoteSchedules);
        localStorage.setItem("iphone-calendar-2026-schedules", JSON.stringify(remoteSchedules));
      });
    }

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") syncSchedulesFromSupabase();
    };
    const handleFocus = () => syncSchedulesFromSupabase();

    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("focus", handleFocus);

    // 30초 주기 자동 폴링 — PC/아이폰 간 실시간에 가까운 동기화
    const pollingInterval = setInterval(() => {
      if (document.visibilityState === "visible") {
        syncSchedulesFromSupabase();
      }
    }, 30000);

    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("focus", handleFocus);
      clearInterval(pollingInterval);
    };
  }, []);

  useEffect(() => {
    localStorage.setItem("gemini_api_key", geminiApiKey);
  }, [geminiApiKey]);

  useEffect(() => {
    if (view !== "diary") return;

    let isActive = true;
    const photoKey = key(currentMonth, currentDay, currentYear);
    const dateToken = entryDate(currentMonth, currentDay, currentYear);

    // 날짜가 바뀌면 이전 날짜 본문을 에디터에 남기지 않습니다.
    // 이 날짜 로드가 끝나기 전에는 saveDiary가 오늘 날짜로 저장하지 않습니다.
    publishDiaryEditorContent(dateToken, "", false);

    // Supabase가 설정된 상태에서는 서버 데이터를 우선합니다.
    // 예전 localStorage 데이터가 기기마다 달라서 아이폰/PC가 다르게 보이는 문제를 방지합니다.
    if (isSupabaseConfigured && supabase) {
      setDiaryText("");
      setVoiceText("");
      setPhotos(prev => ({ ...prev, [photoKey]: [] }));
    } else {
      try {
        const raw = localStorage.getItem(storageKey("diary", currentMonth, currentDay, currentYear));
        const data = raw ? JSON.parse(raw) : {};
        setDiaryText(data.diaryText || "");
        setVoiceText(data.voiceText || "");
        publishDiaryEditorContent(dateToken, data.diaryText || "", true);

        const rawPhotos = localStorage.getItem(storageKey("photos", currentMonth, currentDay, currentYear));
        const items = rawPhotos ? JSON.parse(rawPhotos) : [];
        setPhotos(prev => ({ ...prev, [photoKey]: items }));

        const rawWeather = localStorage.getItem(weatherStorageKey(currentMonth, currentDay, currentYear));
        if (rawWeather) {
          const cachedWeather = JSON.parse(rawWeather);
          if (isWeatherForSelectedDate(cachedWeather, currentMonth, currentDay, currentYear)) {
            setWeather(cachedWeather.weather || "확인 필요");
            setTemp(cachedWeather.temperature || "-");
            setWeatherTime(cachedWeather.observedAt || "-");
            setWeatherSource(cachedWeather.source || "기상청");
          } else {
            localStorage.removeItem(weatherStorageKey(currentMonth, currentDay, currentYear));
            setWeather("해당일 날씨 조회 필요");
            setTemp("-");
            setWeatherTime("-");
            setWeatherSource("기상청");
          }
        }
      } catch {
        setDiaryText("");
        setVoiceText("");
        publishDiaryEditorContent(dateToken, "", true);
      }
    }

    const diaryStorageName = storageKey("diary", currentMonth, currentDay, currentYear);
    if (!isSupabaseConfigured || !supabase) {
      const local = readLocalDiaryEntry(diaryStorageName);
      setDiarySaveStatus(local?.savedAt ? { date: dateToken, state: "local", at: local.savedAt } : null);
    } else {
      setDiarySaveStatus(null);
    }

    loadDiaryEntryFromSupabase(currentMonth, currentDay, currentYear).then(remoteResult => {
      if (!isActive) return;
      if (!isSupabaseConfigured || !supabase) return;
      const remoteLoadFailed = Boolean(remoteResult && "loadFailed" in remoteResult);
      const remoteData = remoteResult && !("loadFailed" in remoteResult) ? remoteResult : null;

      const local = readLocalDiaryEntry(diaryStorageName);
      const queued = diarySaveQueueRef.current?.date === dateToken ? diarySaveQueueRef.current : null;

      // 불러오는 동안 입력한 내용은 저장이 막혀 있었으므로, 서버 내용 뒤에 이어 붙여 지우지 않고 저장합니다.
      const editorNow = diaryRichTextRef.current;
      const typedDuringLoad =
        editorNow && diaryBoundDateRef.current === dateToken && !diaryContentReadyRef.current ? readStackedHtml(editorNow) : "";
      const hasTypedDuringLoad =
        /<img/i.test(typedDuringLoad) || typedDuringLoad.replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ").trim().length > 0;

      if (hasTypedDuringLoad) {
        const baseDiary = (remoteLoadFailed ? local?.diaryText : remoteData?.diary_text) || "";
        const baseVoice = (remoteLoadFailed ? local?.voiceText : remoteData?.voice_text) || "";
        const mergedDiary = baseDiary ? `${baseDiary}<br>${typedDuringLoad}` : typedDuringLoad;
        setDiaryText(mergedDiary);
        setVoiceText(baseVoice);
        publishDiaryEditorContent(dateToken, mergedDiary, true);
        writeLocalDiaryEntry(diaryStorageName, { diaryText: mergedDiary, voiceText: baseVoice, pending: true, savedAt: local?.savedAt ?? null });
        saveDiaryEntryToSupabase(currentMonth, currentDay, mergedDiary, baseVoice, currentYear);
      } else if (queued || local?.pending) {
        // 아직 서버에 반영되지 않은 최신 내용이 있으면 그것을 보여 주고 다시 저장합니다.
        const nextDiary = queued ? queued.diaryText : local!.diaryText;
        const nextVoice = queued ? queued.voiceText : local!.voiceText;
        setDiaryText(nextDiary);
        setVoiceText(nextVoice);
        publishDiaryEditorContent(dateToken, nextDiary, true);
        if (!queued) saveDiaryEntryToSupabase(currentMonth, currentDay, nextDiary, nextVoice, currentYear);
        else void flushDiarySave();
      } else if (remoteLoadFailed) {
        // 서버를 못 읽었을 때 빈 내용으로 덮어쓰지 않고 기기 저장본을 보여 줍니다.
        const nextDiary = local?.diaryText || "";
        const nextVoice = local?.voiceText || "";
        setDiaryText(nextDiary);
        setVoiceText(nextVoice);
        publishDiaryEditorContent(dateToken, nextDiary, true);
        setDiarySaveStatus({ date: dateToken, state: "loadError", at: local?.savedAt ?? null });
        return;
      } else {
        const remoteDiaryText = remoteData?.diary_text || "";
        const remoteVoiceText = remoteData?.voice_text || "";
        const remoteSavedAt = remoteData?.updated_at || null;
        setDiaryText(remoteDiaryText);
        setVoiceText(remoteVoiceText);
        publishDiaryEditorContent(dateToken, remoteDiaryText, true);
        writeLocalDiaryEntry(diaryStorageName, {
          diaryText: remoteDiaryText,
          voiceText: remoteVoiceText,
          pending: false,
          savedAt: remoteSavedAt,
        });
        setDiarySaveStatus(remoteData && (remoteDiaryText || remoteVoiceText) ? { date: dateToken, state: "saved", at: remoteSavedAt } : null);
      }
      if (!remoteData) return;

      const remoteWeather = remoteData?.weather;
      if (remoteWeather && typeof remoteWeather === "object") {
        if (isWeatherForSelectedDate(remoteWeather, currentMonth, currentDay, currentYear)) {
          setWeather(remoteWeather.weather || "확인 필요");
          setTemp(remoteWeather.temperature || "-");
          setWeatherTime(remoteWeather.observedAt || "-");
          setWeatherSource(remoteWeather.source || "기상청");
          localStorage.setItem(weatherStorageKey(currentMonth, currentDay, currentYear), JSON.stringify(remoteWeather));
        } else {
          setWeather("해당일 날씨 조회 필요");
          setTemp("-");
          setWeatherTime("-");
          setWeatherSource("기상청");
        }
      }
    });

    loadDiaryPhotosFromSupabase(currentMonth, currentDay, currentYear).then(remoteItems => {
      if (!isActive || !remoteItems) return;

      setPhotos(prev => ({ ...prev, [photoKey]: remoteItems }));
      setLocalStorageSafely(storageKey("photos", currentMonth, currentDay, currentYear), JSON.stringify(remoteItems));

      const calendarIndex = remoteItems.findIndex(item => item.isCalendarPhoto);
      if (calendarIndex >= 0) {
        const nextCalendarPhotos = { ...calendarPhotos, [photoKey]: remoteItems[calendarIndex].url };
        const nextCalendarPhotoIndexes = { ...calendarPhotoIndexes, [photoKey]: calendarIndex };
        setCalendarPhotos(nextCalendarPhotos);
        setCalendarPhotoIndexes(nextCalendarPhotoIndexes);
        setLocalStorageSafely("iphone-diary-2026-calendar-photos", JSON.stringify(nextCalendarPhotos));
        setLocalStorageSafely("iphone-diary-2026-calendar-photo-indexes", JSON.stringify(nextCalendarPhotoIndexes));
      } else if (isSupabaseConfigured && supabase) {
        const nextCalendarPhotos = { ...calendarPhotos };
        const nextCalendarPhotoIndexes = { ...calendarPhotoIndexes };
        delete nextCalendarPhotos[photoKey];
        delete nextCalendarPhotoIndexes[photoKey];
        setCalendarPhotos(nextCalendarPhotos);
        setCalendarPhotoIndexes(nextCalendarPhotoIndexes);
        setLocalStorageSafely("iphone-diary-2026-calendar-photos", JSON.stringify(nextCalendarPhotos));
        setLocalStorageSafely("iphone-diary-2026-calendar-photo-indexes", JSON.stringify(nextCalendarPhotoIndexes));
      }
    });

    fetchWeatherFromKma();
    void loadGoogleSchedulesForDay(currentMonth, currentDay, currentYear);

    return () => {
      isActive = false;
    };
  }, [view, currentMonth, currentDay, currentYear]);

  useEffect(() => {
    // Supabase에서 먼저 불러오고, 실패하면 localStorage fallback
    loadRedDatesFromSupabase(currentYear)
      .then(remote => {
        if (remote && Object.keys(remote).length > 0) {
          setRedDates(remote);
          // 로컬스토리지도 최신으로 갱신
          localStorage.setItem(`iphone-calendar-${currentYear}-red-dates`, JSON.stringify(remote));
        } else {
          // Supabase에 데이터 없으면 로컬스토리지 확인 후 Supabase 업로드
          try {
            const rawRedDates = localStorage.getItem(`iphone-calendar-${currentYear}-red-dates`);
            if (rawRedDates) {
              const local = JSON.parse(rawRedDates) as Record<number, number[]>;
              setRedDates(local);
              // 로컬에 데이터가 있으면 Supabase에도 올림
              Object.entries(local).forEach(([month, days]) => {
                void saveRedDateToSupabase(currentYear, Number(month), days);
              });
            } else {
              setRedDates({});
            }
          } catch {
            setRedDates({});
          }
        }
      })
      .catch(() => {
        // 네트워크 오류 시 localStorage fallback
        try {
          const rawRedDates = localStorage.getItem(`iphone-calendar-${currentYear}-red-dates`);
          if (rawRedDates) setRedDates(JSON.parse(rawRedDates));
          else setRedDates({});
        } catch {
          setRedDates({});
        }
      });
  }, [currentYear]);


  useEffect(() => {
    let isActive = true;
    setInformationItemsStatus("정보함 동기화 중...");
    loadInformationEntriesForMonth(currentYear, currentMonth)
      .then(items => {
        if (!isActive) return;
        setInformationItems(items);
        setInformationItemsStatus(items.length ? `${items.length}개의 정보함 항목 표시 중` : "이번 달 정보함 항목이 없습니다.");
      })
      .catch(() => {
        if (!isActive) return;
        setInformationItems([]);
        setInformationItemsStatus("⚠️ 정보함 항목을 불러오지 못했습니다. 잠시 뒤 다시 열어 주세요.");
      });
    return () => {
      isActive = false;
    };
  }, [currentYear, currentMonth]);


  useEffect(() => {
    if (view !== "info") return;
    const defaultDate = entryDate(currentMonth, currentDay);
    setInstaInputDate(defaultDate);
    setPhotoBookInputDate(defaultDate);
    void refreshAllInfoData();
  }, [view, currentMonth, currentDay]);

  useEffect(() => {
    const handleViewportChange = () => {
      const viewportHeight = window.visualViewport?.height || window.innerHeight;
      document.documentElement.style.setProperty("--ios-vvh", `${viewportHeight}px`);
    };

    handleViewportChange();
    window.visualViewport?.addEventListener("resize", handleViewportChange);
    window.visualViewport?.addEventListener("scroll", handleViewportChange);

    return () => {
      window.visualViewport?.removeEventListener("resize", handleViewportChange);
      window.visualViewport?.removeEventListener("scroll", handleViewportChange);
      document.body.classList.remove("ios-keyboard-editing");
      document.documentElement.style.removeProperty("--ios-vvh");
    };
  }, []);

  const diaryVisibleDateRef = useRef("");

  useLayoutEffect(() => {
    if (view !== "diary") return;
    const dateToken = entryDate(currentMonth, currentDay, currentYear);
    if (diaryVisibleDateRef.current === dateToken) return;
    diaryVisibleDateRef.current = dateToken;
    setDiaryText("");
    setVoiceText("");
  }, [view, currentYear, currentMonth, currentDay]);

  // 일기장을 떠나거나 앱/탭이 가려질 때 기다리던 저장을 바로 보냅니다.
  useEffect(() => {
    if (view !== "diary") void flushDiarySave();
  }, [view]);

  useEffect(() => {
    const flushNow = () => {
      if (document.visibilityState === "hidden") void flushDiarySave();
    };
    const flushOnLeave = () => void flushDiarySave();
    document.addEventListener("visibilitychange", flushNow);
    window.addEventListener("pagehide", flushOnLeave);
    return () => {
      document.removeEventListener("visibilitychange", flushNow);
      window.removeEventListener("pagehide", flushOnLeave);
    };
  }, []);

  useLayoutEffect(() => {
    if (view !== "diary") return;
    const editor = diaryRichTextRef.current;
    if (!editor) return;

    const dateToken = entryDate(currentMonth, currentDay, currentYear);
    if (!diaryEditorSync || diaryEditorSync.date !== dateToken) {
      if (editor.innerHTML) editor.innerHTML = "";
      setDiaryWhiteCellIds((prev) => (prev.length ? [] : prev));
      return;
    }
    if (diaryAppliedTokenRef.current === diaryEditorSync.token) return;

    diaryAppliedTokenRef.current = diaryEditorSync.token;
    const parsed = splitWhiteCells(diaryEditorSync.html || "");
    if (editor.innerHTML !== parsed.main) editor.innerHTML = parsed.main;
    const ids = parsed.extras.map((html) => {
      const id = makeWhiteCellId();
      diaryWhiteHtmlRef.current[id] = html;
      return id;
    });
    setDiaryWhiteCellIds(ids);
    enhanceRichInlineImages(editor);
  }, [view, currentYear, currentMonth, currentDay, diaryEditorSync]);

  useEffect(() => {
    if (view !== "diary") return;
    requestAnimationFrame(() => resizeTextareaToContent(diaryTextareaRef.current));
  }, [view, diaryText, currentMonth, currentDay]);

  useEffect(() => {
    if (view !== "info") return;
    requestAnimationFrame(() => resizeTextareaToContent(infoTextareaRef.current));
  }, [view, infoText, currentMonth, currentDay]);

  useEffect(() => {
    setIsPhotoMemoExpanded(false);
  }, [activeItem]);

  useEffect(() => {
    if (!photoListAuto || photoListAuto.urls.length < 2) return;
    const timer = window.setInterval(() => {
      setPhotoListAuto((prev) => {
        if (!prev || prev.urls.length < 2) return prev;
        return { ...prev, index: (prev.index + 1) % prev.urls.length };
      });
    }, 3000);
    return () => window.clearInterval(timer);
  }, [photoListAuto?.id, photoListAuto?.urls.length]);

  useEffect(() => {
    resizePhotoBookMemoField(photoBookMemoEditRef.current);
    resizePhotoBookMemoField(photoBookMemoCreateRef.current);
  }, [photoBookInputMemo, editingPhotoBookItemId, photoBookTab, activeItem]);

  useEffect(() => {
    if (!photoListAuto) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setPhotoListAuto(null);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onKey);
    };
  }, [photoListAuto?.id]);

  async function fetchWeatherFromKma() {
    if (!isSelectedDiaryDateToday(currentMonth, currentDay, currentYear)) {
      return;
    }

    setWeather("조회 중");
    setTemp("-");
    setWeatherSource("기상청 조회 중");

    try {
      const response = await fetch("/api/weather", { cache: "no-store" });
      const data = await response.json();

      if (!response.ok || !data.ok) {
        throw new Error(data.message || "weather error");
      }

      const nextTemperature = data.temperature
        ? String(data.temperature).includes("℃")
          ? String(data.temperature)
          : `${data.temperature}℃`
        : "-";
      const nextWeather = data.weather || "확인 필요";
      const nextObservedAt = data.observedAt || new Date().toLocaleString("ko-KR");

      setWeather(nextWeather);
      setTemp(nextTemperature);
      setWeatherTime(nextObservedAt);
      const weatherSnapshot = { weather: nextWeather, temperature: nextTemperature, observedAt: nextObservedAt, source: "기상청" };

      setWeatherSource("기상청");
      localStorage.setItem(weatherStorageKey(currentMonth, currentDay, currentYear), JSON.stringify(weatherSnapshot));
      saveWeatherToSupabase(currentMonth, currentDay, weatherSnapshot, currentYear);
    } catch {
      setWeather("기상청 연결 필요");
      setTemp("-");
      setWeatherTime(new Date().toLocaleString("ko-KR"));
      setWeatherSource("KMA_SERVICE_KEY 필요");
    }
  }

  function openCalendar(month = currentMonth) {
    setCurrentMonth(month);
    setView("calendar");
  }

  function handleYearChange(offset: number) {
    const nextYear = currentYear + offset;
    if (nextYear < 2026 || nextYear > 2036) {
      alert("2026년부터 2036년까지만 지원합니다.");
      return;
    }
    let nextMonth = currentMonth;
    if (nextYear === 2026 && currentMonth < 5) {
      nextMonth = 5;
    }
    setCurrentYear(nextYear);
    setCurrentMonth(nextMonth);
  }

  function openDiary(month: number, day: number, year: number = currentYear) {
    // 일정 화면 등에서 수정하던 일정이 일기장에 그대로 남지 않게 한다.
    if (editingScheduleId) {
      cancelScheduleEdit();
      setDiaryScheduleFormOpen(false);
    }
    setCurrentYear(year);
    setCurrentMonth(month);
    setCurrentDay(day);
    setSelectedDiaryPhotoIndex(null);
    setView("diary");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function openInfo(month: number, day: number, year: number = currentYear) {
    setCurrentYear(year);
    setCurrentMonth(month);
    setCurrentDay(day);
    setView("info");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function openInfoIndex(month: number, day: number, year: number = currentYear) {
    setCurrentYear(year);
    setCurrentMonth(month);
    setCurrentDay(day);
    setInfoSubView("generalInfo");
    infoState.setGeneralInfoActiveTab("storage");
    setView("info");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function openGeneralInfoCollect(month: number, day: number, year: number = currentYear) {
    setCurrentYear(year);
    setCurrentMonth(month);
    setCurrentDay(day);
    setInfoSubView("generalInfo");
    infoState.setGeneralInfoActiveTab("collect");
    setView("info");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function openInkNotes() {
    setView("notes");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function openTodoAll() {
    setView("todos");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function openTheme(themeId = "") {
    setThemeFocusId(themeId);
    setView("theme");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function openPhotoBook(month: number, day: number, year: number = currentYear) {
    setCurrentYear(year);
    setCurrentMonth(month);
    setCurrentDay(day);
    setInfoSubView("photobook");
    setPhotoBookTab("index");
    setView("info");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function getAdjacentDate(year: number, month: number, day: number, direction: -1 | 1) {
    let nextYear = year;
    let nextMonth = month;
    let nextDay = day + direction;

    if (nextDay < 1) {
      nextMonth -= 1;
      if (nextMonth < (nextYear === 2026 ? 5 : 1)) {
        if (nextYear > 2026) {
          nextYear -= 1;
          nextMonth = 12;
          nextDay = getDaysInMonth(nextYear, nextMonth);
        } else {
          return { year: 2026, month: 5, day: 1 };
        }
      } else {
        nextDay = getDaysInMonth(nextYear, nextMonth);
      }
    } else if (nextDay > getDaysInMonth(nextYear, nextMonth)) {
      nextMonth += 1;
      if (nextMonth > 12) {
        nextYear += 1;
        nextMonth = 1;
        nextDay = 1;
      } else {
        nextDay = 1;
      }
    }

    return { year: nextYear, month: nextMonth, day: nextDay };
  }

  function moveDiaryDate(direction: -1 | 1) {
    const nextDate = getAdjacentDate(currentYear, currentMonth, currentDay, direction);
    openDiary(nextDate.month, nextDate.day, nextDate.year);
  }

  function moveInfoDate(direction: -1 | 1) {
    const nextDate = getAdjacentDate(currentYear, currentMonth, currentDay, direction);
    openInfo(nextDate.month, nextDate.day, nextDate.year);
  }

  function openSchedule(month: number, day: number) {
    setCurrentMonth(month);
    setCurrentDay(day);
    resetScheduleForm(`${currentYear}-${pad(month)}-${pad(day)}`);
    setScheduleNotice(null);
    setView("schedule");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function openRedDateInput() {
    setRedDateInput((redDates[currentMonth] || []).join(","));
    setView("redDate");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function saveRedDateInput() {
    const parsedDays = (redDateInput.match(/\d+/g) || [])
      .map(value => Number(value))
      .filter(value => Number.isInteger(value) && value >= 1 && value <= getDaysInMonth(currentYear, currentMonth));

    const uniqueDays = Array.from(new Set<number>(parsedDays)).sort((a: number, b: number) => a - b);
    const nextRedDates = { ...redDates, [currentMonth]: uniqueDays };
    setRedDates(nextRedDates);
    setRedDateInput(uniqueDays.join(", "));
    // localStorage에도 유지 (오프라인 fallback)
    localStorage.setItem(`iphone-calendar-${currentYear}-red-dates`, JSON.stringify(nextRedDates));
    // Supabase에 저장 → PC/iPhone/iPad 공유
    saveRedDateToSupabase(currentYear, currentMonth, uniqueDays).catch(() => {
      console.warn("빨간 날짜 Supabase 저장 실패 – 로컬스토리지에만 저장됨");
    });
    alert(uniqueDays.length ? `${currentMonth}월 ${uniqueDays.join(", ")}일을 빨간 날짜로 저장했습니다.` : `${currentMonth}월 빨간 날짜를 모두 해제했습니다.`);
    setView("calendar");
  }

  function openCalendarMarkInput() {
    setMarkDateInput("");
    setMarkType("C");
    setMarkPlus(false);
    setView("markDate");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function saveCalendarMarks(nextMarks: Record<string, CalendarMarkItem[]>) {
    calendarMarksWriteGenRef.current += 1;
    setCalendarMarks(nextMarks);
    localStorage.setItem("iphone-calendar-2026-marks", JSON.stringify(nextMarks));
  }

  function addCalendarMarks() {
    const parsedDays = (markDateInput.match(/\d+/g) || [])
      .map(value => Number(value))
      .filter(value => Number.isInteger(value) && value >= 1 && value <= getDaysInMonth(currentYear, currentMonth));

    const uniqueDays = Array.from(new Set<number>(parsedDays)).sort((a: number, b: number) => a - b);
    if (!uniqueDays.length) {
      alert("표시할 날짜를 입력해 주세요. 예: 1, 3, 15");
      return;
    }

    const nextPlus = markType === "노조" ? false : markPlus;
    const nextMarks = { ...calendarMarks };

    uniqueDays.forEach(day => {
      const markKey = key(currentMonth, day, currentYear);
      const current = nextMarks[markKey] || [];
      const exists = current.some(item => item.type === markType && item.plus === nextPlus);
      if (!exists) {
        current.push({
          id: `${Date.now()}-${currentMonth}-${day}-${markType}-${nextPlus ? "plus" : "base"}`,
          type: markType,
          plus: nextPlus,
        });
      }
      nextMarks[markKey] = current;
    });

    saveCalendarMarks(nextMarks);

    const supabaseClient = supabase;
    if (isSupabaseConfigured && supabaseClient) {
      uniqueDays.forEach(day => {
        const dbMonth = currentYear === 2026 ? currentMonth : currentYear * 100 + currentMonth;
        void supabaseClient
          .from("calendar_marks")
          .upsert(
            {
              month: dbMonth,
              day,
              mark_type: markType,
              plus: nextPlus,
              updated_at: new Date().toISOString(),
            },
            { onConflict: "month,day,mark_type,plus" }
          )
          .then(({ error }) => {
            if (error) console.warn("Supabase calendar mark save error:", error.message);
          });
      });
    }

    setMarkDateInput(uniqueDays.join(", "));
    alert(`${currentMonth}월 ${uniqueDays.join(", ")}일에 ${markType}${nextPlus ? "+" : ""} 표시를 저장했습니다.`);
  }

  function deleteCalendarMark(month: number, day: number, mark: CalendarMarkItem, year: number = currentYear) {
    const markKey = key(month, day, year);
    const nextMarks = {
      ...calendarMarks,
      [markKey]: (calendarMarks[markKey] || []).filter(item => !(item.type === mark.type && item.plus === mark.plus)),
    };

    if ((nextMarks[markKey] || []).length === 0) delete nextMarks[markKey];

    saveCalendarMarks(nextMarks);

    if (isSupabaseConfigured && supabase) {
      const dbMonth = year === 2026 ? month : year * 100 + month;
      void supabase
        .from("calendar_marks")
        .delete()
        .eq("month", dbMonth)
        .eq("day", day)
        .eq("mark_type", mark.type)
        .eq("plus", mark.plus)
        .then(({ error }) => {
          if (error) console.warn("Supabase calendar mark delete error:", error.message);
        });
    }
  }

  /** 그날 김현숙 근무 코드(B7/A5/P/D/P6/休…). 가져온 같이 보기 일정이 없으면 null */
  function partnerCodeOn(month: number, day: number, year: number): string | null {
    const item = (schedules[key(month, day, year)] || []).find(isPartnerScheduleItem);
    return item?.title.match(/^현숙 (\S+)/)?.[1] ?? null;
  }

  /** 그날 박종규 근무(C/A/당/休). 근무 표시가 없으면 null */
  function opsShiftOn(markKey: string): string | null {
    const types = (calendarMarks[markKey] || []).map(mark => mark.type as string);
    return ["C", "A", "당", "休"].find(type => types.includes(type)) ?? null;
  }

  function togglePartnerShifts() {
    const next = !showPartnerShifts;
    setShowPartnerShifts(next);
    try {
      localStorage.setItem("calendar-show-partner-shifts", next ? "1" : "0");
    } catch {
      /* 이 기기 설정만 저장하지 못함 */
    }
  }

  /** 근무표 파일을 가져온다: 박종규 근무(표시)와 김현숙 같이 보기(일정)를 함께 처리한다. */
  async function importWorkScheduleMarksFromFile(file: File | null) {
    if (!file) return;
    const partner = await importPartnerShiftsFromFile(file);
    if (!partner.shifts.length) {
      await importWorkOpsMarksFromFile(file);
      return;
    }
    const ops = await importWorkScheduleFromFile(file);
    if (ops.ok && ops.marks.length) await importWorkOpsMarksFromFile(file);
    await applyPartnerShifts(partner);
  }

  /** 김현숙 근무를 "같이 보기" 일정으로 캘린더에 넣는다. 같은 달에 이미 가져온 김현숙 근무는 새 내용으로 바꾼다. */
  async function applyPartnerShifts(partner: PartnerImportResult) {
    const months = Array.from(new Set(partner.shifts.map(shift => `${shift.year}-${pad(shift.month)}`))).sort();
    const monthText = months.length > 4 ? `${months[0]} ~ ${months[months.length - 1]}` : months.join(", ");
    const workCount = partner.shifts.filter(shift => shift.code !== "休").length;
    const restCount = partner.shifts.length - workCount;
    const confirmMessage =
      `${partner.name} 같이 보기 근무 ${workCount}건${restCount ? `, 휴무 ${restCount}건` : ""}(${monthText})을 캘린더에 추가합니다.\n\n` +
      `같은 달에 이미 가져온 ${partner.name} 근무는 새 내용으로 바꿉니다. 계속할까요?`;
    if (!window.confirm(confirmMessage)) return;

    const monthSet = new Set(months);
    const next: Record<string, ScheduleItem[]> = {};
    for (const [scheduleKey, items] of Object.entries(schedules)) {
      const kept = items.filter(
        item => !(isPartnerScheduleItem(item) && monthSet.has(String(item.startDate || "").slice(0, 7))),
      );
      if (kept.length) next[scheduleKey] = kept;
    }
    for (const shift of partner.shifts) {
      const ymd = `${shift.year}-${pad(shift.month)}-${pad(shift.day)}`;
      const range = shift.start && shift.end ? ` ${shortClock(shift.start)}~${shortClock(shift.end)}` : "";
      const item: ScheduleItem = {
        id: `${PARTNER_ID_PREFIX}${ymd}`,
        title: `현숙 ${shift.code}${range}`,
        startDate: ymd,
        startTime: shift.start,
        endDate: ymd,
        endTime: shift.end,
        repeat: "없음",
        color: "green",
        remind: "",
      };
      const scheduleKey = key(shift.month, shift.day, shift.year);
      next[scheduleKey] = [...(next[scheduleKey] || []), item];
    }

    registerUndo({ label: "김현숙 같이 보기 가져오기", target: "schedules", previousData: JSON.stringify(schedules) });
    setShowPartnerShifts(true);
    try {
      localStorage.setItem("calendar-show-partner-shifts", "1");
    } catch {
      /* 이 기기 설정만 저장하지 못함 */
    }
    const saved = await saveSchedules(next);
    const first = partner.shifts[0];
    setCurrentYear(first.year);
    setCurrentMonth(first.month);
    setView("calendar");
    window.scrollTo({ top: 0, behavior: "smooth" });
    alert(
      saved
        ? `${partner.name} 같이 보기 근무 ${workCount}건${restCount ? `, 휴무 ${restCount}건` : ""}을 가져왔습니다.`
        : `기기에는 ${partner.shifts.length}건을 넣었지만 서버 저장에 실패했습니다. 잠시 뒤 일정 화면에서 '다시 저장'을 눌러 주세요.`,
    );
  }

  function storeExternalSources(updated: ExternalSource[], removedIds: string[] = []) {
    setExternalSources(previous => {
      const byId = new Map(previous.filter(source => !removedIds.includes(source.id)).map(source => [source.id, source]));
      updated.forEach(source => byId.set(source.id, source));
      const merged = Array.from(byId.values());
      saveSources(merged);
      return merged;
    });
  }

  /** 출처마다 이전에 넣은 일정을 지우고 새로 받은 일정으로 바꾼다. base를 주면 그 목록 위에 반영한다. */
  async function applyExternalCalendars(
    results: Array<{ source: ExternalSource; events?: ImportedEvent[] }>,
    base: Record<string, ScheduleItem[]> = schedulesRef.current,
    withUndo = true,
  ): Promise<boolean> {
    storeExternalSources(results.map(result => result.source));
    const replaced = results.filter(result => result.events);
    if (!replaced.length) return true;
    const prefixes = replaced.map(result => sourceIdPrefix(result.source.id));
    const next: Record<string, ScheduleItem[]> = {};
    for (const [scheduleKey, items] of Object.entries(base)) {
      const kept = items.filter(item => !prefixes.some(prefix => item.id.startsWith(prefix)));
      if (kept.length) next[scheduleKey] = kept;
    }
    for (const result of replaced) {
      for (const item of eventsToScheduleItems(result.source, result.events || [])) {
        const [year, month, day] = item.startDate.split("-").map(Number);
        if (!year || !month || !day) continue;
        const scheduleKey = key(month, day, year);
        next[scheduleKey] = [...(next[scheduleKey] || []), { ...item, color: item.color as ScheduleColor }];
      }
    }
    if (withUndo) registerUndo({ label: "외부 일정 가져오기", target: "schedules", previousData: JSON.stringify(base) });
    return saveSchedules(next);
  }

  /** 아이콘·색·알림을 바꾸면 이미 넣은 일정에도 반영한다. */
  async function updateExternalSource(source: ExternalSource): Promise<boolean> {
    const old = externalSources.find(item => item.id === source.id);
    storeExternalSources([source]);
    const prefix = sourceIdPrefix(source.id);
    const oldIcon = old?.icon ? `${old.icon} ` : "";
    let changed = false;
    const next: Record<string, ScheduleItem[]> = {};
    for (const [scheduleKey, items] of Object.entries(schedulesRef.current)) {
      next[scheduleKey] = items.map(item => {
        if (!item.id.startsWith(prefix)) return item;
        changed = true;
        const bare = oldIcon && item.title.startsWith(oldIcon) ? item.title.slice(oldIcon.length) : item.title;
        return { ...item, title: withSourceIcon(source.icon, bare), ...(item.startTime ? { endDate: item.startDate } : {}), color: source.color as ScheduleColor, remind: source.remind };
      });
    }
    return changed ? saveSchedules(next) : true;
  }

  async function removeExternalSource(source: ExternalSource): Promise<boolean> {
    const prefix = sourceIdPrefix(source.id);
    const base = schedulesRef.current;
    const next: Record<string, ScheduleItem[]> = {};
    for (const [scheduleKey, items] of Object.entries(base)) {
      const kept = items.filter(item => !item.id.startsWith(prefix));
      if (kept.length) next[scheduleKey] = kept;
    }
    storeExternalSources([], [source.id]);
    registerUndo({ label: `${source.name} 일정 삭제`, target: "schedules", previousData: JSON.stringify(base) });
    return saveSchedules(next);
  }

  /** 예전에 가져온 외부 일정(아이콘 중복, 밤 경기 이틀 표시)을 서버 최신 일정 기준으로 한 번 정리한다. 출처가 없는 기기(PC)에서도 돈다. */
  async function cleanupExternalSchedules() {
    try {
      if (localStorage.getItem("iphone-calendar-schedule-pending") === "true") return;
      const remote = await loadCalendarSchedulesFromSupabase();
      if (!remote) return;
      const fixed = normalizeExternalItems(remote);
      if (fixed) await saveSchedules(fixed);
    } catch (error) {
      console.warn("external calendar cleanup error:", (error as Error)?.message);
    }
  }

  /** 앱을 열 때 오래된 구독만 조용히 갱신. 서버의 최신 일정 위에 반영하고, 저장 대기 중인 수정이 있으면 건너뛴다. */
  async function autoRefreshExternalCalendars(sources: ExternalSource[]) {
    try {
      const results = await refreshSources(sources, AUTO_SYNC_AGE_MS);
      if (!results.length) return;
      if (!results.some(result => result.events)) {
        storeExternalSources(results.map(result => result.source));
        return;
      }
      if (localStorage.getItem("iphone-calendar-schedule-pending") === "true") return;
      const remote = await loadCalendarSchedulesFromSupabase();
      if (!remote) return;
      await applyExternalCalendars(results, remote, false);
    } catch (error) {
      console.warn("external calendar auto refresh error:", (error as Error)?.message);
    }
  }

  // 할 일: 표가 있으면 켜고, 지난날 못 한 일을 오늘로 자동으로 넘긴다(하루에 한 번, 날짜가 바뀌면 다시)
  const todayTodoKey = todoDateKey(todayDefault.year ?? 2026, todayDefault.month, todayDefault.day);
  useEffect(() => {
    let cancelled = false;
    void probeDiaryTodos().then(async (ready) => {
      if (cancelled) return;
      setTodosReady(ready);
      if (!ready || carriedTodayRef.current === todayTodoKey) return;
      carriedTodayRef.current = todayTodoKey;
      try {
        const moved = await carryOverTodos(todayTodoKey);
        if (moved > 0 && !cancelled) setTodoCountsVersion((v) => v + 1);
      } catch (error) {
        carriedTodayRef.current = "";
        console.warn("할 일 넘기기 실패", error);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [todayTodoKey]);

  // 달력의 그 달 할 일 개수 (달을 바꾸거나 달력으로 돌아올 때)
  const [todoCountsVersion, setTodoCountsVersion] = useState(0);
  useEffect(() => {
    if (!todosReady || view !== "calendar") return;
    let cancelled = false;
    void loadTodoCountsForMonth(currentYear, currentMonth)
      .then((counts) => {
        if (!cancelled) setTodoCounts(counts);
      })
      .catch((error) => console.warn("할 일 개수 불러오기 실패", error));
    return () => {
      cancelled = true;
    };
  }, [todosReady, view, currentYear, currentMonth, todoCountsVersion]);

  const updateTodoCount = useCallback((date: string, counts: TodoDayCount) => {
    setTodoCounts((prev) => ({ ...prev, [date]: counts }));
  }, []);

  // 일정에 메모·사진을 붙이려면 calendar_schedules에 memo·photos 열이 있어야 한다 (SQL 실행 후 사용 가능).
  useEffect(() => {
    if (!isSupabaseConfigured || !supabase) {
      setScheduleExtrasReady(false);
      return;
    }
    let cancelled = false;
    void supabase
      .from("calendar_schedules")
      .select("memo, photos")
      .limit(1)
      .then(({ error }) => {
        if (!cancelled) setScheduleExtrasReady(!error);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const loaded = loadSources();
    setExternalSources(loaded);
    const timer = window.setTimeout(() => {
      void (async () => {
        if (loaded.some(source => source.kind !== "file")) await autoRefreshExternalCalendars(loaded);
        await cleanupExternalSchedules();
      })();
    }, 4000);
    return () => window.clearTimeout(timer);
    // 처음 열 때 한 번만
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function importWorkOpsMarksFromFile(file: File | null) {
    if (!file) return;

    try {
      const result = await importWorkScheduleFromFile(file);
      if (!result.ok || !result.marks.length) {
        alert(result.message || "가져오기에 실패했습니다.");
        return;
      }

      const year = result.year || currentYear;
      const month = result.month || currentMonth;
      const confirmMsg =
        `${result.message}\n\n` +
        `선택한 캘린더 ${year}년 ${month}월 근무 표시에 반영합니다.\n` +
        `(검정색 타인·익일 정보는 포함하지 않습니다)\n\n` +
        `같은 달 기존 C/A/당/심야/노조/休 표시는 덮어씁니다. 계속할까요?`;
      if (!window.confirm(confirmMsg)) return;

      const importTypes = new Set(result.marks.map((m) => m.type));
      const nextMarks: Record<string, CalendarMarkItem[]> = { ...calendarMarks };

      // 같은 연·월의 기존 표시 중 가져오는 타입만 삭제(다른 타입은 보존)
      Object.keys(nextMarks).forEach((markKey) => {
        const parsed = parseScheduleKey(markKey);
        if (parsed.year !== year || parsed.month !== month) return;
        const kept = (nextMarks[markKey] || []).filter(
          (item) => !importTypes.has(item.type as ImportedWorkMarkType),
        );
        if (kept.length) nextMarks[markKey] = kept;
        else delete nextMarks[markKey];
      });

      const stamp = Date.now();
      result.marks.forEach((mark, index) => {
        const markKey = key(mark.month, mark.day, mark.year);
        const current = nextMarks[markKey] || [];
        const exists = current.some((item) => item.type === mark.type && item.plus === mark.plus);
        if (!exists) {
          current.push({
            id: `import-${stamp}-${index}-${mark.day}-${mark.type}`,
            type: mark.type,
            plus: mark.plus,
          } as CalendarMarkItem);
        }
        nextMarks[markKey] = current;
      });

      saveCalendarMarks(nextMarks);
      setCurrentYear(year);
      setCurrentMonth(month);

      if (isSupabaseConfigured && supabase) {
        const dbMonth = year === 2026 ? month : year * 100 + month;
        const saveErrors: string[] = [];
        const keepKeys = new Set(
          result.marks.map((mark) => `${mark.day}|${mark.type}|${mark.plus ? 1 : 0}`),
        );

        // 같은 달·가져오기 타입 중 더 이상 없는 표시는 서버에서도 삭제
        const { data: existingRows, error: existingError } = await supabase
          .from("calendar_marks")
          .select("id, day, mark_type, plus")
          .eq("month", dbMonth);

        if (existingError) {
          saveErrors.push(existingError.message);
        } else {
          await Promise.all(
            (existingRows || []).map(async (row: { id: string; day: number; mark_type: string; plus: boolean }) => {
              if (!importTypes.has(row.mark_type as ImportedWorkMarkType)) return;
              const rowKey = `${row.day}|${row.mark_type}|${row.plus ? 1 : 0}`;
              if (keepKeys.has(rowKey)) return;
              const { error } = await supabase!.from("calendar_marks").delete().eq("id", row.id);
              if (error) saveErrors.push(error.message);
            }),
          );
        }

        await Promise.all(
          result.marks.map(async (mark) => {
            const { error } = await supabase!.from("calendar_marks").upsert(
              {
                month: dbMonth,
                day: mark.day,
                mark_type: mark.type,
                plus: mark.plus,
                updated_at: new Date().toISOString(),
              },
              { onConflict: "month,day,mark_type,plus" },
            );
            if (error) saveErrors.push(error.message);
          }),
        );
        if (saveErrors.length) {
          alert(
            `기기에는 ${result.marks.length}건 반영했지만 서버 저장 일부 실패:\n${saveErrors[0]}\n\n` +
              "Supabase에서 mark_type 체크 제약을 업데이트하세요.",
          );
        } else {
          alert(`${year}년 ${month}월 근무 ${result.marks.length}건을 가져왔습니다.`);
        }
      } else {
        alert(`${year}년 ${month}월 근무 ${result.marks.length}건을 가져왔습니다.`);
      }

      setView("calendar");
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (error) {
      console.error(error);
      alert("근무표 가져오기 중 오류가 발생했습니다.");
    }
  }

  function moveToTodayOnCalendar() {
    const today = getSafeToday();
    setCurrentYear(today.year ?? 2026);
    setCurrentMonth(today.month);
    setCurrentDay(today.day);
    setView("calendar");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  /** 캘린더를 오늘 날짜가 있는 달로 옮긴다(지원 범위 밖이면 2026년 5월). */
  function jumpCalendarToToday() {
    const today = new Date();
    let year = today.getFullYear();
    let month = today.getMonth() + 1;
    let day = today.getDate();
    if (year < 2026 || year > 2036 || (year === 2026 && month < 5)) {
      year = 2026;
      month = 5;
      day = 1;
    }
    setCurrentYear(year);
    setCurrentMonth(month);
    setCurrentDay(day);
    setView("calendar");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function focusCalendarSearch() {
    setCalendarSearchOpen(true);
    window.setTimeout(() => {
      const input = document.querySelector<HTMLInputElement>(".calendar-search-input");
      input?.scrollIntoView({ behavior: "smooth", block: "center" });
      input?.focus();
    }, 80);
  }

  /** 한 달 앞(-1)·뒤(1)로 옮긴다. 지원 범위(2026년 5월~2036년 12월) 밖이면 그대로 둔다. */
  function moveCalendarMonth(delta: -1 | 1) {
    let year = currentYear;
    let month = currentMonth + delta;
    if (month < 1) {
      month = 12;
      year -= 1;
    } else if (month > 12) {
      month = 1;
      year += 1;
    }
    if (year < 2026 || year > 2036 || (year === 2026 && month < 5)) return;
    setCurrentYear(year);
    setCurrentMonth(month);
  }

  function handleCalendarTouchStart(event: React.TouchEvent) {
    const touch = event.touches[0];
    calendarSwipeRef.current =
      touch && event.touches.length === 1
        ? { x: touch.clientX, y: touch.clientY, t: Date.now(), lastX: touch.clientX, lastY: touch.clientY }
        : null;
  }

  function handleCalendarTouchMove(event: React.TouchEvent) {
    const swipe = calendarSwipeRef.current;
    const touch = event.touches[0];
    if (!swipe || !touch) return;
    swipe.lastX = touch.clientX;
    swipe.lastY = touch.clientY;
  }

  /**
   * 달력을 좌우로 밀면 다음/이전 달로 이동한다. 엄지로 밀면 대각선으로 휘므로 가로가 세로보다 조금만 커도 인정하고,
   * 아래위 스크롤(세로가 훨씬 큼)과는 구분한다. 브라우저가 세로 스크롤로 가져가 touchcancel이 와도 마지막 위치로 판정한다.
   */
  function finishCalendarSwipe(endX: number, endY: number) {
    const start = calendarSwipeRef.current;
    calendarSwipeRef.current = null;
    if (!start) return;
    const dx = endX - start.x;
    const dy = endY - start.y;
    if (Math.abs(dx) < 50 || Math.abs(dx) < Math.abs(dy) * 1.15 || Date.now() - start.t > 1500) return;
    moveCalendarMonth(dx < 0 ? 1 : -1);
  }

  function handleCalendarTouchEnd(event: React.TouchEvent) {
    const touch = event.changedTouches[0];
    const swipe = calendarSwipeRef.current;
    finishCalendarSwipe(touch ? touch.clientX : swipe?.lastX ?? 0, touch ? touch.clientY : swipe?.lastY ?? 0);
  }

  function handleCalendarTouchCancel() {
    const swipe = calendarSwipeRef.current;
    if (swipe) finishCalendarSwipe(swipe.lastX, swipe.lastY);
  }

  function openTodayDiary() {
    const today = new Date();
    const year = today.getFullYear();
    const month = today.getMonth() + 1;
    const day = today.getDate();

    if (year === 2026 && month >= 5 && month <= 12) {
      openDiary(month, day, 2026);
      return;
    }
    if (year >= 2027 && year <= 2036) {
      openDiary(month, day, year);
      return;
    }

    openDiary(5, 24, 2026);
  }

  function openDatePicker(mode: "diary" | "info") {
    setDatePickerMode(mode);
    setDatePickerValue(`${currentYear}-${pad(currentMonth)}-${pad(currentDay)}`);
  }

  function applyDatePicker() {
    if (!datePickerMode) return;
    const match = datePickerValue.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) {
      alert("올바른 날짜를 선택해 주세요.");
      return;
    }

    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const maxDay = getDaysInMonth(year, month);

    if (year === 2026) {
      if (month < 5 || month > 12 || day < 1 || day > maxDay) {
        alert("2026년 5월~12월 범위 안의 날짜를 선택해 주세요.");
        return;
      }
    } else if (year >= 2027 && year <= 2036) {
      if (month < 1 || month > 12 || day < 1 || day > maxDay) {
        alert("2027년~2036년 범위 안의 날짜를 선택해 주세요.");
        return;
      }
    } else {
      alert("선택 가능한 날짜 범위를 벗어났습니다 (2026-05-01 ~ 2036-12-31).");
      return;
    }

    setDatePickerMode(null);
    if (datePickerMode === "diary") openDiary(month, day, year);
    if (datePickerMode === "info") openInfo(month, day, year);
  }

  function saveDiary(nextDiaryText: string, nextVoiceText: string, year: number = currentYear) {
    const dateToken = entryDate(currentMonth, currentDay, year);
    if (diaryBoundDateRef.current !== dateToken || !diaryContentReadyRef.current) return;

    const currentKey = key(currentMonth, currentDay, year);
    const editStart = diaryEditStartRef.current;

    if (
      editStart?.key === currentKey &&
      (editStart.diaryText !== nextDiaryText || editStart.voiceText !== nextVoiceText) &&
      undoHistory[0]?.target !== "diaryText"
    ) {
      registerUndo({
        label: "일기장 본문 수정",
        target: "diaryText",
        year,
        month: currentMonth,
        day: currentDay,
        previousData: JSON.stringify({ diaryText: editStart.diaryText, voiceText: editStart.voiceText }),
      });
    }

    setDiaryText(nextDiaryText);
    setVoiceText(nextVoiceText);
    const storageName = storageKey("diary", currentMonth, currentDay, year);
    const previousLocal = readLocalDiaryEntry(storageName);
    if (previousLocal && !previousLocal.pending && previousLocal.diaryText === nextDiaryText && previousLocal.voiceText === nextVoiceText) {
      return; // 바뀐 내용이 없으면 다시 저장하지 않습니다.
    }
    writeLocalDiaryEntry(storageName, {
      diaryText: nextDiaryText,
      voiceText: nextVoiceText,
      pending: Boolean(isSupabaseConfigured && supabase),
      savedAt: previousLocal?.savedAt ?? null,
    });
    saveDiaryEntryToSupabase(currentMonth, currentDay, nextDiaryText, nextVoiceText, year);
  }

  function saveInfo(nextInfoText: string, year: number = currentYear) {
    const currentKey = key(currentMonth, currentDay, year);
    const editStart = infoEditStartRef.current;

    if (
      editStart?.key === currentKey &&
      editStart.infoText !== nextInfoText &&
      undoHistory[0]?.target !== "infoText"
    ) {
      registerUndo({
        label: "정보보관소 본문 수정",
        target: "infoText",
        year,
        month: currentMonth,
        day: currentDay,
        previousData: JSON.stringify({ infoText: editStart.infoText }),
      });
    }

    setInfoText(nextInfoText);
    localStorage.setItem(storageKey("info", currentMonth, currentDay, year), JSON.stringify({ infoText: nextInfoText }));
    saveInfoEntryToSupabase(currentMonth, currentDay, nextInfoText, year);
  }

  function saveInfoPhotos(month: number, day: number, nextPhotos: PhotoItem[], year: number = currentYear) {
    setLocalStorageSafely(storageKey("infoPhotos", month, day, year), JSON.stringify(nextPhotos));
  }


  function readImageFileAsDataUrl(file: File) {
    return new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error("이미지 파일을 읽지 못했습니다."));
      reader.readAsDataURL(file);
    });
  }

  function loadImage(dataUrl: string) {
    return new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error("이미지를 불러오지 못했습니다."));
      image.src = dataUrl;
    });
  }

  async function makeImageDataUrl(dataUrl: string, maxSide = 1000, quality = 0.68) {
    try {
      const image = await loadImage(dataUrl);
      const ratio = Math.min(1, maxSide / Math.max(image.width, image.height));
      const width = Math.max(1, Math.round(image.width * ratio));
      const height = Math.max(1, Math.round(image.height * ratio));

      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) return dataUrl;
      ctx.drawImage(image, 0, 0, width, height);

      const optimized = canvas.toDataURL("image/jpeg", quality);
      return optimized.length < dataUrl.length ? optimized : dataUrl;
    } catch {
      return dataUrl;
    }
  }

  async function makeOptimizedImageDataUrl(file: File) {
    const originalDataUrl = await readImageFileAsDataUrl(file);
    if (!file.type.startsWith("image/")) return originalDataUrl;
    return makeImageDataUrl(originalDataUrl, 1200, 0.85);
  }

  async function makeCalendarThumbDataUrl(dataUrl: string) {
    return makeImageDataUrl(dataUrl, 420, 0.7);
  }

  /**
   * 사진 목록을 이 기기(브라우저 저장소, 약 5MB)에 캐시한다.
   * 서버에 올라간 사진은 서버가 원본이므로, 가득 차도 경고하지 않고 넘어간다.
   * 가득 차면 서버에서 다시 받을 수 있는 다른 날짜의 사진 캐시를 비우고 한 번 더 시도한다.
   */
  function setLocalStorageSafely(storageName: string, value: string) {
    try {
      localStorage.setItem(storageName, value);
      return true;
    } catch {
      freeReloadablePhotoCache(storageName);
      try {
        localStorage.setItem(storageName, value);
        return true;
      } catch (error) {
        console.warn("기기 저장소가 가득 차 사진 캐시를 저장하지 못했습니다:", storageName, (error as Error)?.message);
        return false;
      }
    }
  }

  /** 서버 주소만 담긴(= 서버에서 다시 받을 수 있는) 날짜별 사진 캐시를 지운다. 업로드 안 된 사진(data:)이 든 캐시는 남긴다. */
  function freeReloadablePhotoCache(keepKey: string) {
    try {
      const removable: string[] = [];
      for (let i = 0; i < localStorage.length; i += 1) {
        const name = localStorage.key(i);
        if (!name || name === keepKey) continue;
        if (!/^iphone-diary-\d{4}-(photos|infoPhotos)-\d{2}-\d{2}$/.test(name)) continue;
        const raw = localStorage.getItem(name) || "";
        if (!raw.includes("data:")) removable.push(name);
      }
      // 대표 사진 맵은 서버 값으로 다시 채워지므로, 예전 data: 썸네일이 쌓였으면 비운다
      if (isSupabaseConfigured && keepKey !== "iphone-diary-2026-calendar-photos") {
        const reps = localStorage.getItem("iphone-diary-2026-calendar-photos") || "";
        if (reps.includes("data:")) removable.push("iphone-diary-2026-calendar-photos");
      }
      removable.forEach(name => localStorage.removeItem(name));
    } catch {
      /* 정리 실패는 무시 */
    }
  }


  function dataUrlToBlob(dataUrl: string) {
    const [header, body] = dataUrl.split(",");
    const mime = header.match(/data:(.*?);base64/)?.[1] || "image/jpeg";
    const binary = atob(body);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return new Blob([bytes], { type: mime });
  }

  function safeFileName(name: string) {
    const normalized = name.replace(/[^a-zA-Z0-9._-]/g, "_");
    return normalized || "photo.jpg";
  }

  async function uploadPhotoToSupabase(file: File, bucket: "diary-photos" | "info-photos", month: number, day: number, sortOrder: number, year: number = currentYear) {
    if (!isSupabaseConfigured || !supabase) return null;

    try {
      const optimizedDataUrl = await makeOptimizedImageDataUrl(file);
      const blob = dataUrlToBlob(optimizedDataUrl);
      const folder = `${entryDate(month, day, year)}`;
      const storagePath = `${folder}/${Date.now()}-${sortOrder}-${safeFileName(file.name || "photo.jpg")}.jpg`;

      const { error: uploadError } = await supabase.storage
        .from(bucket)
        .upload(storagePath, blob, {
          contentType: "image/jpeg",
          // 파일 이름이 매번 새로 만들어지므로 오래 보관해도 안전 (다시 받는 전송량 절약)
          cacheControl: "31536000",
          upsert: true,
        });

      if (uploadError) throw uploadError;

      const { data } = supabase.storage.from(bucket).getPublicUrl(storagePath);
      return {
        url: data.publicUrl,
        name: file.name || "photo.jpg",
        tag: tag(month, day, year),
        extraTag: "",
        memo: bucket === "info-photos" ? "#" : "",
        size: "360",
        memoWidth: "360",
        memoHeight: "110",
        storagePath,
      } satisfies PhotoItem;
    } catch (error) {
      console.warn("Supabase photo upload error:", error instanceof Error ? error.message : error);
      return null;
    }
  }

  async function saveDiaryPhotoRecordToSupabase(month: number, day: number, item: PhotoItem, sortOrder: number, isCalendarPhoto = false, year: number = currentYear) {
    if (!isSupabaseConfigured || !supabase || !item.storagePath) return;

    const { error } = await supabase.from("diary_photos").insert({
      entry_date: entryDate(month, day, year),
      storage_path: item.storagePath,
      public_url: item.url,
      sort_order: sortOrder,
      is_calendar_photo: isCalendarPhoto,
    });

    if (error) console.warn("Supabase diary photo record error:", error.message);
  }

  async function saveInfoPhotoRecordToSupabase(month: number, day: number, item: PhotoItem, sortOrder: number, year: number = currentYear) {
    if (!isSupabaseConfigured || !supabase || !item.storagePath) return;

    const { error } = await supabase.from("info_photos").insert({
      entry_date: entryDate(month, day, year),
      storage_path: item.storagePath,
      public_url: item.url,
      caption: normalizeInfoPhotoMemo(item.memo),
      sort_order: sortOrder,
    });

    if (error) console.warn("Supabase info photo record error:", error.message);
  }

  async function deleteSupabasePhoto(bucket: "diary-photos" | "info-photos", table: "diary_photos" | "info_photos", storagePath?: string) {
    if (!isSupabaseConfigured || !supabase || !storagePath) return;

    const { error: storageError } = await supabase.storage.from(bucket).remove([storagePath]);
    if (storageError) console.warn("Supabase photo storage delete error:", storageError.message);

    const { error: tableError } = await supabase.from(table).delete().eq("storage_path", storagePath);
    if (tableError) console.warn("Supabase photo table delete error:", tableError.message);
  }

  async function saveInfoPhotoFiles(files: File[]) {
    if (!files.length) return;

    const k = key(currentMonth, currentDay, currentYear);
    const previousItems = infoPhotos[k] || [];

    registerUndo({
      label: "정보보관소 사진 추가",
      target: "infoPhotos",
      photoKey: k,
      year: currentYear,
      previousData: JSON.stringify(previousItems),
    });

    const newItems: PhotoItem[] = [];

    for (const [offset, file] of files.entries()) {
      const sortOrder = previousItems.length + offset;
      const uploadedItem = await uploadPhotoToSupabase(file, "info-photos", currentMonth, currentDay, sortOrder, currentYear);

      if (uploadedItem) {
        newItems.push(uploadedItem);
        await saveInfoPhotoRecordToSupabase(currentMonth, currentDay, uploadedItem, sortOrder, currentYear);
      } else {
        newItems.push({
          url: await makeOptimizedImageDataUrl(file),
          name: file.name,
          tag: tag(currentMonth, currentDay),
          extraTag: "",
          memo: "",
          size: "360",
          memoWidth: "360",
          memoHeight: "110",
        });
      }
    }

    const nextPhotosForDay = [...previousItems, ...newItems];
    const nextInfoPhotos = { ...infoPhotos, [k]: nextPhotosForDay };

    setInfoPhotos(nextInfoPhotos);
    saveInfoPhotos(currentMonth, currentDay, nextPhotosForDay);
  }

  async function addInfoPhotos(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files || []) as File[];
    await saveInfoPhotoFiles(files);
    event.target.value = "";
  }

  async function handleInfoPhotoPaste(event: ClipboardEvent<HTMLDivElement>) {
    const pastedFiles = (Array.from(event.clipboardData.items) as DataTransferItem[])
      .filter(item => item.type.startsWith("image/"))
      .map(item => item.getAsFile())
      .filter((file): file is File => Boolean(file));

    if (!pastedFiles.length) return;
    event.preventDefault();
    await saveInfoPhotoFiles(pastedFiles);
  }

  async function handleInfoPasteZone(event: ClipboardEvent<HTMLDivElement>) {
    const pastedFiles = (Array.from(event.clipboardData.items) as DataTransferItem[])
      .filter(item => item.type.startsWith("image/"))
      .map(item => item.getAsFile())
      .filter((file): file is File => Boolean(file));

    if (!pastedFiles.length) {
      alert("복사한 이미지가 감지되지 않았습니다. Safari에서 이미지를 길게 눌러 ‘이미지 복사’ 후, 이 영역을 길게 눌러 ‘붙여넣기’를 선택해 주세요.");
      return;
    }

    event.preventDefault();
    await saveInfoPhotoFiles(pastedFiles);

    const target = event.currentTarget;
    requestAnimationFrame(() => {
      target.textContent = "";
      target.blur();
    });
  }

  async function pasteInfoPhotoFromClipboard() {
    try {
      const clipboard = navigator.clipboard as Clipboard & { read?: () => Promise<ClipboardItem[]> };
      if (!clipboard.read) {
        alert("이 브라우저에서는 이미지 붙여넣기를 지원하지 않습니다. 사진 가져오기를 사용해 주세요.");
        return;
      }

      const clipboardItems = await clipboard.read();
      const files: File[] = [];

      for (const item of clipboardItems) {
        const imageType = item.types.find(type => type.startsWith("image/"));
        if (!imageType) continue;
        const blob = await item.getType(imageType);
        files.push(new File([blob], `info_pasted_${Date.now()}.png`, { type: imageType }));
      }

      if (!files.length) {
        alert("클립보드에 이미지 데이터가 없습니다. Safari에서 이미지를 복사한 경우, 아래 붙여넣기 영역을 길게 눌러 붙여넣기를 선택해 주세요.");
        return;
      }

      await saveInfoPhotoFiles(files);
    } catch {
      alert("아이폰 Safari에서는 이미지 붙여넣기가 제한될 수 있습니다. 사진 가져오기를 사용해 주세요.");
    }
  }

  async function deleteInfoPhoto(k: string, index: number) {
    const items = infoPhotos[k] || [];
    if (!items[index]) return;

    const deletingItem = items[index];

    registerUndo({
      label: "정보보관소 사진 삭제",
      target: "infoPhotos",
      photoKey: k,
      previousData: JSON.stringify(items),
    });

    markPhotoAsDeleted("info", deletingItem);

    const nextPhotosForDay = items.filter((_, itemIndex) => itemIndex !== index);
    const nextInfoPhotos = { ...infoPhotos, [k]: nextPhotosForDay };
    setInfoPhotos(nextInfoPhotos);
    const { year, month, day } = parseScheduleKey(k);
    saveInfoPhotos(month, day, nextPhotosForDay, year);

    // 되돌리기 지원을 위해 Supabase Storage 파일은 즉시 삭제하지 않습니다.
    // 실제 파일 정리는 추후 별도 "완전 삭제/정리" 기능에서 처리합니다.
    if (deletingItem.storagePath) {
      console.info("Info photo removed locally only for undo support:", deletingItem.storagePath);
    }
  }

  function updateInfoPhotoExtraTag(k: string, index: number, extraTag: string) {
    const items = infoPhotos[k] || [];
    if (!items[index]) return;

    const nextPhotosForDay = items.map((item, itemIndex) =>
      itemIndex === index ? { ...item, extraTag } : item
    );
    const nextInfoPhotos = { ...infoPhotos, [k]: nextPhotosForDay };
    setInfoPhotos(nextInfoPhotos);
    const { year, month, day } = parseScheduleKey(k);
    saveInfoPhotos(month, day, nextPhotosForDay, year);
  }


  function infoPhotoMemoHiddenStorageKey(k: string, index: number, item: PhotoItem) {
    const identity = item.storagePath || item.url || item.name || String(index);
    return `iphone-calendar-2026-info-photo-memo-hidden-${k}-${identity}`;
  }

  function getInfoPhotoMemoHidden(k: string, index: number, item: PhotoItem) {
    if (item.memoHidden === true) return true;

    try {
      return localStorage.getItem(infoPhotoMemoHiddenStorageKey(k, index, item)) === "1";
    } catch {
      return false;
    }
  }

  function setInfoPhotoMemoHidden(k: string, index: number, item: PhotoItem, hidden: boolean) {
    try {
      const storageKey = infoPhotoMemoHiddenStorageKey(k, index, item);
      if (hidden) {
        localStorage.setItem(storageKey, "1");
      } else {
        localStorage.removeItem(storageKey);
      }
    } catch {
      // localStorage 사용 불가 환경에서는 화면 상태만 반영
    }
  }

  function saveInfoPhotoMemoToSupabase(item: PhotoItem, memo: string) {
    if (!isSupabaseConfigured || !supabase) return;

    if (item.id) {
      void supabase
        .from("info_photos")
        .update({ caption: memo })
        .eq("id", item.id)
        .then(({ error }) => {
          if (error) console.warn("Supabase info photo memo save error:", error.message);
        });
      return;
    }

    if (item.storagePath) {
      void supabase
        .from("info_photos")
        .update({ caption: memo })
        .eq("storage_path", item.storagePath)
        .then(({ error }) => {
          if (error) console.warn("Supabase info photo memo save error:", error.message);
        });
    }
  }

  function updateInfoPhotoMemo(k: string, index: number, memo: string) {
    const items = infoPhotos[k] || [];
    if (!items[index]) return;

    const normalizedMemo = normalizeInfoPhotoMemo(memo);
    const currentItem = items[index];

    setInfoPhotoMemoHidden(k, index, currentItem, false);

    const nextPhotosForDay = items.map((item, itemIndex) =>
      itemIndex === index ? { ...item, memo: normalizedMemo, memoHidden: false } : item
    );
    const nextInfoPhotos = { ...infoPhotos, [k]: nextPhotosForDay };
    setInfoPhotos(nextInfoPhotos);
    const { year, month, day } = parseScheduleKey(k);
    saveInfoPhotos(month, day, nextPhotosForDay, year);
    saveInfoPhotoMemoToSupabase(currentItem, normalizedMemo);
  }


  function clearInfoPhotoMemo(k: string, index: number) {
    const items = infoPhotos[k] || [];
    const targetItem = items[index];
    if (!targetItem) return;

    registerUndo({
      label: "정보보관소 메모 삭제",
      target: "infoPhotos",
      photoKey: k,
      previousData: JSON.stringify(items),
      previousInfoMemoHidden: JSON.stringify({
        [infoPhotoMemoHiddenStorageKey(k, index, targetItem)]: localStorage.getItem(infoPhotoMemoHiddenStorageKey(k, index, targetItem)),
      }),
    });

    setInfoPhotoMemoHidden(k, index, targetItem, true);

    const nextPhotosForDay = items.map((item, itemIndex) =>
      itemIndex === index ? { ...item, memo: "", extraTag: "", memoHidden: true } : item
    );
    const nextInfoPhotos = { ...infoPhotos, [k]: nextPhotosForDay };
    setInfoPhotos(nextInfoPhotos);
    const { year, month, day } = parseScheduleKey(k);
    saveInfoPhotos(month, day, nextPhotosForDay, year);
    saveInfoPhotoMemoToSupabase(targetItem, "");
  }

  async function handleInfoPhotoMenuAction(action: "view" | "delete" | "clearMemo" | "editMemo" | "prev" | "next") {
    if (!selectedInfoPhotoMenu) return;

    const { photoKey, index } = selectedInfoPhotoMenu;
    const items = infoPhotos[photoKey] || [];
    const targetItem = items[index];

    if (!targetItem) {
      setSelectedInfoPhotoMenu(null);
      return;
    }

    if (action === "view") {
      setOriginalImageUrl(targetItem.url);
      setSelectedInfoPhotoMenu(null);
      return;
    }

    if (action === "delete") {
      if (!window.confirm(`${index + 1}번째 사진을 삭제하시겠습니까?`)) return;
      await deleteInfoPhoto(photoKey, index);
      setSelectedInfoPhotoMenu(null);
      return;
    }

    if (action === "clearMemo") {
      if (!window.confirm(`${index + 1}번째 사진의 메모를 삭제하시겠습니까? 사진은 유지됩니다.`)) return;
      clearInfoPhotoMemo(photoKey, index);
      setSelectedInfoPhotoMenu(null);
      return;
    }

    if (action === "editMemo") {
      const nextMemo = window.prompt("사진 메모를 입력하세요:", normalizeInfoPhotoMemo(targetItem.memo));
      if (nextMemo === null) return;
      updateInfoPhotoMemo(photoKey, index, nextMemo);
      setSelectedInfoPhotoMenu(null);
      return;
    }

    if (action === "prev") {
      moveInfoPhoto(photoKey, index, -1);
      setSelectedInfoPhotoMenu(null);
      return;
    }

    if (action === "next") {
      moveInfoPhoto(photoKey, index, 1);
      setSelectedInfoPhotoMenu(null);
    }
  }

  function openInfoPhotoMenu(photoKey: string, index: number) {
    setSelectedInfoPhotoMenu({ photoKey, index });
  }

  function updateInfoPhotoSize(k: string, index: number, size: string) {
    const items = infoPhotos[k] || [];
    if (!items[index]) return;

    const nextPhotosForDay = items.map((item, itemIndex) =>
      itemIndex === index ? { ...item, size } : item
    );
    const nextInfoPhotos = { ...infoPhotos, [k]: nextPhotosForDay };
    setInfoPhotos(nextInfoPhotos);
    const { year, month, day } = parseScheduleKey(k);
    saveInfoPhotos(month, day, nextPhotosForDay, year);
  }


  function updateInfoPhotoMemoFrame(k: string, index: number, memoWidth: string, memoHeight: string) {
    const items = infoPhotos[k] || [];
    if (!items[index]) return;

    const nextPhotosForDay = items.map((item, itemIndex) =>
      itemIndex === index ? { ...item, memoWidth, memoHeight } : item
    );
    const nextInfoPhotos = { ...infoPhotos, [k]: nextPhotosForDay };
    setInfoPhotos(nextInfoPhotos);
    const { year, month, day } = parseScheduleKey(k);
    saveInfoPhotos(month, day, nextPhotosForDay, year);
  }

  function updateDiaryPhotoExtraTag(k: string, index: number, extraTag: string) {
    const items = photos[k] || [];
    if (!items[index]) return;

    const nextPhotosForDay = items.map((item, itemIndex) =>
      itemIndex === index ? { ...item, extraTag } : item
    );
    const nextPhotos = { ...photos, [k]: nextPhotosForDay };
    setPhotos(nextPhotos);
    const { year, month, day } = parseScheduleKey(k);
    savePhotos(month, day, nextPhotosForDay, calendarPhotos, calendarPhotoIndexes, year);
  }

  function updateDiaryPhotoMemo(k: string, index: number, memo: string) {
    const items = photos[k] || [];
    if (!items[index]) return;

    const nextPhotosForDay = items.map((item, itemIndex) =>
      itemIndex === index ? { ...item, memo } : item
    );
    const nextPhotos = { ...photos, [k]: nextPhotosForDay };
    setPhotos(nextPhotos);
    const { year, month, day } = parseScheduleKey(k);
    savePhotos(month, day, nextPhotosForDay, calendarPhotos, calendarPhotoIndexes, year);
  }

  function updateDiaryPhotoSize(k: string, index: number, size: string) {
    const items = photos[k] || [];
    if (!items[index]) return;

    const nextPhotosForDay = items.map((item, itemIndex) =>
      itemIndex === index ? { ...item, size } : item
    );
    const nextPhotos = { ...photos, [k]: nextPhotosForDay };
    setPhotos(nextPhotos);
    const { year, month, day } = parseScheduleKey(k);
    savePhotos(month, day, nextPhotosForDay, calendarPhotos, calendarPhotoIndexes, year);
  }


  function updateDiaryPhotoMemoFrame(k: string, index: number, memoWidth: string, memoHeight: string) {
    const items = photos[k] || [];
    if (!items[index]) return;

    const nextPhotosForDay = items.map((item, itemIndex) =>
      itemIndex === index ? { ...item, memoWidth, memoHeight } : item
    );
    const nextPhotos = { ...photos, [k]: nextPhotosForDay };
    setPhotos(nextPhotos);
    const { year, month, day } = parseScheduleKey(k);
    savePhotos(month, day, nextPhotosForDay, calendarPhotos, calendarPhotoIndexes, year);
  }

  function updateDiaryPhotoCardFrame(k: string, index: number, size: string, memoHeight: string) {
    const items = photos[k] || [];
    if (!items[index]) return;

    const nextPhotosForDay = items.map((item, itemIndex) =>
      itemIndex === index ? { ...item, size, memoWidth: size, memoHeight } : item
    );
    const nextPhotos = { ...photos, [k]: nextPhotosForDay };
    setPhotos(nextPhotos);
    const { year, month, day } = parseScheduleKey(k);
    savePhotos(month, day, nextPhotosForDay, calendarPhotos, calendarPhotoIndexes, year);
  }

  function updateInfoPhotoCardFrame(k: string, index: number, size: string, memoHeight: string) {
    const items = infoPhotos[k] || [];
    if (!items[index]) return;

    const nextPhotosForDay = items.map((item, itemIndex) =>
      itemIndex === index ? { ...item, size, memoWidth: size, memoHeight } : item
    );
    const nextInfoPhotos = { ...infoPhotos, [k]: nextPhotosForDay };
    setInfoPhotos(nextInfoPhotos);
    const { year, month, day } = parseScheduleKey(k);
    saveInfoPhotos(month, day, nextPhotosForDay, year);
  }

  function moveDiaryPhoto(k: string, index: number, direction: -1 | 1) {
    const items = photos[k] || [];
    const targetIndex = index + direction;
    if (!items[index] || targetIndex < 0 || targetIndex >= items.length) return;

    const { year, month, day } = parseScheduleKey(k);

    registerUndo({
      label: "일기장 사진 순서 변경",
      target: "diaryPhotos",
      photoKey: k,
      year,
      month,
      day,
      previousData: JSON.stringify(items),
      previousCalendarPhotos: JSON.stringify(calendarPhotos),
      previousCalendarPhotoIndexes: JSON.stringify(calendarPhotoIndexes),
    });

    const nextPhotosForDay = [...items];
    [nextPhotosForDay[index], nextPhotosForDay[targetIndex]] = [nextPhotosForDay[targetIndex], nextPhotosForDay[index]];
    const nextPhotos = { ...photos, [k]: nextPhotosForDay };
    setPhotos(nextPhotos);
    savePhotos(month, day, nextPhotosForDay, calendarPhotos, calendarPhotoIndexes, year);
  }

  function moveInfoPhoto(k: string, index: number, direction: -1 | 1) {
    const items = infoPhotos[k] || [];
    const targetIndex = index + direction;
    if (!items[index] || targetIndex < 0 || targetIndex >= items.length) return;

    const { year, month, day } = parseScheduleKey(k);

    registerUndo({
      label: "정보보관소 사진 순서 변경",
      target: "infoPhotos",
      photoKey: k,
      year,
      month,
      day,
      previousData: JSON.stringify(items),
    });

    const nextPhotosForDay = [...items];
    [nextPhotosForDay[index], nextPhotosForDay[targetIndex]] = [nextPhotosForDay[targetIndex], nextPhotosForDay[index]];
    const nextInfoPhotos = { ...infoPhotos, [k]: nextPhotosForDay };
    setInfoPhotos(nextInfoPhotos);
    saveInfoPhotos(month, day, nextPhotosForDay, year);
  }

  function startPhotoCardResize(
    event: React.PointerEvent<HTMLButtonElement>,
    photoType: "diary" | "info",
    photoKey: string,
    index: number,
    currentSize?: string,
    currentMemoHeight?: string
  ) {
    event.preventDefault();
    event.stopPropagation();

    const startX = event.clientX;
    const startY = event.clientY;
    const startSize = Number(currentSize || "360");
    const startHeight = Number(currentMemoHeight || "110");
    const minSize = 150;
    const maxSize = Math.min(980, Math.max(180, window.innerWidth - 32));
    const ratio = startHeight / Math.max(startSize, 1);

    const applyFrame = (nextClientX: number, nextClientY: number) => {
      const delta = Math.abs(nextClientX - startX) >= Math.abs(nextClientY - startY)
        ? nextClientX - startX
        : nextClientY - startY;
      const nextSize = Math.max(minSize, Math.min(maxSize, Math.round(startSize + delta)));
      const nextMemoHeight = Math.max(70, Math.min(420, Math.round(nextSize * ratio)));
      if (photoType === "diary") updateDiaryPhotoCardFrame(photoKey, index, String(nextSize), String(nextMemoHeight));
      if (photoType === "info") updateInfoPhotoCardFrame(photoKey, index, String(nextSize), String(nextMemoHeight));
    };

    const handlePointerMove = (moveEvent: PointerEvent) => applyFrame(moveEvent.clientX, moveEvent.clientY);
    const handlePointerUp = () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
      window.removeEventListener("pointercancel", handlePointerUp);
    };

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp);
    window.addEventListener("pointercancel", handlePointerUp);
  }

  function startPhotoFrameResize(
    event: React.PointerEvent<HTMLButtonElement>,
    photoType: "diary" | "info",
    photoKey: string,
    index: number,
    currentSize?: string
  ) {
    event.preventDefault();
    event.stopPropagation();

    const startX = event.clientX;
    const startSize = Number(currentSize || "360");
    const minSize = 120;
    const maxSize = Math.min(980, Math.max(160, window.innerWidth - 32));

    const applySize = (nextClientX: number) => {
      const delta = nextClientX - startX;
      const nextSize = Math.max(minSize, Math.min(maxSize, Math.round(startSize + delta)));
      if (photoType === "diary") updateDiaryPhotoSize(photoKey, index, String(nextSize));
      if (photoType === "info") updateInfoPhotoSize(photoKey, index, String(nextSize));
    };

    const handlePointerMove = (moveEvent: PointerEvent) => applySize(moveEvent.clientX);
    const handlePointerUp = () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
      window.removeEventListener("pointercancel", handlePointerUp);
    };

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp);
    window.addEventListener("pointercancel", handlePointerUp);
  }

  function startMemoFrameResize(
    event: React.PointerEvent<HTMLButtonElement>,
    photoType: "diary" | "info",
    photoKey: string,
    index: number,
    currentWidth?: string,
    currentHeight?: string
  ) {
    event.preventDefault();
    event.stopPropagation();

    const startX = event.clientX;
    const startY = event.clientY;
    const startWidth = Number(currentWidth || "360");
    const startHeight = Number(currentHeight || "110");
    const minWidth = 150;
    const maxWidth = Math.min(980, Math.max(180, window.innerWidth - 32));
    const minHeight = 72;
    const maxHeight = 560;

    const applyFrame = (nextClientX: number, nextClientY: number) => {
      const deltaX = nextClientX - startX;
      const deltaY = nextClientY - startY;
      const nextWidth = Math.max(minWidth, Math.min(maxWidth, Math.round(startWidth + deltaX)));
      const nextHeight = Math.max(minHeight, Math.min(maxHeight, Math.round(startHeight + deltaY)));
      if (photoType === "diary") updateDiaryPhotoMemoFrame(photoKey, index, String(nextWidth), String(nextHeight));
      if (photoType === "info") updateInfoPhotoMemoFrame(photoKey, index, String(nextWidth), String(nextHeight));
    };

    const handlePointerMove = (moveEvent: PointerEvent) => applyFrame(moveEvent.clientX, moveEvent.clientY);
    const handlePointerUp = () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
      window.removeEventListener("pointercancel", handlePointerUp);
    };

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp);
    window.addEventListener("pointercancel", handlePointerUp);
  }

  function saveSchedules(nextSchedules: Record<string, ScheduleItem[]>): Promise<boolean> {
    setSchedules(nextSchedules);
    writeScheduleStorage("iphone-calendar-2026-schedules", JSON.stringify(nextSchedules));
    // pending=true: 저장 중임을 표시 → 폴링이 Supabase로 덮어씌우는 것 방지
    writeScheduleStorage("iphone-calendar-schedule-pending", "true");
    scheduleLatestRef.current = nextSchedules;
    const gen = ++scheduleSaveGenRef.current;
    return saveSchedulesToSupabase(nextSchedules).then((success) => {
      // 더 최근 저장이 시작됐다면 그쪽 결과가 최종이므로 표시만 건너뛴다.
      if (success && gen === scheduleSaveGenRef.current) {
        writeScheduleStorage("iphone-calendar-schedule-pending", "false");
        // 저장 완료 시간 기록 → 저장 직후 폴링 스킵용
        writeScheduleStorage("iphone-calendar-schedule-saved-at", String(Date.now()));
      }
      // 실패 시 pending=true 유지 → 다음 앱 실행 시 로컬 데이터로 재시도
      return success;
    });
  }

  /** 일정 저장 결과를 입력 폼 아래에 표시한다. 더 최근 저장이 있으면 오래된 결과는 무시한다. */
  function trackScheduleSave(promise: Promise<boolean>, okText: string) {
    const gen = scheduleSaveGenRef.current;
    setScheduleNotice({ state: "saving", text: "저장 중…" });
    void promise.then((ok) => {
      if (gen !== scheduleSaveGenRef.current) return;
      setScheduleNotice(ok ? { state: "saved", text: okText } : { state: "error", text: "⚠ 서버 저장 실패 · 이 기기에 보관 중" });
    });
  }

  function retryScheduleSave() {
    const latest = scheduleLatestRef.current;
    if (!latest) return;
    trackScheduleSave(saveSchedules(latest), "✓ 저장됨");
  }

  function registerUndo(nextUndo: UndoState) {
    setUndoHistory(previousHistory => [nextUndo, ...previousHistory].slice(0, 2));
  }

  function beginDiaryTextUndoSession() {
    const currentKey = key(currentMonth, currentDay, currentYear);
    if (diaryEditStartRef.current?.key === currentKey) return;
    diaryEditStartRef.current = { key: currentKey, diaryText, voiceText };
  }

  function beginInfoTextUndoSession() {
    const currentKey = key(currentMonth, currentDay, currentYear);
    if (infoEditStartRef.current?.key === currentKey) return;
    infoEditStartRef.current = { key: currentKey, infoText };
  }

  function applyUndo() {
    const undoState = undoHistory[0];
    if (!undoState) return;

    const finishUndo = () => {
      setUndoHistory(previousHistory => previousHistory.slice(1));
    };

    try {
      if (undoState.target === "infoPhotos" && undoState.photoKey) {
        const restoredItems = JSON.parse(undoState.previousData) as PhotoItem[];
        const { year, month, day } = parseScheduleKey(undoState.photoKey);
        clearDeletedPhotoMarkers("info", restoredItems, year);
        const nextInfoPhotos = { ...infoPhotos, [undoState.photoKey]: restoredItems };
        setInfoPhotos(nextInfoPhotos);
        saveInfoPhotos(month, day, restoredItems, year);

        if (undoState.previousInfoMemoHidden) {
          const hiddenMap = JSON.parse(undoState.previousInfoMemoHidden) as Record<string, string | null>;
          Object.entries(hiddenMap).forEach(([storageKey, value]) => {
            if (value === null) localStorage.removeItem(storageKey);
            else localStorage.setItem(storageKey, value);
          });
        }

        finishUndo();
        void refreshAllInfoData();
        alert("정보보관소 사진 작업을 되돌렸습니다.");
        return;
      }

      if (undoState.target === "diaryPhotos" && undoState.photoKey && undoState.month && undoState.day) {
        const restoredItems = JSON.parse(undoState.previousData) as PhotoItem[];
        const restoredCalendarPhotos = undoState.previousCalendarPhotos
          ? JSON.parse(undoState.previousCalendarPhotos) as Record<string, string>
          : calendarPhotos;
        const restoredCalendarPhotoIndexes = undoState.previousCalendarPhotoIndexes
          ? JSON.parse(undoState.previousCalendarPhotoIndexes) as Record<string, number>
          : calendarPhotoIndexes;

        const { year } = parseScheduleKey(undoState.photoKey);
        clearDeletedPhotoMarkers("diary", restoredItems, year);
        const nextPhotos = { ...photos, [undoState.photoKey]: restoredItems };
        setPhotos(nextPhotos);
        setCalendarPhotos(restoredCalendarPhotos);
        setCalendarPhotoIndexes(restoredCalendarPhotoIndexes);
        savePhotos(undoState.month, undoState.day, restoredItems, restoredCalendarPhotos, restoredCalendarPhotoIndexes, year);

        finishUndo();
        alert("일기장 사진 작업을 되돌렸습니다.");
        return;
      }

      if (undoState.target === "diaryText" && undoState.month && undoState.day) {
        const restored = JSON.parse(undoState.previousData) as { diaryText: string; voiceText: string };
        setCurrentMonth(undoState.month);
        setCurrentDay(undoState.day);
        if (undoState.year) setCurrentYear(undoState.year);
        saveDiary(restored.diaryText || "", restored.voiceText || "", undoState.year);
        diaryEditStartRef.current = null;
        finishUndo();
        requestAnimationFrame(() => resizeTextareaToContent(diaryTextareaRef.current));
        alert("일기장 본문을 되돌렸습니다.");
        return;
      }

      if (undoState.target === "infoText" && undoState.month && undoState.day) {
        const restored = JSON.parse(undoState.previousData) as { infoText: string };
        setCurrentMonth(undoState.month);
        setCurrentDay(undoState.day);
        if (undoState.year) setCurrentYear(undoState.year);
        saveInfo(restored.infoText || "", undoState.year);
        infoEditStartRef.current = null;
        finishUndo();
        requestAnimationFrame(() => resizeTextareaToContent(infoTextareaRef.current));
        alert("정보보관소 본문을 되돌렸습니다.");
        return;
      }

      if (undoState.target === "infoTextCards" && undoState.month && undoState.day) {
        const restoredCards = JSON.parse(undoState.previousData) as InfoTextCard[];
        setCurrentMonth(undoState.month);
        setCurrentDay(undoState.day);
        if (undoState.year) setCurrentYear(undoState.year);
        saveInfoTextCards(undoState.month, undoState.day, restoredCards, undoState.year);
        finishUndo();
        void refreshAllInfoData();
        alert("정보보관소 글 카드를 되돌렸습니다.");
        return;
      }

      if (undoState.target === "schedules") {
        const restoredSchedules = JSON.parse(undoState.previousData) as Record<string, ScheduleItem[]>;
        saveSchedules(restoredSchedules);
        finishUndo();
        alert("캘린더 일정 작업을 되돌렸습니다.");
      }
    } catch (error) {
      console.warn("Undo restore error:", error);
      alert("되돌리기에 실패했습니다.");
    }
  }

  function scheduleFormDefaultDate() {
    return `${currentYear}-${pad(currentMonth)}-${pad(currentDay)}`;
  }

  function resetScheduleForm(date: string = scheduleFormDefaultDate()) {
    setScheduleTitle("");
    setScheduleStartDate(date);
    setScheduleStartTime("");
    setScheduleRepeat("없음");
    setScheduleColor("yellow");
    setScheduleEndDate("");
    setScheduleRemind("");
    clearScheduleExtras();
    scheduleCopySpanRef.current = 0;
    setEditingScheduleId(null);
  }

  /** 메모·사진 입력을 비운다 (아직 올리지 않은 사진 미리보기 주소도 해제). */
  function clearScheduleExtras() {
    setScheduleMemo("");
    setSchedulePhotos(prev => {
      prev.forEach(photo => { if (photo.file) URL.revokeObjectURL(photo.url); });
      return [];
    });
  }

  /** 일정에 붙일 사진을 추가한다 (저장할 때 서버에 올린다). */
  function addSchedulePhotoFiles(files: File[]) {
    const images = filterUploadImageFiles(files);
    if (!images.length) return;
    const room = MAX_SCHEDULE_PHOTOS - schedulePhotos.length;
    if (room <= 0) {
      setScheduleNotice({ state: "invalid", text: `사진은 한 일정에 ${MAX_SCHEDULE_PHOTOS}장까지 붙일 수 있습니다.` });
      return;
    }
    const accepted = images.slice(0, room);
    if (accepted.length < images.length) {
      setScheduleNotice({ state: "info", text: `${MAX_SCHEDULE_PHOTOS}장까지만 붙일 수 있어 ${accepted.length}장만 추가했습니다.` });
    }
    setSchedulePhotos(prev => [...prev, ...accepted.map(file => ({ url: URL.createObjectURL(file), file }))].slice(0, MAX_SCHEDULE_PHOTOS));
  }

  function removeSchedulePhoto(index: number) {
    setSchedulePhotos(prev => {
      const target = prev[index];
      if (target?.file) URL.revokeObjectURL(target.url);
      return prev.filter((_, i) => i !== index);
    });
  }

  /** 일정 사진 한 장을 diary-photos/schedules/<일정id>/ 에 올린다. 실패하면 null. */
  async function uploadSchedulePhoto(file: File, scheduleId: string): Promise<{ url: string; path: string } | null> {
    if (!isSupabaseConfigured || !supabase) return null;
    try {
      const small = await compressImageFile(file, { maxEdge: 1920, quality: 0.85, skipUnderBytes: 800_000 });
      const ext = small.type === "image/png" ? "png" : small.type === "image/webp" ? "webp" : "jpg";
      const path = `schedules/${scheduleId}/${Date.now()}-${Math.random().toString(36).slice(2, 6)}.${ext}`;
      const { error } = await supabase.storage.from("diary-photos").upload(path, small, {
        contentType: small.type || "image/jpeg",
        cacheControl: "31536000",
        upsert: false,
      });
      if (error) throw error;
      const { data } = supabase.storage.from("diary-photos").getPublicUrl(path);
      return { url: data.publicUrl, path };
    } catch (error) {
      console.warn("Supabase schedule photo upload error:", error instanceof Error ? error.message : error);
      return null;
    }
  }

  /** 날짜를 바꾸면(수정 중 종료일이 있으면) 종료일도 같은 만큼 옮긴다. */
  function handleScheduleDateChange(value: string) {
    const ymd = /^\d{4}-\d{2}-\d{2}$/;
    if (editingScheduleId && scheduleEndDate && ymd.test(value) && ymd.test(scheduleStartDate)) {
      setScheduleEndDate(addDaysToYmd(scheduleEndDate, daysBetweenYmd(scheduleStartDate, value)));
    }
    setScheduleStartDate(value);
  }

  /** 저장 버튼. 사진을 올리는 동안 다시 눌려도 한 번만 처리한다. */
  async function addSchedule() {
    if (scheduleSavingRef.current) return;
    scheduleSavingRef.current = true;
    try {
      await addScheduleInner();
    } finally {
      scheduleSavingRef.current = false;
    }
  }

  async function addScheduleInner() {
    const trimmedTitle = scheduleTitle.trim();
    if (!trimmedTitle) {
      setScheduleNotice({ state: "invalid", text: "일정 내용을 입력해 주세요." });
      scheduleTitleInputRef.current?.focus();
      return;
    }

    const date = /^\d{4}-\d{2}-\d{2}$/.test(scheduleStartDate) ? scheduleStartDate : scheduleFormDefaultDate();
    const [startYear, startMonth, startDay] = date.split("-").map(Number);
    const k = key(startMonth, startDay, startYear);

    // 수정이면 원래 일정을 모든 날짜에서 찾아 옮긴다(날짜를 바꿔도 사라지지 않게).
    let existing: ScheduleItem | undefined;
    if (editingScheduleId) {
      for (const items of Object.values(schedulesRef.current)) {
        existing = items.find(item => item.id === editingScheduleId);
        if (existing) break;
      }
    }
    // 종료일(기간)은 수정할 때만 입력한다. 비워 두면 하루 일정이고, 복사한 일정은 원래 기간을 이어받는다.
    let endDate = addDaysToYmd(date, editingScheduleId ? 0 : scheduleCopySpanRef.current);
    if (editingScheduleId && scheduleEndDate) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(scheduleEndDate) || scheduleEndDate < date) {
        setScheduleNotice({ state: "invalid", text: "종료일이 날짜보다 앞섭니다." });
        return;
      }
      endDate = scheduleEndDate;
    }
    const scheduleId = editingScheduleId || `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

    // 아직 올리지 않은 사진은 저장하기 전에 올린다. 하나라도 실패하면 저장하지 않고 입력을 그대로 둔다.
    let finalPhotos = schedulePhotos;
    if (schedulePhotos.some(photo => photo.file)) {
      const pendingCount = schedulePhotos.filter(photo => photo.file).length;
      setScheduleNotice({ state: "saving", text: `사진 ${pendingCount}장 올리는 중…` });
      const uploaded = await Promise.all(
        schedulePhotos.map(async (photo): Promise<SchedulePhoto> => {
          if (!photo.file) return photo;
          const result = await uploadSchedulePhoto(photo.file, scheduleId);
          if (!result) return photo;
          URL.revokeObjectURL(photo.url);
          return result;
        }),
      );
      finalPhotos = uploaded;
      setSchedulePhotos(uploaded);
      const failed = uploaded.filter(photo => photo.file).length;
      if (failed > 0) {
        setScheduleNotice({ state: "error", text: `사진 ${failed}장을 올리지 못했습니다. 인터넷 연결을 확인하고 다시 저장해 주세요. (입력한 내용은 그대로 있습니다)` });
        return;
      }
    }
    const savedPhotos = finalPhotos.filter(photo => photo.path).map(photo => ({ url: photo.url, path: photo.path as string }));
    const trimmedMemo = scheduleMemo.trim();

    const scheduleData: ScheduleItem = {
      id: scheduleId,
      title: trimmedTitle,
      startDate: date,
      startTime: scheduleStartTime,
      endDate,
      endTime: existing?.endTime || "",
      repeat: scheduleRepeat,
      color: scheduleColor,
      remind: scheduleRemind,
      ...(trimmedMemo ? { memo: trimmedMemo } : {}),
      ...(savedPhotos.length ? { photos: savedPhotos } : {}),
    };

    const currentSchedules = schedulesRef.current;
    const base: Record<string, ScheduleItem[]> = {};
    for (const [scheduleKey, items] of Object.entries(currentSchedules)) {
      const kept = editingScheduleId ? items.filter(item => item.id !== editingScheduleId) : items;
      if (kept.length) base[scheduleKey] = kept;
    }
    const nextSchedules = { ...base, [k]: [...(base[k] || []), scheduleData] };

    registerUndo({
      label: editingScheduleId ? "일정 수정" : "일정 추가",
      target: "schedules",
      previousData: JSON.stringify(currentSchedules),
    });

    const wasEditing = Boolean(editingScheduleId);
    trackScheduleSave(
      saveSchedules(nextSchedules),
      wasEditing ? "✓ 수정됨" : `✓ 저장됨 · ${trimmedTitle} · 이어서 입력하세요`,
    );

    if (wasEditing) {
      resetScheduleForm(date);
    } else {
      // 연속 입력: 내용·시간·반복만 비우고 날짜와 색은 그대로 둔다.
      scheduleCopySpanRef.current = 0;
      setScheduleTitle("");
      setScheduleStartTime("");
      setScheduleRepeat("없음");
      setScheduleRemind("");
      clearScheduleExtras();
    }
    window.setTimeout(() => scheduleTitleInputRef.current?.focus(), 0);
  }

  function editSchedule(item: ScheduleItem) {
    setEditingScheduleId(item.id);
    setScheduleTitle(item.title);
    setScheduleStartDate(item.startDate || scheduleFormDefaultDate());
    setScheduleStartTime(item.startTime || "");
    setScheduleRepeat(item.repeat || "없음");
    setScheduleColor(item.color || "yellow");
    setScheduleEndDate(item.endDate && item.startDate && item.endDate !== item.startDate ? item.endDate : "");
    setScheduleRemind(item.remind || "");
    setScheduleMemo(item.memo || "");
    setSchedulePhotos((item.photos || []).map(photo => ({ url: photo.url, path: photo.path })));
    scheduleCopySpanRef.current = 0;
    setScheduleNotice(null);
    setDiaryScheduleFormOpen(true);
    setDiaryScheduleBoxOpen(true);
    window.setTimeout(() => {
      const input = scheduleTitleInputRef.current;
      input?.scrollIntoView({ behavior: "smooth", block: "center" });
      input?.focus();
    }, 120);
  }

  /** 일정을 복사한다: 같은 내용으로 새 일정 입력 폼을 채워 두고, 날짜만 바꿔 저장하면 된다. */
  function copySchedule(item: ScheduleItem) {
    setEditingScheduleId(null);
    setScheduleTitle(item.title);
    setScheduleStartDate(item.startDate || scheduleFormDefaultDate());
    setScheduleStartTime(item.startTime || "");
    setScheduleRepeat(item.repeat || "없음");
    setScheduleColor(item.color || "yellow");
    setScheduleEndDate("");
    setScheduleRemind(item.remind || "");
    setScheduleMemo(item.memo || "");
    setSchedulePhotos((item.photos || []).map(photo => ({ url: photo.url, path: photo.path })));
    scheduleCopySpanRef.current = Math.max(0, daysBetweenYmd(item.startDate, item.endDate));
    setScheduleNotice({ state: "info", text: "복사했습니다 · 날짜를 바꿔 저장하세요" });
    setDiaryScheduleFormOpen(true);
    setDiaryScheduleBoxOpen(true);
    window.setTimeout(() => {
      const input = scheduleTitleInputRef.current;
      input?.scrollIntoView({ behavior: "smooth", block: "center" });
      input?.focus();
    }, 120);
  }

  function cancelScheduleEdit() {
    resetScheduleForm();
    setScheduleNotice(null);
  }

  function openDiaryScheduleForm() {
    resetScheduleForm();
    setScheduleNotice(null);
    setDiaryScheduleFormOpen(true);
    window.setTimeout(() => scheduleTitleInputRef.current?.focus(), 120);
  }

  function openScheduleEditorForItem(item: ScheduleItem, month: number, day: number) {
    setCurrentMonth(month);
    setCurrentDay(day);
    editSchedule(item);
    setView("schedule");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function deleteSchedule(scheduleId: string) {
    if (!window.confirm("이 일정을 지울까요?")) return;
    const nextSchedules: Record<string, ScheduleItem[]> = {};
    for (const [scheduleKey, items] of Object.entries(schedules)) {
      const kept = items.filter(item => item.id !== scheduleId);
      if (kept.length) nextSchedules[scheduleKey] = kept;
    }

    registerUndo({
      label: "일정 삭제",
      target: "schedules",
      previousData: JSON.stringify(schedules),
    });

    trackScheduleSave(saveSchedules(nextSchedules), "✓ 삭제됨");

    if (editingScheduleId === scheduleId) cancelScheduleEdit();
  }


  function savePhotos(month: number, day: number, nextPhotos: PhotoItem[], nextCalendarPhotos: Record<string, string>, nextCalendarPhotoIndexes = calendarPhotoIndexes, year: number = currentYear) {
    const okPhotos = setLocalStorageSafely(storageKey("photos", month, day, year), JSON.stringify(nextPhotos));
    const okCalendar = setLocalStorageSafely("iphone-diary-2026-calendar-photos", JSON.stringify(nextCalendarPhotos));
    const okIndexes = setLocalStorageSafely("iphone-diary-2026-calendar-photo-indexes", JSON.stringify(nextCalendarPhotoIndexes));
    return okPhotos && okCalendar && okIndexes;
  }

  async function savePhotoFiles(files: File[]) {
    if (!files.length) return;

    const k = key(currentMonth, currentDay, currentYear);
    const previousItems = photos[k] || [];
    const previousCalendarPhotos = { ...calendarPhotos };
    const previousCalendarPhotoIndexes = { ...calendarPhotoIndexes };
    const newItems: PhotoItem[] = [];

    for (const [offset, file] of files.entries()) {
      const sortOrder = previousItems.length + offset;
      const uploadedItem = await uploadPhotoToSupabase(file, "diary-photos", currentMonth, currentDay, sortOrder, currentYear);

      if (uploadedItem) {
        newItems.push(uploadedItem);
        await saveDiaryPhotoRecordToSupabase(currentMonth, currentDay, uploadedItem, sortOrder, previousItems.length === 0 && offset === 0, currentYear);
      } else {
        newItems.push({
          url: await makeOptimizedImageDataUrl(file),
          name: file.name,
          tag: tag(currentMonth, currentDay, currentYear),
          extraTag: "",
          memo: "",
          size: "360",
          memoWidth: "360",
          memoHeight: "110",
        });
      }
    }

    if (!newItems.length) return;

    registerUndo({
      label: "일기장 사진 추가",
      target: "diaryPhotos",
      photoKey: k,
      year: currentYear,
      month: currentMonth,
      day: currentDay,
      previousData: JSON.stringify(previousItems),
      previousCalendarPhotos: JSON.stringify(previousCalendarPhotos),
      previousCalendarPhotoIndexes: JSON.stringify(previousCalendarPhotoIndexes),
    });

    const nextPhotosForDay = [...previousItems, ...newItems];
    const nextPhotos = { ...photos, [k]: nextPhotosForDay };
    const nextCalendarPhotos = { ...calendarPhotos };
    const nextCalendarPhotoIndexes = { ...calendarPhotoIndexes };

    if (!nextCalendarPhotos[k]) {
      nextCalendarPhotos[k] = await makeCalendarThumbDataUrl(newItems[0].url);
      nextCalendarPhotoIndexes[k] = previousItems.length;
    }

    setPhotos(nextPhotos);
    setCalendarPhotos(nextCalendarPhotos);
    setCalendarPhotoIndexes(nextCalendarPhotoIndexes);
    const savedLocally = savePhotos(currentMonth, currentDay, nextPhotosForDay, nextCalendarPhotos, nextCalendarPhotoIndexes, currentYear);
    // 서버에 못 올라가 이 기기에만 있어야 하는 사진인데 기기에도 못 넣은 경우에만 알린다
    if (!savedLocally && newItems.some(item => item.url.startsWith("data:"))) {
      alert("사진을 서버에 올리지 못했고, 이 기기 저장 공간도 가득 차 사진을 보관하지 못했습니다. 인터넷 연결을 확인한 뒤 다시 넣어 주세요.");
    }
  }

  async function addPhotos(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files || []) as File[];
    await savePhotoFiles(files);
    event.target.value = "";
  }

  async function handlePhotoPaste(event: ClipboardEvent<HTMLDivElement>) {
    const pastedFiles = (Array.from(event.clipboardData.items) as DataTransferItem[])
      .filter(item => item.type.startsWith("image/"))
      .map(item => item.getAsFile())
      .filter((file): file is File => Boolean(file));

    if (!pastedFiles.length) return;
    event.preventDefault();
    await savePhotoFiles(pastedFiles);
  }

  async function setCalendarPhoto(k: string, index: number) {
    const items = photos[k] || [];
    if (!items[index]) return;
    const nextCalendarPhotos = { ...calendarPhotos, [k]: await makeCalendarThumbDataUrl(items[index].url) };
    const nextCalendarPhotoIndexes = { ...calendarPhotoIndexes, [k]: index };
    setCalendarPhotos(nextCalendarPhotos);
    setCalendarPhotoIndexes(nextCalendarPhotoIndexes);
    const { year, month, day } = parseScheduleKey(k);
    savePhotos(month, day, items, nextCalendarPhotos, nextCalendarPhotoIndexes, year);

    if (isSupabaseConfigured && supabase && items[index].storagePath) {
      const targetDate = entryDate(month, day, year);
      const { error: clearError } = await supabase
        .from("diary_photos")
        .update({ is_calendar_photo: false })
        .eq("entry_date", targetDate);
      if (clearError) console.warn("Supabase calendar photo clear error:", clearError.message);

      const { error: setError } = await supabase
        .from("diary_photos")
        .update({ is_calendar_photo: true })
        .eq("storage_path", items[index].storagePath);
      if (setError) console.warn("Supabase calendar photo set error:", setError.message);
    }

    alert("선택한 사진을 월간 캘린더에 붙였습니다.");
  }

  /** 본문에 넣은 사진을 이 날짜의 캘린더 대표 사진으로 지정한다. */
  async function setCalendarPhotoFromBody(rawSrc: string, img?: HTMLImageElement | null) {
    let src = rawSrc;
    const k = key(currentMonth, currentDay, currentYear);
    const targetDate = entryDate(currentMonth, currentDay, currentYear);

    if (!isSupabaseConfigured || !supabase) {
      alert("서버에 연결되어 있지 않아 대표 사진을 지정하지 못했습니다.");
      return;
    }

    // 예전 방식으로 글 안에 직접 들어 있는 사진(data:)은 사진 보관함에 올린 뒤 본문 주소도 바꿔 둔다.
    if (/^data:image\//i.test(src)) {
      const blob = dataUrlToBlob(src);
      const uploaded = await uploadPhotoToSupabase(
        new File([blob], "body-photo.jpg", { type: blob.type || "image/jpeg" }),
        "diary-photos",
        currentMonth,
        currentDay,
        BODY_PHOTO_REP_SORT_ORDER,
        currentYear,
      );
      if (!uploaded?.url) {
        alert("사진을 사진 보관함에 올리지 못해 대표로 지정하지 못했습니다. 잠시 뒤 다시 시도해 주세요.");
        return;
      }
      src = uploaded.url;
      if (img && img.isConnected) {
        img.setAttribute("src", src);
        // 본문 저장이 새 주소로 다시 되도록 입력이 있었음을 알린다.
        img.closest("[data-rep-photo]")?.dispatchEvent(new Event("input", { bubbles: true }));
      }
    }

    const marker = "/storage/v1/object/public/diary-photos/";
    const markerIndex = src.indexOf(marker);
    if (!/^https?:/i.test(src) || markerIndex < 0) {
      alert("대표로 지정할 수 없는 사진입니다. (일기 사진 보관함에 올라간 사진만 지정할 수 있습니다.)");
      return;
    }
    const storagePath = decodeURIComponent(src.slice(markerIndex + marker.length).split("?")[0]);

    // 먼저 새 대표를 켜고, 그다음 같은 날의 나머지 대표를 끈다(중간에 실패해도 대표가 없어지지 않게).
    const { data: updated, error: setError } = await supabase
      .from("diary_photos")
      .update({ is_calendar_photo: true })
      .eq("storage_path", storagePath)
      .select("id");
    if (setError) {
      console.warn("Supabase calendar photo set error:", setError.message);
      alert("대표 사진을 지정하지 못했습니다. 잠시 뒤 다시 시도해 주세요.");
      return;
    }
    if (!updated || updated.length === 0) {
      const { error: insertError } = await supabase.from("diary_photos").insert({
        entry_date: targetDate,
        storage_path: storagePath,
        public_url: src,
        sort_order: BODY_PHOTO_REP_SORT_ORDER,
        is_calendar_photo: true,
      });
      if (insertError) {
        console.warn("Supabase calendar photo insert error:", insertError.message);
        alert("대표 사진을 지정하지 못했습니다. 잠시 뒤 다시 시도해 주세요.");
        return;
      }
    }
    const { error: clearError } = await supabase
      .from("diary_photos")
      .update({ is_calendar_photo: false })
      .eq("entry_date", targetDate)
      .neq("storage_path", storagePath);
    if (clearError) console.warn("Supabase calendar photo clear error:", clearError.message);

    const nextCalendarPhotos = { ...calendarPhotos, [k]: src };
    const nextCalendarPhotoIndexes = { ...calendarPhotoIndexes, [k]: BODY_PHOTO_REP_SORT_ORDER };
    setCalendarPhotos(nextCalendarPhotos);
    setCalendarPhotoIndexes(nextCalendarPhotoIndexes);
    setLocalStorageSafely("iphone-diary-2026-calendar-photos", JSON.stringify(nextCalendarPhotos));
    setLocalStorageSafely("iphone-diary-2026-calendar-photo-indexes", JSON.stringify(nextCalendarPhotoIndexes));
    alert("이 사진을 캘린더 대표 사진으로 지정했습니다.");
  }
  repPhotoHandlerRef.current = (src: string, img?: HTMLImageElement | null) => {
    void setCalendarPhotoFromBody(src, img);
  };

  function openCalendarPhotoOriginal(k: string) {
    const { year, month, day } = parseScheduleKey(k);
    const dayItems = photos[k] || (() => {
      try {
        const raw = localStorage.getItem(storageKey("photos", month, day, year));
        return raw ? JSON.parse(raw) as PhotoItem[] : [];
      } catch {
        return [];
      }
    })();
    const selectedIndex = calendarPhotoIndexes[k] ?? 0;
    const original = dayItems[selectedIndex]?.url || calendarPhotos[k] || dayItems[0]?.url;
    if (original) setOriginalImageUrl(original);
  }

  async function deletePhoto(k: string, index: number) {
    const items = photos[k] || [];
    if (!items[index]) return;

    const deletingItem = items[index];
    const deletedUrl = deletingItem.url;
    const { year, month, day } = parseScheduleKey(k);

    registerUndo({
      label: "일기장 사진 삭제",
      target: "diaryPhotos",
      photoKey: k,
      month,
      day,
      year,
      previousData: JSON.stringify(items),
      previousCalendarPhotos: JSON.stringify(calendarPhotos),
      previousCalendarPhotoIndexes: JSON.stringify(calendarPhotoIndexes),
    });

    const nextPhotosForDay = items.filter((_, itemIndex) => itemIndex !== index);
    const nextPhotos = { ...photos, [k]: nextPhotosForDay };
    const nextCalendarPhotos = { ...calendarPhotos };

    const nextCalendarPhotoIndexes = { ...calendarPhotoIndexes };
    const selectedIndex = nextCalendarPhotoIndexes[k];

    if (selectedIndex === index || nextCalendarPhotos[k] === deletedUrl) {
      if (nextPhotosForDay[0]) {
        nextCalendarPhotos[k] = nextPhotosForDay[0].url;
        nextCalendarPhotoIndexes[k] = 0;
      } else {
        delete nextCalendarPhotos[k];
        delete nextCalendarPhotoIndexes[k];
      }
    } else if (typeof selectedIndex === "number" && selectedIndex > index) {
      nextCalendarPhotoIndexes[k] = selectedIndex - 1;
    }

    markPhotoAsDeleted("diary", deletingItem);

    setPhotos(nextPhotos);
    setCalendarPhotos(nextCalendarPhotos);
    setCalendarPhotoIndexes(nextCalendarPhotoIndexes);
    savePhotos(month, day, nextPhotosForDay, nextCalendarPhotos, nextCalendarPhotoIndexes, year);

    // 되돌리기 지원을 위해 Supabase Storage 파일은 즉시 삭제하지 않습니다.
    // 실제 파일 정리는 추후 별도 "완전 삭제/정리" 기능에서 처리합니다.
    if (deletingItem.storagePath) {
      console.info("Diary photo removed locally only for undo support:", deletingItem.storagePath);
    }
  }

  function openDiaryOriginalPhoto(photoKey: string, index: number) {
    const item = photos[photoKey]?.[index];
    if (!item) return;
    setOriginalImageUrl(item.url);
    setOriginalImageTarget({ type: "diary", photoKey, index });
  }

  function closeOriginalImage() {
    setOriginalImageUrl("");
    setOriginalImageTarget(null);
  }

  async function deleteOriginalDiaryPhoto() {
    if (!originalImageTarget || originalImageTarget.type !== "diary") return;
    const itemNumber = originalImageTarget.index + 1;
    if (!window.confirm(`${itemNumber}번째 사진을 삭제할까요?`)) return;
    await deletePhoto(originalImageTarget.photoKey, originalImageTarget.index);
    closeOriginalImage();
  }

  async function pastePhotoFromClipboard() {
    try {
      const clipboard = navigator.clipboard as Clipboard & { read?: () => Promise<ClipboardItem[]> };
      if (!clipboard.read) {
        alert("이 브라우저에서는 이미지 붙여넣기를 지원하지 않습니다. 사진 가져오기를 사용해 주세요.");
        return;
      }

      const clipboardItems = await clipboard.read();
      const files: File[] = [];

      for (const item of clipboardItems) {
        const imageType = item.types.find(type => type.startsWith("image/"));
        if (!imageType) continue;
        const blob = await item.getType(imageType);
        files.push(new File([blob], `pasted_${Date.now()}.png`, { type: imageType }));
      }

      if (!files.length) {
        alert("클립보드에 이미지 데이터가 없습니다. Safari에서 이미지를 복사한 경우, 아래 붙여넣기 영역을 길게 눌러 붙여넣기를 선택해 주세요.");
        return;
      }

      await savePhotoFiles(files);
    } catch {
      alert("아이폰 Safari에서는 이미지 붙여넣기가 제한될 수 있습니다. 복사한 이미지가 붙지 않으면 사진 가져오기를 사용해 주세요.");
    }
  }

  function getSupportedAudioMimeType() {
    if (typeof MediaRecorder === "undefined" || !MediaRecorder.isTypeSupported) return "";
    const candidates = [
      "audio/mp4;codecs=mp4a.40.2",
      "audio/mp4",
      "audio/mpeg",
      "audio/aac",
      "audio/webm;codecs=opus",
      "audio/webm",
    ];
    return candidates.find(type => MediaRecorder.isTypeSupported(type)) || "";
  }

  function getAudioExtension(type: string) {
    const lowered = type.toLowerCase();
    if (lowered.includes("mpeg") || lowered.includes("mp3")) return "mp3";
    if (lowered.includes("mp4") || lowered.includes("m4a") || lowered.includes("aac")) return "m4a";
    if (lowered.includes("webm")) return "webm";
    return "m4a";
  }

  function normalizeAudioFileName(file: File) {
    const extension = getAudioExtension(file.type || file.name);
    const originalName = file.name || `diary_voice_${pad(currentMonth)}_${pad(currentDay)}.${extension}`;
    const hasSupportedExtension = /\.(m4a|mp3|mp4|aac|webm)$/i.test(originalName);
    return hasSupportedExtension ? originalName : `diary_voice_${pad(currentMonth)}_${pad(currentDay)}.${extension}`;
  }

  async function startRecording() {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      alert("현재 브라우저에서는 웹앱 직접 녹음이 지원되지 않습니다. 아이폰의 음성메모 앱으로 녹음한 뒤 '음성파일 가져오기'를 사용해 주세요.");
      setVoiceStatus("직접 녹음 미지원 - 음성파일 가져오기 사용");
      return;
    }

    const currentRecorder = mediaRecorderRef.current;
    if (currentRecorder && currentRecorder.state === "recording") {
      setVoiceStatus("이미 녹음 중...");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      audioChunksRef.current = [];
      if (audioUrl) URL.revokeObjectURL(audioUrl);
      setAudioUrl("");
      setLastAudioFile(null);
      setVoiceStatus("녹음 중...");

      const mimeType = getSupportedAudioMimeType();
      const options = mimeType ? { mimeType } : undefined;
      const mediaRecorder = new MediaRecorder(stream, options);
      mediaRecorderRef.current = mediaRecorder;

      mediaRecorder.ondataavailable = event => {
        if (event.data && event.data.size > 0) audioChunksRef.current.push(event.data);
      };

      mediaRecorder.onerror = () => {
        stream.getTracks().forEach(track => track.stop());
        setVoiceStatus("녹음 오류 - 음성파일 가져오기 권장");
        alert("아이폰 Safari에서 직접 녹음 오류가 발생했습니다. 음성메모 앱으로 녹음한 뒤 '음성파일 가져오기'를 사용해 주세요.");
      };

      mediaRecorder.onstop = () => {
        stream.getTracks().forEach(track => track.stop());

        if (!audioChunksRef.current.length) {
          setVoiceStatus("녹음 데이터 없음 - 다시 시도");
          return;
        }

        const finalType = mediaRecorder.mimeType || mimeType || "audio/mp4";
        const blob = new Blob(audioChunksRef.current, { type: finalType });
        const ext = getAudioExtension(finalType);
        const file = new File([blob], `diary_voice_${pad(currentMonth)}_${pad(currentDay)}.${ext}`, { type: finalType });
        setLastAudioFile(file);
        setAudioUrl(URL.createObjectURL(blob));
        setVoiceStatus(`${tag(currentMonth, currentDay)} 녹음 완료`);
      };

      mediaRecorder.start(1000);
    } catch (error) {
      const message = error instanceof Error ? error.name : "UnknownError";
      alert(`마이크 권한 또는 브라우저 녹음 오류입니다. (${message})
아이폰 설정에서 Safari 마이크 권한을 확인하거나, 음성메모 앱으로 녹음 후 '음성파일 가져오기'를 사용해 주세요.`);
      setVoiceStatus("마이크 권한/녹음 오류");
    }
  }

  function stopRecording() {
    const recorder = mediaRecorderRef.current;
    if (!recorder || recorder.state === "inactive") {
      setVoiceStatus(lastAudioFile ? "녹음 완료" : "녹음 중 아님");
      return;
    }

    try {
      if (recorder.state === "recording") recorder.requestData();
      recorder.stop();
      setVoiceStatus("녹음 정리 중...");
    } catch {
      setVoiceStatus("녹음 정지 오류");
    }
  }

  function importVoiceFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;

    const supportedAudio = /\.(m4a|mp3|mp4|aac|webm)$/i.test(file.name) || ["audio/mp4", "audio/x-m4a", "audio/mpeg", "audio/mp3", "audio/aac", "audio/webm"].includes(file.type);
    if (!supportedAudio) {
      alert("m4a, mp3 형식의 음성파일을 권장합니다. 이 파일은 일부 기기에서 재생되지 않을 수 있습니다.");
    }

    if (audioUrl) URL.revokeObjectURL(audioUrl);
    const normalizedFile = new File([file], normalizeAudioFileName(file), { type: file.type || "audio/mp4" });
    const url = URL.createObjectURL(normalizedFile);
    setLastAudioFile(normalizedFile);
    setAudioUrl(url);
    setVoiceStatus(`${tag(currentMonth, currentDay)} ${normalizedFile.name} 가져옴`);
    event.target.value = "";
  }

  function saveVoiceMemoFile() {
    if (!lastAudioFile) {
      alert("저장할 음성 파일이 없습니다. 먼저 녹음하거나 음성파일을 가져와 주세요.");
      return;
    }

    const url = URL.createObjectURL(lastAudioFile);
    const link = document.createElement("a");
    link.href = url;
    link.download = normalizeAudioFileName(lastAudioFile);
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    setVoiceStatus("음성 파일 저장 실행");
  }

  function deleteVoiceMemo() {
    if (!audioUrl && !lastAudioFile) {
      alert("삭제할 녹음 파일이 없습니다.");
      return;
    }

    if (audioUrl) {
      URL.revokeObjectURL(audioUrl);
    }
    setAudioUrl("");
    setLastAudioFile(null);
    audioChunksRef.current = [];
    setVoiceStatus("녹음 파일 삭제됨");
  }

  async function shareVoiceMemoToIphoneMemo() {
    if (!lastAudioFile) {
      alert("먼저 음성 메모를 녹음해 주세요.");
      return;
    }

    const memoText = `${tag(currentMonth, currentDay)} 2026. ${pad(currentMonth)}. ${pad(currentDay)} (${getWeekday(currentMonth, currentDay)})\n\n음성 메모 파일을 첨부합니다.\n\n받아쓰기 정리:\n${voiceText || ""}`;
    const nav = navigator as Navigator & { canShare?: (data: ShareData) => boolean };

    if (nav.canShare?.({ files: [lastAudioFile] }) && navigator.share) {
      try {
        await navigator.share({ title: `${tag(currentMonth, currentDay)} 음성 메모`, text: memoText, files: [lastAudioFile] });
        setVoiceStatus("공유창 열림 - 메모 선택");
      } catch {
        setVoiceStatus("공유 취소 또는 실패");
      }
      return;
    }

    saveVoiceMemoFile();
    setVoiceStatus("공유 미지원 - 파일 저장 실행");
  }

  function CalendarView() {
    const first = new Date(currentYear, currentMonth - 1, 1).getDay();
    const infoByDay = groupInformationEntriesByDay(informationItems, currentYear, currentMonth);
    const cells = [];
    const monthDays = getDaysInMonth(currentYear, currentMonth);
    const inSupportedRange = (y: number, m: number) => y >= 2026 && y <= 2036 && !(y === 2026 && m < 5);

    /** 앞뒤 달 날짜 칸(아이폰에서만 보인다). 숫자·음력·일정 막대만 보여 준다. */
    const renderAdjacentDay = (cellYear: number, cellMonth: number, cellDay: number, col: number, afterMonth: boolean) => {
      const adjacentKey = key(cellMonth, cellDay, cellYear);
      const adjacentSchedules = getVisibleSchedulesForDay(displaySchedules, cellMonth, cellDay, cellYear);
      const lunar = lunarLabel(cellYear, cellMonth, cellDay);
      return (
        <div
          className={`day adjacent col-${col}${afterMonth ? " month-first-row" : ""}${afterMonth && cellDay === 1 ? " month-first-day" : ""}`}
          key={`adjacent-${adjacentKey}-${cellYear}`}
        >
          <button
            type="button"
            className="day-hit"
            onClick={() => openDiary(cellMonth, cellDay, cellYear)}
            aria-label={`${cellMonth}월 ${cellDay}일 일기장으로 이동`}
          />
          <div className="day-top">
            {cellDay === 1 ? <span className="calendar-month-flag">{cellMonth}월</span> : <span className="num">{cellDay}</span>}
          </div>
          {lunar ? <div className="calendar-lunar">{lunar}</div> : null}
          {adjacentSchedules.length > 0 && (
            <div className="schedule-chip-list">
              {adjacentSchedules.slice(0, 5).map(item => (
                <div className={`schedule-chip schedule-chip-button schedule-${item.color}${isPartnerRestItem(item) ? " schedule-chip-partner-rest" : ""}`} key={`${item.id}-${cellMonth}-${cellDay}`}>
                  <span className="schedule-chip-title">{item.title}</span>
                </div>
              ))}
              {adjacentSchedules.length > 5 && <div className="schedule-more">···</div>}
            </div>
          )}
        </div>
      );
    };

    for (let i = 0; i < first; i++) cells.push(<div key={`empty-${i}`} className="day empty" />);
    {
      const prevMonth = currentMonth === 1 ? 12 : currentMonth - 1;
      const prevYear = currentMonth === 1 ? currentYear - 1 : currentYear;
      if (first > 0 && inSupportedRange(prevYear, prevMonth)) {
        const prevDays = getDaysInMonth(prevYear, prevMonth);
        for (let i = 0; i < first; i++) {
          cells.push(renderAdjacentDay(prevYear, prevMonth, prevDays - first + 1 + i, i, false));
        }
      }
    }

    for (let day = 1; day <= monthDays; day++) {
      const k = key(currentMonth, day, currentYear);
      const col = (first + day - 1) % 7;
      const dayInfoItems = infoByDay[`${currentYear}-${pad(currentMonth)}-${pad(day)}`] || [];
      const manuallyRed = (redDates[currentMonth] || []).includes(day);
      const redMarked = manuallyRed;
      const isToday = todayDefault.month === currentMonth && todayDefault.day === day && todayDefault.year === currentYear;
      const daySchedules = getVisibleSchedulesForDay(displaySchedules, currentMonth, day, currentYear);
      const dayMarks = calendarMarks[k] || [];
      const pairLabel = showPartnerShifts ? getDualPairLabel(opsShiftOn(k), partnerCodeOn(currentMonth, day, currentYear)) : null;
      const isSelected = currentDay === day;
      const dayTodoKey = todoDateKey(currentYear, currentMonth, day);
      const dayTodo = todoCounts[dayTodoKey];
      cells.push(
        <div className={`day col-${col} ${redMarked ? "holiday-day" : ""} ${isToday ? "today-day" : ""} ${isSelected ? "selected-day" : ""} ${first + day - 1 < 7 ? "month-first-row" : ""} ${day === 1 ? "month-first-day" : ""}`} key={k}>
          <button
            type="button"
            className="day-hit"
            onClick={() => openDiary(currentMonth, day)}
            aria-label={`${currentMonth}월 ${day}일 일기장으로 이동`}
          />
          <div className="day-top">
            {day === 1 && !isToday ? <span className="calendar-month-flag">{currentMonth}월</span> : null}
            <span className={`num ${redMarked ? "num-red" : ""} ${isToday ? "today-num" : ""} ${day === 1 ? "is-month-first" : ""}`}>{day}</span>
            {todosReady && dayTodo && (dayTodo.left > 0 || dayTodo.done > 0) ? (
              <button
                type="button"
                className={`todo-day-badge ${dayTodo.left > 0 ? "is-left" : "is-done"}${todoPanelDate === dayTodoKey ? " is-open" : ""}`}
                onClick={(event) => {
                  event.stopPropagation();
                  setTodoPanelDate(prev => (prev === dayTodoKey ? null : dayTodoKey));
                }}
                aria-label={`${currentMonth}월 ${day}일 할 일 ${dayTodo.left > 0 ? `${dayTodo.left}개 남음` : "모두 끝냄"} · 달력 아래에 보기`}
              >
                {dayTodo.left > 0 ? `☐${dayTodo.left}` : "✓"}
              </button>
            ) : null}
            {dayMarks.length > 0 && (
              <div className="calendar-mark-list" aria-label={`${currentMonth}월 ${day}일 표시`}>
                {dayMarks.slice(0, 4).map(mark => (
                  <span
                    key={`${mark.type}-${mark.plus}`}
                    className={`calendar-mark calendar-mark-${calendarMarkClassSuffix(mark.type)}`}
                  >
                    {mark.plus ? <span className="calendar-mark-like" aria-label="리더">👍</span> : null}{calendarMarkLabels[mark.type]}
                  </span>
                ))}
              </div>
            )}
          </div>
          {holidays[k] && <div className="holiday">{holidays[k]}</div>}
          {(() => {
            const lunar = lunarLabel(currentYear, currentMonth, day);
            return lunar ? <div className="calendar-lunar">{lunar}</div> : null;
          })()}
          {dayInfoItems.length > 0 && (
            <div className="information-chip-list" aria-label={`${currentMonth}월 ${day}일 정보함 항목`}>
              {dayInfoItems.slice(0, 3).map(item => (
                <a
                  key={item.id}
                  className={`information-chip ${item.important ? "information-chip-important" : ""} ${item.checked ? "information-chip-checked" : ""}`}
                  href={getInformationAppItemUrl(item.id)}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(event) => event.stopPropagation()}
                  title={`${item.title}${item.checked ? " (완료)" : ""}`}
                >
                  {item.important ? "⭐" : "📌"} {item.title}
                </a>
              ))}
            </div>
          )}
          <div className={`thumb ${calendarPhotos[k] ? "" : "empty-thumb"}`}>
            {calendarPhotos[k] ? (
              <button
                type="button"
                className="calendar-thumb-button"
                onClick={(event) => {
                  event.stopPropagation();
                  openCalendarPhotoOriginal(k);
                }}
                aria-label={`${currentMonth}월 ${day}일 대표 사진 원본 보기`}
              >
                <img src={calendarPhotos[k]} alt="캘린더 대표 사진" />
              </button>
            ) : null}
          </div>
          {(daySchedules.length > 0 || pairLabel) && (
            <div className="schedule-chip-list">
              {pairLabel && <div className="schedule-chip pair-chip">{pairLabel}</div>}
              {daySchedules.slice(0, 5).map(item => (
                <button
                  type="button"
                  className={`schedule-chip schedule-${item.color} schedule-chip-button${isPartnerRestItem(item) ? " schedule-chip-partner-rest" : ""}`}
                  key={`${item.id}-${day}`}
                  onClick={(event) => {
                    event.stopPropagation();
                    openScheduleEditorForItem(item, currentMonth, day);
                  }}
                  aria-label={`${item.title} 일정 수정`}
                >
                  <span className="schedule-chip-title">{item.title}</span>
                  {item.startTime && !isPartnerScheduleItem(item) && <span className="schedule-chip-time">{item.startTime}</span>}
                </button>
              ))}
              {daySchedules.length > 5 && <div className="schedule-more" aria-label={`일정 ${daySchedules.length - 5}개 더 있음`}>···</div>}
            </div>
          )}
        </div>
      );
    }

    {
      const total = first + monthDays;
      const trailing = (7 - (total % 7)) % 7;
      const nextMonth = currentMonth === 12 ? 1 : currentMonth + 1;
      const nextYear = currentMonth === 12 ? currentYear + 1 : currentYear;
      if (trailing > 0 && inSupportedRange(nextYear, nextMonth)) {
        for (let d = 1; d <= trailing; d++) {
          cells.push(renderAdjacentDay(nextYear, nextMonth, d, (total + d - 1) % 7, true));
        }
      }
    }

    return (
      <section>
        <div className="month-tabs">
          {(currentYear === 2026
            ? Array.from({ length: 8 }, (_, i) => i + 5)
            : Array.from({ length: 12 }, (_, i) => i + 1)
          ).map(month => (
            <button
              key={month}
              type="button"
              className={`month-tab ${month === currentMonth ? "active" : ""}`}
              onClick={() => openCalendar(month)}
            >
              {month}월
            </button>
          ))}
        </div>

        <div className="section-title calendar-headline">
          <h1 className="calendar-title-line">
            <span className="main-title">
              <button type="button" className="year-nav-btn" onClick={() => handleYearChange(-1)}>◀</button>
              {currentYear}년 아이폰 캘린더
              <button type="button" className="year-nav-btn" onClick={() => handleYearChange(1)}>▶</button>
            </span>
            <button type="button" className="month-badge month-diary-link" onClick={() => openDiary(currentMonth, currentDay, currentYear)} aria-label="선택 날짜 일기장으로 이동">{currentMonth}월</button>
          </h1>
          <div className="head-actions calendar-utility-actions">
            <button type="button" className="today-circle calendar-date-shortcut" onClick={openTodayDiary} aria-label="오늘 날짜 일기장으로 이동">{todayDefault.day}</button>
            <button type="button" className="red-plus-btn" onClick={openRedDateInput} aria-label="빨간 날짜 표시">+</button>
            <button type="button" className="mark-btn" onClick={openCalendarMarkInput} aria-label="근무 표시 입력">근무</button>
            <button
              type="button"
              className="mark-btn work-ics-import-btn"
              title="근무표·일정(ICS·구독·네이버) 가져오기"
              onClick={() => setShowExternalImport(true)}
            >
              가져오기
            </button>
            <button type="button" className="plus-btn" onClick={() => openSchedule(currentMonth, currentDay)} aria-label="일정 추가">+</button>
            {hasPartnerShifts && (
              <button type="button" className="mark-btn partnerToggleBtn" aria-pressed={showPartnerShifts} onClick={togglePartnerShifts} title="김현숙 근무를 캘린더에 겹쳐 보기">
                김현숙 같이 보기{showPartnerShifts ? " ✓" : ""}
              </button>
            )}
            <span className="calendar-mobile-break" aria-hidden="true" />
            <button type="button" className="undo-btn" onClick={applyUndo} disabled={!undoHistory.length}>↩ 되돌리기</button>
          </div>
          <div className="calendar-app-nav">
            <a className="pill-btn compact-pill calendar-nav-infoapp" href={getInformationAppDayUrl(`${currentYear}-${pad(currentMonth)}-${pad(currentDay)}`)} target="_blank" rel="noopener noreferrer" title="정보함 앱에서 이 날짜 보기">🔗 정보함 앱</a>
            <button type="button" className="pill-btn compact-pill calendar-nav-diary" onClick={() => openDatePicker("diary")}>일기장</button>
            <button type="button" className="pill-btn compact-pill calendar-nav-theme" onClick={() => openTheme()}>테마</button>
            <button type="button" className="pill-btn compact-pill calendar-nav-notes" onClick={openInkNotes}>노트</button>
            {todosReady ? <button type="button" className="pill-btn compact-pill calendar-nav-todos" onClick={openTodoAll}>할 일</button> : null}
            <button type="button" className="pill-btn compact-pill calendar-nav-collect" onClick={() => openGeneralInfoCollect(currentMonth, currentDay)}>일반정보수집</button>
            <button type="button" className="pill-btn compact-pill calendar-nav-index" onClick={() => openInfoIndex(currentMonth, currentDay)}>정보인덱스</button>
            <button type="button" className="pill-btn compact-pill calendar-nav-photo" onClick={() => openPhotoBook(currentMonth, currentDay)}>포토북</button>
            <button type="button" className="pill-btn compact-pill calendar-nav-storage" aria-pressed={calendarStorageOpen} onClick={() => setCalendarStorageOpen(open => !open)}>보관량</button>
            <button type="button" className="pill-btn compact-pill calendar-nav-search" aria-pressed={calendarSearchOpen} onClick={() => setCalendarSearchOpen(open => !open)}>검색</button>
            <DriveStatusBadge />
          </div>
        </div>

        {calendarStorageOpen && <StorageUsageBar />}

        {!calendarSearchOpen && informationItemsStatus.startsWith("⚠") && (
          <div className="information-sync-status">{informationItemsStatus}</div>
        )}

        {calendarSearchOpen && (
        <div className="calendar-search-box">
          <div className="calendar-search-row">
            <input
              className="calendar-search-input"
              value={searchKeyword}
              onChange={e => setSearchKeyword(e.target.value)}
              onKeyDown={e => { if (e.key === "Enter") void searchDiaryAndInfo(); }}
              placeholder="일기장/일반정보수집/정보인덱스 검색어 입력"
            />
            <button type="button" className="soft-btn" onClick={() => void searchDiaryAndInfo()}>검색</button>
          </div>
          <div className="calendar-search-status">{searchStatus}</div>
          {informationItemsStatus && (
            <div className="information-sync-status">{informationItemsStatus}</div>
          )}
          {searchResults.length > 0 && (
            <div className="calendar-search-results">
              {searchResults.map((result, index) => (
                <button
                  type="button"
                  key={`${result.type}-${result.itemId || result.localNumericId || result.entryDate}-${index}`}
                  className="calendar-search-result"
                  onClick={() => {
                    if (result.type === "diary") {
                      openDiary(result.month, result.day, result.year);
                      return;
                    }
                    if (result.type === "index") {
                      openInfoIndex(result.month, result.day, result.year);
                      if (result.localNumericId) {
                        infoState.setGeneralInfoDetailId(result.localNumericId);
                      } else if (result.detailUrl) {
                        window.open(result.detailUrl, "_blank", "noopener,noreferrer");
                      }
                      return;
                    }
                    openInfo(result.month, result.day, result.year);
                  }}
                >
                  <strong>
                    {result.type === "diary"
                      ? "일기장"
                      : result.type === "index"
                        ? "정보인덱스"
                        : "정보보관소"}{" "}
                    · {pad(result.month)}/{pad(result.day)}
                  </strong>
                  <span>{result.text.length > 70 ? `${result.text.slice(0, 70)}...` : result.text}</span>
                </button>
              ))}
            </div>
          )}
        </div>
        )}

        <div
          className="calendarSwipeArea"
          onTouchStart={handleCalendarTouchStart}
          onTouchMove={handleCalendarTouchMove}
          onTouchEnd={handleCalendarTouchEnd}
          onTouchCancel={handleCalendarTouchCancel}
        >
        <div className="phoneCalBar">
          <div className="phoneCalIcons">
            <button type="button" className="phoneCalIconBtn" onClick={jumpCalendarToToday} aria-label="오늘 날짜로 이동">
              <CalendarCheck size={24} strokeWidth={1.8} />
            </button>
            <button type="button" className="phoneCalDate" onClick={openTodayDiary} aria-label="오늘 일기장">
              {todayDefault.day}
            </button>
            <button type="button" className="phoneCalIconBtn" onClick={focusCalendarSearch} aria-label="검색">
              <Search size={24} strokeWidth={1.8} />
            </button>
            <button type="button" className="phoneCalIconBtn" onClick={() => openSchedule(currentMonth, currentDay)} aria-label="일정 추가">
              <Plus size={26} strokeWidth={1.8} />
            </button>
          </div>
          <div className="phoneCalTitle">
            <strong>{currentMonth}월</strong>
            <span>{currentYear}</span>
          </div>
        </div>

        <div className="calendar" style={{ "--cal-weeks": Math.ceil((first + monthDays) / 7) } as React.CSSProperties}>
          {weekdays.map(label => <div key={label} className="weekday">{label}</div>)}
          {cells}
        </div>
        </div>
        {todosReady && todoPanelDate && todoPanelDate.startsWith(`${currentYear}-${pad(currentMonth)}-`) && (() => {
          const [, panelMonth, panelDay] = todoPanelDate.split("-").map(Number);
          return (
            <div className="todo-calendar-panel">
              <div className="todo-calendar-panel-head">
                <strong>{panelMonth}월 {panelDay}일 ({getWeekday(panelMonth, panelDay, currentYear)}) 할 일</strong>
                <button type="button" className="soft-btn" onClick={() => openDiary(panelMonth, panelDay, currentYear)}>✍️ 일기장 열기</button>
                <button type="button" className="soft-btn" onClick={() => setTodoPanelDate(null)} aria-label="할 일 닫기">✕</button>
              </div>
              <DiaryTodoList key={todoPanelDate} date={todoPanelDate} today={todayTodoKey} onCountsChange={updateTodoCount} collapsible={false} />
            </div>
          );
        })()}
      </section>
    );
  }

  function DiaryView() {
    const k = key(currentMonth, currentDay, currentYear);
    const dayPhotos = photos[k] || [];
    const daySchedules = getVisibleSchedulesForDay(displaySchedules, currentMonth, currentDay, currentYear);
    const scheduleSummaryTitles = [...daySchedules.map(item => item.title), ...googleSchedules.map(item => item.title)];
    const scheduleSummaryCount = scheduleSummaryTitles.length;
    const diaryPairLabel = showPartnerShifts ? getDualPairLabel(opsShiftOn(k), partnerCodeOn(currentMonth, currentDay, currentYear)) : null;
    const diaryPhotoCountClass = `count-${Math.min(Math.max(dayPhotos.length, 1), 4)}`;
    return (
      <section>
        <div className="diary-head diary-head-redesign diary-head-final">
          <div className="diary-date-nav-row diary-date-nav-final">
            <button type="button" className="pill-btn date-nav-btn" onClick={() => moveDiaryDate(-1)}>← 이전일</button>
            <div className="diary-date-center">
              <h1>{currentYear}. {pad(currentMonth)}. {pad(currentDay)} ({getWeekday(currentMonth, currentDay, currentYear)})</h1>
              <button type="button" className="pill-btn date-nav-btn diary-today-btn" onClick={openTodayDiary}>Today</button>
            </div>
            <button type="button" className="pill-btn date-nav-btn" onClick={() => moveDiaryDate(1)}>다음일 →</button>
          </div>

          <div className="diary-title-nav-row diary-action-nav-final">
            <button type="button" className="pill-btn" onClick={() => openCalendar(currentMonth)}>📅 캘린더</button>
            <button type="button" className="pill-btn calendar-nav-theme" onClick={() => openTheme()}>테마</button>
            <button type="button" className="pill-btn" onClick={() => openInfo(currentMonth, currentDay)}>📂 정보 이동</button>
            <button type="button" className="weather-refresh-btn diary-weather-action-btn" onClick={fetchWeatherFromKma}>{weatherSource}</button>
            <button type="button" className="undo-btn" onClick={applyUndo} disabled={!undoHistory.length}>↩ 되돌리기</button>
          </div>
        </div>

        <div className="diary-top-row">
          <div className="weather-line diary-weather-line">
            <span>🏠 집</span>
            <span>{getWeatherIcon(weather)} {weather}</span>
            <span>🌡 {temp}</span>
            <span className="weather-time-inline">🕒 {weatherTime}</span>
          </div>
          <div className="google-schedule-box diary-schedule-box">
            <button
              type="button"
              className="diaryScheduleSummary"
              aria-expanded={diaryScheduleBoxOpen}
              onClick={() => setDiaryScheduleBoxOpen(open => !open)}
            >
              <strong>📅 일정</strong>
              <span className="diaryScheduleSummaryText">
                {[
                  diaryPairLabel ? `함께 ${diaryPairLabel}` : "",
                  scheduleSummaryCount > 0 ? `${scheduleSummaryCount}개 · ${scheduleSummaryTitles.join(", ")}` : diaryPairLabel ? "" : "없음 · 눌러서 추가",
                ].filter(Boolean).join(" · ")}
              </span>
              <span aria-hidden>{diaryScheduleBoxOpen ? "▴" : "▾"}</span>
            </button>
            {diaryScheduleBoxOpen && (<>
            <div className="google-schedule-head">
              <strong>일정</strong>
              <button type="button" className="google-refresh-btn" onClick={() => void loadGoogleSchedulesForDay(currentMonth, currentDay)}>구글 새로고침</button>
              <span>{daySchedules.length + googleSchedules.length}개 일정</span>
            </div>
            {diaryPairLabel && (
              <div className="google-schedule-list">
                <div className="google-schedule-item">
                  <span className="google-schedule-time">함께</span>
                  <span className="google-schedule-title">{diaryPairLabel}</span>
                </div>
              </div>
            )}
            {(daySchedules.length > 0 || googleSchedules.length > 0) ? (
              <div className="google-schedule-list">
                {daySchedules.map(item => (
                  <div className="google-schedule-item app-schedule-item" key={item.id}>
                    <span className="google-schedule-time">{item.startTime || "종일"}</span>
                    <span className="google-schedule-title">입력 · {item.title}{item.repeat && item.repeat !== "없음" ? ` (${item.repeat})` : ""}</span>
                    <span className="appScheduleBtns">
                      <button type="button" onClick={() => editSchedule(item)} aria-label="일정 수정">수정</button>
                      <button type="button" onClick={() => copySchedule(item)} aria-label="일정 복사">복사</button>
                      <button type="button" onClick={() => deleteSchedule(item.id)} aria-label="일정 삭제">삭제</button>
                    </span>
                  </div>
                ))}
                {googleSchedules.map((item, index) => (
                  <div className="google-schedule-item" key={`${item.title}-${index}`}>
                    <span className="google-schedule-time">{item.allDay ? "종일" : item.start || "시간 없음"}</span>
                    <span className="google-schedule-title">구글 · {item.title}</span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="google-schedule-empty">저장된 일정이 없습니다.</div>
            )}
            <div className="diaryScheduleAdd">
              {diaryScheduleFormOpen ? (
                <>
                  {renderScheduleQuickForm()}
                  <button
                    type="button"
                    className="diaryScheduleToggle"
                    style={{ marginTop: 8 }}
                    onClick={() => {
                      cancelScheduleEdit();
                      setDiaryScheduleFormOpen(false);
                    }}
                  >
                    입력 닫기
                  </button>
                </>
              ) : (
                <button type="button" className="diaryScheduleToggle" onClick={openDiaryScheduleForm}>＋ 일정 추가</button>
              )}
            </div>
            </>)}
          </div>
          <div className="diary-photo-button-group">
            <button
              type="button"
              className="diaryScheduleSummary"
              aria-expanded={diaryPhotoBoxOpen}
              onClick={() => setDiaryPhotoBoxOpen(open => !open)}
            >
              <strong>📷 사진 보관</strong>
              <span className="diaryScheduleSummaryText">
                {dayPhotos.length > 0 ? `${dayPhotos.length}장` : "사진을 눌러 ★ 대표 지정"}
              </span>
              <span aria-hidden>{diaryPhotoBoxOpen ? "▴" : "▾"}</span>
            </button>
            {diaryPhotoBoxOpen && (
            <div className="button-row diary-photo-import-row diary-photo-row-primary">
              <label className="soft-btn compact-photo-btn">
                📷 사진찍기
                <input className="hidden-input" type="file" accept="image/*" capture="environment" multiple onChange={addPhotos} />
              </label>
              <label className="soft-btn compact-photo-btn">
                🖼 사진 가져오기
                <input className="hidden-input" type="file" accept="image/*" multiple onChange={addPhotos} />
              </label>
              <button type="button" className="soft-btn compact-photo-btn" onClick={pastePhotoFromClipboard}>📋 웹/캡처 붙여넣기</button>
            </div>
            )}
          </div>
        </div>
        {todosReady && (
          <DiaryTodoList
            key={todoDateKey(currentYear, currentMonth, currentDay)}
            date={todoDateKey(currentYear, currentMonth, currentDay)}
            today={todayTodoKey}
            onCountsChange={updateTodoCount}
          />
        )}
        {/* Text 입력 / 편집 (Builder FormatToolbar 이식) */}
        <div
          ref={diaryTextBoxRef}
          className="generalInfoTextBox generalInfoRichTextBox"
          style={{ margin: "10px 0" }}
          onFocus={(event) => {
            // 본문(또는 추가 칸)을 선택하면 서식 도구줄을 보여 준다.
            if (event.target instanceof HTMLElement && event.target.isContentEditable) setDiaryToolsOpen(true);
          }}
        >
          <div className="generalInfoRichTextHeader diaryEditHeader">
            <strong>Text 입력 / 편집</strong>
            <span className="diaryEditHeaderBtns">
              <button type="button" className="diaryToggleChip" aria-pressed={diaryLookupOpen} onClick={() => setDiaryLookupOpen(open => !open)}>
                🔍 조회
              </button>
              <button
                type="button"
                className="diaryToggleChip"
                aria-pressed={diaryToolsOpen}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setDiaryToolsOpen(open => !open)}
              >
                Aa 서식
              </button>
            </span>
          </div>
          {diaryLookupOpen && (
            <EntryLookup
              placeholder="일기장 내용 조회"
              query={diaryLookup}
              onQuery={setDiaryLookup}
              onSearch={() => void lookupDiaryEntries()}
              hits={diaryLookupHits}
              status={diaryLookupStatus}
              onOpen={(id) => {
                const date = monthDayFromEntryDate(id);
                if (!date) return;
                openDiary(date.month, date.day, date.year);
              }}
            />
          )}
          {(() => {
            const status = diarySaveStatus?.date === entryDate(currentMonth, currentDay, currentYear) ? diarySaveStatus : null;
            const saveNowButton = (
              <button
                type="button"
                className="pill-btn compact-pill diarySaveNowBtn"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  // 자동 저장 대기(0.7초) 없이 지금 내용을 바로 서버에 보냅니다.
                  saveDiary(readStackedHtml(diaryRichTextRef.current), voiceText);
                  void flushDiarySave();
                }}
                disabled={status?.state === "saving"}
              >
                저장
              </button>
            );
            if (!status) {
              return (
                <div className="diarySaveStatus" style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", gap: 8, margin: "2px 0 6px" }}>
                  {saveNowButton}
                </div>
              );
            }
            const at = formatDiarySavedAt(status.at);
            const label =
              status.state === "pending"
                ? at ? `수정됨 · 아직 저장 전 (마지막 저장 ${at})` : "수정됨 · 아직 저장 전"
                : status.state === "saving"
                ? at ? `저장 중… (마지막 저장 ${at})` : "저장 중…"
                : status.state === "saved"
                  ? `✓ 저장됨 · ${at}`
                  : status.state === "local"
                    ? `기기에 저장됨 · ${at}`
                    : status.state === "loadError"
                      ? `서버를 불러오지 못해 기기 저장본을 표시 중${at ? ` (마지막 저장 ${at})` : ""}`
                      : `서버 저장 실패 · 기기에 보관 중, 자동 재시도${at ? ` (마지막 저장 ${at})` : ""}`;
            const color = status.state === "error" || status.state === "loadError" ? "#c0392b" : status.state === "saved" || status.state === "local" ? "#2e7d32" : "#7a8594";
            return (
              <div className="diarySaveStatus" style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", gap: 8, margin: "2px 0 6px" }}>
                <span role="status" aria-live="polite" style={{ fontSize: 12, color, textAlign: "right" }}>
                  {label}
                </span>
                {saveNowButton}
              </div>
            );
          })()}
          {diaryToolsOpen && (<>
          <CollectFormatToolbar
            onUndo={() => handleDiaryRichCommand("undo")}
            onRedo={() => handleDiaryRichCommand("redo")}
            onBold={() => handleDiaryRichCommand("bold")}
            onUnderline={() => handleDiaryRichCommand("underline")}
            onFontSize={(px) => {
              setDiaryCollectFontSizePx(px);
              handleDiaryRichCommand("fontSizePx", String(px));
            }}
            onFontSizeStep={handleDiaryCollectFontSizeStep}
            onColor={(c) => handleDiaryRichCommand("foreColor", c)}
            onHighlight={(c) => handleDiaryRichCommand("highlight", c)}
            onInsertChar={(ch) => handleDiaryRichCommand("insertText", ch)}
            onImage={() => {
              const { slotId } = diarySlotOrGuide();
              if (!slotId) return;
              diaryPendingSlotRef.current = slotId;
              diaryImageFileRef.current?.click();
            }}
            onPasteImage={() => {
              void handleDiaryCollectPasteImage();
            }}
            onTextImage={() => setShowDiaryTextToImageModal(true)}
            onHandwriting={() => setShowDiaryHandwritingModal(true)}
            onNotePage={() => setShowDiaryNotePicker(true)}
          />
          <div className="classTagRow">
            <ClassTagSelect
              onSelect={(label) => {
                const editor = diaryRichTextRef.current;
                if (!editor) return;
                appendHashtagToEditor(editor, label);
                saveDiary(readStackedHtml(editor), voiceText);
              }}
            />
            <span>분류를 고르면 이 칸 본문에 #태그가 붙습니다. 본문에 직접 입력할 수도 있습니다.</span>
          </div>
          <div className="collectFormatSlotRow">
            <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={handleDiaryInsertClassCell} title="커서가 있는 칸 아래에 하얀 칸 추가">
              ＋ 칸
            </button>
            <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={handleDiaryRemoveLastWhiteCell} title="커서가 있는 칸 삭제(없으면 마지막 칸)">
              － 칸
            </button>
            <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => handleDiaryRichCommand("removeFormat")}>
              서식 지우기
            </button>
          </div>
          </>)}
          <input
            ref={diaryImageFileRef}
            type="file"
            accept="image/*,.heic,.heif,.jpeg,.jpg,.png,.webp"
            multiple
            className="offscreen-file-input"
            onChange={(e) => {
              handleDiaryRichImagePick(e.target.files);
              e.target.value = "";
            }}
          />
          <div
            key={`diary-rich-${currentYear}-${currentMonth}-${currentDay}`}
            ref={diaryRichTextRef}
            className="generalInfoRichTextEditor collectPaperEditor diaryPaperEditor"
            contentEditable
            suppressContentEditableWarning
            spellCheck={false}
            role="textbox"
            tabIndex={0}
            data-placeholder="오늘의 기록을 남겨보세요...."
            data-rep-photo="1"
            onInput={() => {
              handleDiaryRichInput();
              saveDiary(readStackedHtml(diaryRichTextRef.current), voiceText);
            }}
            onKeyUp={() => handleDiaryRichInput()}
            onBlur={() => {
              saveDiary(readStackedHtml(diaryRichTextRef.current), voiceText);
            }}
            onClick={handleDiaryRichEditorClick}
            onPaste={(e) => {
              e.preventDefault();
              const clip = readPastedClipboard(e.clipboardData);
              if (clip.text) document.execCommand("insertText", false, clip.text);
              // 글자는 바로, 사진은 업로드가 끝나는 대로 넣고, 둘 다 저장합니다.
              saveDiary(readStackedHtml(diaryRichTextRef.current), voiceText);
              pasteClipboardImages(
                diaryRichTextRef.current,
                clip,
                (files, slotId, urls) => insertDiaryInlineImages(files, slotId, urls),
                () => alert(PASTE_IMAGE_FAILED_MESSAGE),
              );
              setDiaryImageSlotId(null);
            }}
            style={{
              display: "block",
              width: "100%",
              minHeight: 220,
              maxHeight: 520,
              overflowY: "auto",
              boxSizing: "border-box",
              borderRadius: 14,
              border: "1px solid #e2e8f0",
              background: "#ffffff",
              color: "#1a2430",
              padding: "14px 15px",
              fontSize: 15,
              lineHeight: 1.8,
              whiteSpace: "pre-wrap",
              wordBreak: "break-word",
            }}
          />
          {diaryWhiteCellIds.map((id, cellIndex) => (
            <CollectWhiteCell
              key={id}
              cellId={id}
              onMove={(direction) => handleDiaryMoveWhiteCell(id, direction)}
              canMoveDown={cellIndex < diaryWhiteCellIds.length - 1}
              initialHtml={diaryWhiteHtmlRef.current[id] || ""}
              placeholder="오늘의 기록을 남겨보세요...."
              imageDeleteOnly
              representativePhoto
              showClassTag
              onUploadImages={uploadDiaryInlineImages}
              onInput={() => {
                saveDiary(readStackedHtml(diaryRichTextRef.current), voiceText);
              }}
              onRemove={() => {
                const cell = document.querySelector(`[data-white-id="${id}"] .collect-white-cell`);
                const text = cell?.textContent?.replace(/\u00a0/g, " ").trim() || "";
                if (text && !window.confirm("이 칸을 지울까요?")) return;
                delete diaryWhiteHtmlRef.current[id];
                setDiaryWhiteCellIds((prev) => prev.filter((item) => item !== id));
                window.setTimeout(() => {
                  saveDiary(readStackedHtml(diaryRichTextRef.current), voiceText);
                }, 0);
              }}
            />
          ))}
          {diaryImageSlotId ? (
            <SlotImagePanel
              onFiles={(files) => {
                void insertDiaryInlineImages(files, diaryImageSlotId);
                setDiaryImageSlotId(null);
              }}
              onClose={() => setDiaryImageSlotId(null)}
            />
          ) : null}
        </div>
        {showDiaryNotePicker && (
          <InkNotePagePicker
            onCancel={() => setShowDiaryNotePicker(false)}
            onInsert={(src) => {
              insertDiaryDataUrl(src);
              setShowDiaryNotePicker(false);
            }}
          />
        )}
        {showDiaryHandwritingModal && (
          <HandwritingModal
            onCancel={() => setShowDiaryHandwritingModal(false)}
            onInsert={(dataUrl) => {
              insertDiaryDataUrl(dataUrl);
              setShowDiaryHandwritingModal(false);
            }}
          />
        )}
        {showDiaryTextToImageModal && (
          <TextToImageModal
            initialText={String(diaryRichTextRef.current?.innerText || "").slice(0, 800)}
            onCancel={() => setShowDiaryTextToImageModal(false)}
            onInsert={(dataUrl) => {
              insertDiaryDataUrl(dataUrl);
              setShowDiaryTextToImageModal(false);
            }}
          />
        )}
        <HyperlinkPreview text={diaryText} />

        {diaryPhotoBoxOpen && (
        <div className="diary-photo-section" onPaste={handlePhotoPaste} tabIndex={0}>
          {dayPhotos.length === 0 && <div className="empty-photo diary-empty-photo">사진을 찍거나 가져오면 여기에 저장됩니다.<br />아이폰에서 붙여넣기가 안 되면 사진 가져오기를 사용하세요.<br />사진을 누르면 대표 설정·삭제가 나타납니다.</div>}
          <div className={`diary-photo-grid-safe diary-photo-gallery ${diaryPhotoCountClass}`}>
            {dayPhotos.map((photo, index) => {
              const isRepPhoto = calendarPhotoIndexes[k] === index || 
                (calendarPhotos[k] && (calendarPhotos[k] === photo.url || calendarPhotos[k] === photo.storagePath));
              const isSelected = selectedDiaryPhotoIndex === index;
              return (
                <div
                  className={`diary-photo-card-safe diary-gallery-photo diary-photo-item-with-delete ${isRepPhoto ? "diary-photo-representative" : ""} ${isSelected ? "diary-photo-selected" : ""}`}
                  key={`${photo.name}-${index}`}
                  style={{ position: "relative" }}
                  onClick={() => setSelectedDiaryPhotoIndex((prev) => (prev === index ? null : index))}
                >
                  <button
                    type="button"
                    className="diary-photo-open-btn"
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedDiaryPhotoIndex(index);
                    }}
                    aria-label={`일기 사진 ${index + 1} 선택`}
                    aria-pressed={isSelected}
                  >
                    <img src={photo.url} alt={`일기 사진 ${index + 1}`} />
                  </button>
                  {isRepPhoto && <span className="diary-photo-rep-badge">★ 대표</span>}
                  {isSelected && (
                    <div
                      className="diary-photo-select-actions"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        className="diary-photo-action-btn"
                        onClick={() => openDiaryOriginalPhoto(k, index)}
                      >
                        크게 보기
                      </button>
                      {!isRepPhoto && (
                        <button
                          type="button"
                          className="diary-photo-action-btn diary-photo-action-rep"
                          onClick={() => {
                            void setCalendarPhoto(k, index);
                          }}
                        >
                          ★ 대표
                        </button>
                      )}
                      <button
                        type="button"
                        className="diary-photo-action-btn diary-photo-action-delete"
                        onClick={() => {
                          if (!window.confirm(`${index + 1}번 사진을 삭제할까요?`)) return;
                          void deletePhoto(k, index).then(() => {
                            setSelectedDiaryPhotoIndex(null);
                          });
                        }}
                      >
                        삭제
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
        )}

        <div className="box voice-box">
          <div className="box-head compact-box-head voice-head-safe">
            <h3>음성 메모 / 받아쓰기</h3>
            <div className="button-row voice-main-actions">
              <button type="button" className="soft-btn" onClick={startRecording}>🎙 녹음 시작</button>
              <button type="button" className="soft-btn" onClick={stopRecording}>⏹ 녹음 정지</button>
              <button type="button" className="soft-btn delete-btn" onClick={deleteVoiceMemo}>🗑 녹음 삭제</button>
              <button type="button" className="soft-btn" onClick={saveVoiceMemoFile}>💾 파일 저장</button>
              <button type="button" className="soft-btn" onClick={shareVoiceMemoToIphoneMemo}>📝 아이폰 메모로 보내기</button>
              <label className="soft-btn">
                🎧 음성파일 가져오기
                <input className="hidden-input" type="file" accept="audio/m4a,audio/mp4,audio/mpeg,audio/mp3,.m4a,.mp3,.mp4,.aac,.webm" onChange={importVoiceFile} />
              </label>
              <span className="voice-status">{voiceStatus}</span>
            </div>
          </div>
          {audioUrl && <audio src={audioUrl} controls style={{ width: "100%", marginTop: 12 }} />}
          <textarea value={voiceText} onFocus={e => focusDiaryTextarea(e.currentTarget)} onChange={e => saveDiary(diaryText, e.target.value)} style={{ minHeight: 140, marginTop: 12 }} placeholder="음성 받아쓰기 또는 녹음 내용을 정리해 보세요." />
        </div>
      </section>
    );
  }

  function describeScheduleMeta(item: ScheduleItem) {
    const parts = [
      item.startTime || "시간 없음",
      item.repeat && item.repeat !== "없음" ? `반복 ${item.repeat}` : "",
      item.remind ? `🔔 ${remindLabel(item.remind)}` : "",
      item.endDate && item.startDate && item.endDate !== item.startDate ? `${item.startDate} ~ ${item.endDate}` : "",
    ];
    return parts.filter(Boolean).join(" · ");
  }

  /** 일정 / 날짜 / 시간 / 반복 / 색깔만 받는 입력 폼. 일정 화면과 일기장에서 같이 쓴다. */
  function renderScheduleQuickForm() {
    return (
      <ScheduleQuickForm
        titleRef={scheduleTitleInputRef}
        title={scheduleTitle}
        onTitle={setScheduleTitle}
        date={scheduleStartDate}
        onDate={handleScheduleDateChange}
        endDate={scheduleEndDate}
        onEndDate={setScheduleEndDate}
        time={scheduleStartTime}
        onTime={setScheduleStartTime}
        repeat={scheduleRepeat}
        onRepeat={setScheduleRepeat}
        remind={scheduleRemind}
        onRemind={setScheduleRemind}
        footer={<PushToggle />}
        extras={
          <ScheduleExtras
            ready={scheduleExtrasReady}
            memo={scheduleMemo}
            onMemo={setScheduleMemo}
            photos={schedulePhotos}
            onAddFiles={addSchedulePhotoFiles}
            onRemovePhoto={removeSchedulePhoto}
            onOpenPhoto={photo => window.open(photo.url, "_blank", "noopener")}
          />
        }
        onPasteFiles={scheduleExtrasReady ? addSchedulePhotoFiles : undefined}
        color={scheduleColor}
        onColor={(value) => setScheduleColor(value as ScheduleColor)}
        colors={(Object.keys(scheduleColorLabels) as ScheduleColor[]).map(value => ({ value, label: scheduleColorLabels[value] }))}
        editing={Boolean(editingScheduleId)}
        onSubmit={addSchedule}
        onCancel={cancelScheduleEdit}
        notice={scheduleNotice}
        onRetry={retryScheduleSave}
      />
    );
  }

  function ScheduleView() {
    const daySchedules = getVisibleSchedulesForDay(displaySchedules, currentMonth, currentDay, currentYear);

    return (
      <section>
        <div className="schedule-page box">
          <div className="schedule-head">
            <h2>+ 일정 기록 ({currentYear}.{pad(currentMonth)}.{pad(currentDay)})</h2>
            <div className="head-actions schedule-actions">
              <button type="button" className="pill-btn" onClick={() => openCalendar(currentMonth)}>📅 캘린더</button>
              <button type="button" className="pill-btn" onClick={() => openDiary(currentMonth, currentDay)}>✍️ 일기</button>
            </div>
          </div>

          {renderScheduleQuickForm()}

          <div className="saved-schedules">
            <h3>저장된 일정</h3>
            {daySchedules.length === 0 && <p className="muted">아직 저장된 일정이 없습니다.</p>}
            {daySchedules.map(item => (
              <div className={`saved-schedule schedule-${item.color}`} key={item.id}>
                <div>
                  <strong>{item.title}</strong>
                  <span>{describeScheduleMeta(item)}</span>
                  {item.memo ? <p className="savedScheduleMemo">{item.memo}</p> : null}
                  {item.photos?.length ? (
                    <div className="savedScheduleThumbs">
                      {item.photos.map(photo => (
                        <button type="button" key={photo.path || photo.url} onClick={() => window.open(photo.url, "_blank", "noopener")} aria-label="사진 크게 보기">
                          <img src={photo.url} alt="" loading="lazy" draggable={false} />
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
                <div className="saved-schedule-actions">
                  <button type="button" onClick={() => editSchedule(item)}>수정</button>
                  <button type="button" onClick={() => copySchedule(item)}>복사</button>
                  <button type="button" onClick={() => deleteSchedule(item.id)}>삭제</button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>
    );
  }

function MarkDateView() {
    const monthMarkEntries = Object.entries(calendarMarks)
      .filter(([markKey]) => markKey.startsWith(`${currentMonth}-`))
      .flatMap(([markKey, items]) => {
        const day = Number(markKey.split("-")[1]);
        return items.map(item => ({ day, item }));
      })
      .sort((a, b) => a.day - b.day || a.item.type.localeCompare(b.item.type));

    return (
      <section>
        <div className="box mark-date-page">
          <div className="schedule-head">
            <h2>근무/표시 입력 ({currentMonth}월)</h2>
            <button type="button" className="pill-btn" onClick={() => openCalendar(currentMonth)}>📅 캘린더</button>
          </div>

          <div className="work-schedule-import-box">
            <strong>근무표 가져오기 (추천)</strong>
            <p className="muted" style={{ margin: "6px 0 10px" }}>
              excel-schedule-calendar에서 받은 <b>ICS</b> 또는 <b>PC 저장 JSON</b> 파일을 불러오세요.
              검정색(타인·익일) 정보는 가져오지 않습니다. 매달 PC 저장 후 불러오면 됩니다.
            </p>
            <label className="primaryLabel work-schedule-import-label">
              파일 ICS / JSON 선택
              <input
                type="file"
                accept=".ics,.json,text/calendar,application/json"
                onChange={(event) => {
                  const file = event.target.files?.[0] || null;
                  void importWorkScheduleMarksFromFile(file);
                  event.target.value = "";
                }}
              />
            </label>
          </div>

          <div className="mark-type-options">
            {(Object.keys(calendarMarkLabels) as CalendarMarkType[]).map(type => (
              <button
                type="button"
                key={type}
                className={`mark-type-btn mark-type-${calendarMarkClassSuffix(type)} ${markType === type ? "active" : ""}`}
                onClick={() => {
                  setMarkType(type);
                  if (type === "노조") setMarkPlus(false);
                }}
              >
                {calendarMarkLabels[type]}
              </button>
            ))}
          </div>

          <label className="mark-plus-option">
            <input
              type="checkbox"
              checked={markPlus && markType !== "노조"}
              onChange={event => setMarkPlus(event.target.checked)}
              disabled={markType === "노조"}
            />
            <span>👍 표시 추가 {markType === "노조" ? "(노조는 👍 제외)" : `→ 👍${markType}`}</span>
          </label>

          <p className="muted">날짜를 쉼표로 여러 개 입력하세요. 예: 1, 3, 15</p>
          <input
            className="red-date-input"
            value={markDateInput}
            onChange={event => setMarkDateInput(event.target.value)}
            placeholder="예: 1, 3, 15"
            inputMode="text"
            autoComplete="off"
          />

          <button type="button" className="save-schedule-btn" onClick={addCalendarMarks}>
            {markType !== "노조" && markPlus ? "👍" : ""}{markType} 표시 저장
          </button>

          <div className="saved-marks">
            <h3>이번 달 저장 표시</h3>
            {monthMarkEntries.length === 0 && <p className="muted">아직 저장된 표시가 없습니다.</p>}
            {monthMarkEntries.map(({ day, item }) => (
              <div className="saved-mark-row" key={`${day}-${item.type}-${item.plus}`}>
                <span>{currentMonth}/{day}</span>
                <span className={`calendar-mark calendar-mark-${calendarMarkClassSuffix(item.type)}`}>
                  {item.plus ? <span className="calendar-mark-like" aria-label="리더">👍</span> : null}{calendarMarkLabels[item.type]}
                </span>
                <button type="button" className="soft-btn delete-btn" onClick={() => deleteCalendarMark(currentMonth, day, item)}>삭제</button>
              </div>
            ))}
          </div>
        </div>
      </section>
    );
  }
  function RedDateView() {
    return (
      <section>
        <div className="box red-date-page">
          <div className="schedule-head">
            <h2>빨간 날짜 표시 ({currentMonth}월)</h2>
            <button type="button" className="pill-btn" onClick={() => openCalendar(currentMonth)}>📅 캘린더</button>
          </div>
          <p className="muted">빨간색으로 표시할 날짜를 쉼표로 여러 개 입력하세요. 예: 6, 25, 30</p>
          <input
            className="red-date-input"
            value={redDateInput}
            onChange={e => setRedDateInput(e.target.value)}
            placeholder="예: 6, 25"
            inputMode="text"
            autoComplete="off"
          />
          <button type="button" className="save-schedule-btn" onClick={saveRedDateInput}>빨간 날짜 저장</button>
        </div>
      </section>
    );
  }

  // Load all Instagram Info cards from Supabase (all dates)
  async function loadAllInfoTextCardsFromSupabase() {
    if (!isSupabaseConfigured || !supabase) return [];
    const { data, error } = await supabase
      .from("info_text_cards")
      .select("card_id, content, entry_date, created_at, sort_order")
      .order("entry_date", { ascending: false })
      .order("created_at", { ascending: false });

    if (error) {
      console.warn("Supabase all info text card load error:", error.message);
      return [];
    }
    return (data || []).map((row: any) => ({
      id: String(row.card_id || row.id || `${Date.now()}`),
      content: String(row.content || ""),
      createdAt: row.created_at || new Date().toISOString(),
      entryDate: row.entry_date
    }));
  }

  // Load all Photo Book items from Supabase (all dates)
  async function loadAllInfoPhotosFromSupabase() {
    if (!isSupabaseConfigured || !supabase) return [];
    const { data, error } = await supabase
      .from("info_photos")
      .select("id, storage_path, public_url, caption, entry_date, sort_order, created_at")
      .order("entry_date", { ascending: false })
      .order("created_at", { ascending: false });

    if (error) {
      console.warn("Supabase all info photo load error:", error.message);
      return [];
    }
    return (data || []).filter(row => !String(row.storage_path || "").includes("general-info/")).map(row => ({
      id: String(row.id || ""),
      url: row.public_url || "",
      name: row.storage_path?.split("/").pop() || "photo.jpg",
      tag: row.entry_date, // entry_date
      extraTag: "",
      memo: row.caption || "",
      size: "360",
      memoWidth: "360",
      memoHeight: "110",
      storagePath: row.storage_path,
    }));
  }

  // Synchronize and refresh all global notes catalog
  async function refreshAllInfoData() {
    let localCards: InstaInfoCard[] = [];
    let localPhotos: PhotoItem[] = [];
    const groupedCards: Record<string, InfoTextCard[]> = {};
    const groupedPhotos: Record<string, PhotoItem[]> = {};

    try {
      const parsedCards: InstaInfoCard[] = [];
      const parsedPhotos: PhotoItem[] = [];
      const cardRegex = /^iphone-diary-(\d{4})-infoTextCards[-_](\d{2})-(\d{2})$/;
      const photoRegex = /^iphone-diary-(\d{4})-infoPhotos[-_](\d{2})-(\d{2})$/;

      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i) || "";
        const cardMatch = k.match(cardRegex);
        if (cardMatch) {
          const raw = localStorage.getItem(k);
          if (raw) {
            const list = JSON.parse(raw) as InfoTextCard[];
            const y = Number(cardMatch[1]);
            const m = Number(cardMatch[2]);
            const d = Number(cardMatch[3]);
            const dateStr = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
            list.forEach(c => {
              parsedCards.push(parseInstaCardContent(c.content, c.id, dateStr, c.createdAt || new Date().toISOString()));
            });
            const kStr = key(m, d, y);
            groupedCards[kStr] = list;
          }
        }
        const photoMatch = k.match(photoRegex);
        if (photoMatch) {
          const raw = localStorage.getItem(k);
          if (raw) {
            const list = JSON.parse(raw) as PhotoItem[];
            const y = Number(photoMatch[1]);
            const m = Number(photoMatch[2]);
            const d = Number(photoMatch[3]);
            const dateStr = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
            list.forEach(p => {
              p.tag = dateStr;
            });
            parsedPhotos.push(...list);
            const kStr = key(m, d, y);
            groupedPhotos[kStr] = list;
          }
        }
      }
      localCards = parsedCards;
      localPhotos = parsedPhotos;
    } catch (e) {
      console.warn("Failed to load local info", e);
    }

    if (isSupabaseConfigured && supabase) {
      const [remoteCards, remotePhotos] = await Promise.all([
        loadAllInfoTextCardsFromSupabase(),
        loadAllInfoPhotosFromSupabase()
      ]);
      
      const parsedRemoteCards = remoteCards.map(c => 
        parseInstaCardContent(c.content, c.id, c.entryDate, c.createdAt)
      );

      setAllInstaCards(parsedRemoteCards);
      setAllPhotoBookItems(remotePhotos);
      
      const remoteGroupedCards: Record<string, InfoTextCard[]> = {};
      const remoteGroupedPhotos: Record<string, PhotoItem[]> = {};

      remoteCards.forEach(c => {
        const dateParts = c.entryDate.split("-");
        const year = Number(dateParts[0]);
        const month = Number(dateParts[1]);
        const day = Number(dateParts[2]);
        const kStr = key(month, day, year);
        if (!remoteGroupedCards[kStr]) remoteGroupedCards[kStr] = [];
        remoteGroupedCards[kStr].push({ id: c.id, content: c.content, createdAt: c.createdAt });
      });

      remotePhotos.forEach(p => {
        let kStr = p.tag;
        if (kStr.includes("-")) {
          const dateParts = kStr.split("-");
          if (dateParts.length === 3) {
            const year = Number(dateParts[0]);
            const month = Number(dateParts[1]);
            const day = Number(dateParts[2]);
            kStr = key(month, day, year);
          }
        }
        if (!remoteGroupedPhotos[kStr]) remoteGroupedPhotos[kStr] = [];
        remoteGroupedPhotos[kStr].push(p);
      });

      setInfoTextCards(remoteGroupedCards);
      setInfoPhotos(remoteGroupedPhotos);
    } else {
      setAllInstaCards(localCards);
      setAllPhotoBookItems(localPhotos);
      setInfoTextCards(groupedCards);
      setInfoPhotos(groupedPhotos);
    }
  }

  // Helper to load external scripts (html2canvas, jsPDF)
  function loadScript(src: string): Promise<void> {
    return new Promise((resolve, reject) => {
      if (document.querySelector(`script[src="${src}"]`)) {
        resolve();
        return;
      }
      const script = document.createElement("script");
      script.src = src;
      script.onload = () => resolve();
      script.onerror = () => reject(new Error(`Failed to load script: ${src}`));
      document.body.appendChild(script);
    });
  }

  // Helper to convert File to base64
  function fileToBase64(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.readAsDataURL(file);
      reader.onload = () => {
        const result = reader.result as string;
        const base64 = result.split(",")[1];
        resolve(base64);
      };
      reader.onerror = (error) => reject(error);
    });
  }

  // Helper to convert Image URL to base64
  async function imageUrlToBase64(url: string): Promise<string> {
    try {
      const response = await fetch(url);
      const blob = await response.blob();
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => {
          const result = reader.result as string;
          resolve(result.split(",")[1]);
        };
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      });
    } catch (e) {
      console.warn("imageUrlToBase64 failed", e);
      return "";
    }
  }

  // Parse markdown formatting for PDF generation
  function parseMarkdownToHtml(md: string): string {
    if (!md) return "";
    return md
      .replace(/### (.*)/g, '<h4 style="font-size:14px; margin:12px 0 4px 0; color:#111; font-weight:bold;">$1</h4>')
      .replace(/## (.*)/g, '<h3 style="font-size:15px; margin:16px 0 6px 0; color:#111; font-weight:bold; border-bottom:1px solid #eee; padding-bottom:3px;">$1</h3>')
      .replace(/# (.*)/g, '<h2 style="font-size:16px; margin:18px 0 8px 0; color:#111; font-weight:bold;">$1</h2>')
      .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
      .replace(/\*(.*?)\*/g, '<em>$1</em>')
      .replace(/^- (.*)/gm, '<li style="margin-left:15px; font-size:13px; color:#333; list-style-type:disc;">$1</li>')
      .replace(/\n/g, '<br />');
  }

  function renderHtmlContent(text: string) {
    if (!text) return "";
    let html = text
      .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
      .replace(/\n/g, '<br />');
    return html;
  }

  // Parse Instagram Card content from serialized JSON

  function parseInstaCardContent(content: string, id: string, entryDate: string, createdAt: string): InstaInfoCard {
    if (content.startsWith("{")) {
      try {
        const parsed = JSON.parse(content);
        if (parsed.type === "insta_info" || parsed.category) {
          const legacyUrl = parsed.imageUrl || "";
          const legacyPath = parsed.imageStoragePath || "";
          return {
            id,
            title: parsed.title || "",
            category: parsed.category || "기타",
            keyword: parsed.keyword || "일반",
            entryDate: parsed.entryDate || entryDate,
            imageUrl: legacyUrl,
            imageStoragePath: legacyPath,
            imageUrls: parsed.imageUrls || (legacyUrl ? [legacyUrl] : []),
            imageStoragePaths: parsed.imageStoragePaths || (legacyPath ? [legacyPath] : []),
            originalText: parsed.originalText || parsed.content || "",
            extractedText: parsed.extractedText || "",
            factCheckResult: parsed.factCheckResult || "",
            createdAt
          };
        }
      } catch (e) {}
    }
    // Fallback for legacy text cards
    return {
      id,
      category: "기타",
      keyword: "일반",
      entryDate,
      originalText: content,
      createdAt
    };
  }

  function parsePhotoBookMemo(memo: string): {
    keyword: string;
    category2: string;
    memo: string;
    imageMemos: string[];
    additionalImages?: Array<{url: string; storagePath: string}>;
    isPinned?: boolean;
  } {
    let cleanMemo = memo || "";

    // 2. Check standard JSON structure first, or if it starts with {
    if (cleanMemo.trim().startsWith("{")) {
      try {
        const parsed = JSON.parse(cleanMemo);
        if (parsed.type === "photobook" || parsed.keyword || parsed.category2) {
          return {
            keyword: parsed.keyword || "일반",
            category2: parsed.category2 || "기타",
            memo: parsed.memo || "",
            imageMemos: Array.isArray(parsed.imageMemos) ? parsed.imageMemos : [],
            additionalImages: parsed.additionalImages || [],
            isPinned: parsed.isPinned || false
          };
        }
      } catch (e) {}
    }

    // 1. Check if memo contains serialized JSON within hashtag format
    const startIndex = cleanMemo.indexOf('{"type":"photobook"');
    if (startIndex !== -1) {
      for (let i = cleanMemo.length; i > startIndex; i--) {
        const subStr = cleanMemo.substring(startIndex, i);
        if (subStr.endsWith("}")) {
          try {
            const parsed = JSON.parse(subStr);
            return {
              keyword: parsed.keyword || "일반",
              category2: parsed.category2 || "기타",
              memo: parsed.memo || cleanMemo.replace(subStr, "").replace(/^[#\s]+|[#\s]+$/g, ""),
              imageMemos: Array.isArray(parsed.imageMemos) ? parsed.imageMemos : [],
              additionalImages: parsed.additionalImages || []
            };
          } catch (e) {}
        }
      }
    }

    // Fallback for legacy info photos
    let keyword = "일반";
    let category2 = "기타";
    if (cleanMemo.startsWith("#")) {
      const parts = cleanMemo.split("#").filter(Boolean);
      if (parts.length >= 2) {
        keyword = parts[0];
        category2 = parts[1];
        const match = cleanMemo.match(/^#[^\s#]+#[^\s#]+/);
        if (match) {
          cleanMemo = cleanMemo.replace(/^#[^\s#]+#[^\s#]+\s*/, "");
        }
      } else if (parts.length === 1) {
        keyword = parts[0];
        const match = cleanMemo.match(/^#[^\s#]+/);
        if (match) {
          cleanMemo = cleanMemo.replace(/^#[^\s#]+\s*/, "");
        }
      }
    }
    return { keyword, category2, memo: cleanMemo, imageMemos: [], additionalImages: [] };
  }

  // API Call: AI OCR & Classification for Image Upload
  async function handleInstaImageUpload(file: File) {
    setInstaLoading(true);
    try {
      const item = await uploadPhotoToSupabase(file, "info-photos", currentMonth, currentDay, 999, currentYear);
      if (item) {
        setInstaInputImageUrl(prev => prev || item.url);
        setInstaInputImageStoragePath(prev => prev || item.storagePath || "");
        setInstaInputImageUrls(prev => [...prev, item.url]);
        setInstaInputImageStoragePaths(prev => [...prev, item.storagePath || ""]);
        
        // Convert to Base64 for OCR
        const base64 = await fileToBase64(file);
        const mimeType = file.type || "image/jpeg";
        
        // Call OCR
        const ocrRes = await fetch("/api/gemini", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-gemini-api-key": geminiApiKey || ""
          },
          body: JSON.stringify({
            action: "ocr",
            imageBase64: base64,
            mimeType
          })
        });
        
        const ocrData = await ocrRes.json();
        if (ocrData.error) {
          console.warn("OCR API Error:", ocrData.error);
          return;
        }
        
        const extracted = ocrData.result || "";
        setInstaInputExtractedText(extracted);
        setInstaInputText(prev => prev ? `${prev}\n${extracted}` : extracted);
        
        if (extracted.trim()) {
          // Auto classify
          await runAIClassification(extracted);
        }
      } else {
        alert("이미지 업로드에 실패했습니다.");
      }
    } catch (e) {
      console.error(e);
      alert("이미지 분석 중 오류가 발생했습니다: " + e);
    } finally {
      setInstaLoading(false);
    }
  }

  // Text formatter helper (B, color red, color yellow)
  function insertFormatting(type: "bold" | "red" | "yellow") {
    const textareaId = editingInstaCardId ? "insta-textarea-edit" : "insta-textarea-create";
    const textarea = document.getElementById(textareaId) as HTMLTextAreaElement | null;
    if (!textarea) return;

    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const text = textarea.value;
    const selectedText = text.substring(start, end);

    let replacement = "";
    if (type === "bold") {
      replacement = `**${selectedText}**`;
    } else if (type === "red") {
      replacement = `<span style="color:#ff0000">${selectedText}</span>`;
    } else if (type === "yellow") {
      replacement = `<span style="color:#ffff00">${selectedText}</span>`;
    }

    const newText = text.substring(0, start) + replacement + text.substring(end);
    setInstaInputText(newText);

    setTimeout(() => {
      textarea.focus();
      textarea.setSelectionRange(start + replacement.length, start + replacement.length);
    }, 0);
  }

  // Manual OCR trigger for currently uploaded images
  async function extractTextFromCurrentImages() {
    if (instaInputImageUrls.length === 0) {
      alert("추출할 이미지가 없습니다.");
      return;
    }
    setInstaLoading(true);
    try {
      let combinedText = "";
      for (let i = 0; i < instaInputImageUrls.length; i++) {
        const url = instaInputImageUrls[i];
        const base64 = await imageUrlToBase64(url);
        if (!base64) continue;
        
        const res = await fetch("/api/gemini", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-gemini-api-key": geminiApiKey || ""
          },
          body: JSON.stringify({
            action: "ocr",
            imageBase64: base64,
            mimeType: "image/jpeg"
          })
        });
        
        const data = await res.json();
        if (data.result) {
          combinedText += (combinedText ? "\n" : "") + data.result;
        }
      }
      
      if (combinedText.trim()) {
        setInstaInputExtractedText(combinedText);
        setInstaInputText(prev => prev ? `${prev}\n${combinedText}` : combinedText);
        alert("이미지에서 텍스트가 정상 추출되어 본문에 추가되었습니다.");
        await runAIClassification(combinedText);
      } else {
        alert("이미지에서 텍스트를 추출할 수 없었습니다.");
      }
    } catch (error) {
      console.error(error);
      alert("텍스트 추출 중 에러가 발생했습니다: " + error);
    } finally {
      setInstaLoading(false);
    }
  }

  // API Call: Auto Classify Text
  async function runAIClassification(text: string) {
    if (!text.trim()) return;
    setInstaLoading(true);
    try {
      const res = await fetch("/api/gemini", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-gemini-api-key": geminiApiKey || ""
        },
        body: JSON.stringify({
          action: "classify",
          text
        })
      });
      const data = await res.json();
      if (data.error) {
        console.warn("Classification API Error:", data.error);
        return;
      }
      
      try {
        const parsed = JSON.parse(data.result);
        if (parsed.category) setInstaInputCategory(parsed.category);
        if (parsed.keyword) setInstaInputKeyword(parsed.keyword);
        if (parsed.title) setInstaInputTitle(parsed.title);
      } catch (e) {
        console.warn("Failed to parse classification JSON:", data.result, e);
      }
    } catch (e) {
      console.error(e);
    } finally {
      setInstaLoading(false);
    }
  }

  // API Call: Fact Check
  async function performFactCheck(cardId: string) {
    const cardKey = key(currentMonth, currentDay, currentYear);
    const previousCards = infoTextCards[cardKey] || [];
    const cardRow = previousCards.find(c => c.id === cardId);
    if (!cardRow) return;
    
    const card = parseInstaCardContent(cardRow.content, cardRow.id, entryDate(currentMonth, currentDay, currentYear), cardRow.createdAt);
    
    setInstaLoading(true);
    try {
      let imageBase64 = "";
      if (card.imageUrl) {
        imageBase64 = await imageUrlToBase64(card.imageUrl);
      }
      
      const res = await fetch("/api/gemini", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-gemini-api-key": geminiApiKey || ""
        },
        body: JSON.stringify({
          action: "fact-check",
          text: card.originalText,
          imageBase64: imageBase64 || undefined
        })
      });
      
      const data = await res.json();
      if (data.error) {
        alert("팩트체크 실패: " + data.error);
        return;
      }
      
      const factCheckResult = data.result || "";
      
      const nextCards = previousCards.map(c => {
        if (c.id === cardId) {
          const parsed = JSON.parse(c.content);
          parsed.factCheckResult = factCheckResult;
          return { ...c, content: JSON.stringify(parsed) };
        }
        return c;
      });
      
      saveInfoTextCards(currentMonth, currentDay, nextCards);
    } catch (e) {
      console.error(e);
      alert("팩트체크 수행 중 오류 발생: " + e);
    } finally {
      setInstaLoading(false);
    }
  }

  // PDF Export
  async function downloadFactCheckPDF(card: InstaInfoCard) {
    try {
      setInstaLoading(true);
      await loadScript("https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js");
      await loadScript("https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js");

      const container = document.createElement("div");
      container.style.position = "fixed";
      container.style.top = "-9999px";
      container.style.left = "-9999px";
      container.style.width = "794px";
      container.style.padding = "50px";
      container.style.background = "#ffffff";
      container.style.color = "#333333";
      container.style.fontFamily = "Apple SD Gothic Neo, Malgun Gothic, sans-serif";
      container.style.boxSizing = "border-box";

      container.innerHTML = `
        <div style="border-bottom: 3px solid #333; padding-bottom: 20px; margin-bottom: 25px;">
          <h1 style="font-size: 26px; margin: 0; color: #111; font-weight: bold; letter-spacing: -0.5px;">🔍 AI Fact Check Report</h1>
          <p style="font-size: 13px; color: #666; margin: 8px 0 0 0;">인스타 주요 정보 검증 리포트 | 작성일자: ${card.entryDate}</p>
        </div>
        
        <div style="margin-bottom: 25px; padding: 18px; background: #f8f9fa; border-left: 5px solid #0070f3; border-radius: 6px; box-shadow: 0 1px 3px rgba(0,0,0,0.05);">
          <div style="font-size: 13px; font-weight: 600; color: #666; margin-bottom: 6px; text-transform: uppercase;">Index 정보</div>
          <div style="font-size: 18px; font-weight: 700; color: #111;">${card.category} / ${card.keyword} / ${card.entryDate}</div>
        </div>

        ${card.imageUrl ? `
        <div style="margin-bottom: 25px; text-align: center; background: #fafafa; padding: 15px; border-radius: 6px; border: 1px solid #eaeaea;">
          <img src="${card.imageUrl}" style="max-width: 100%; max-height: 280px; border-radius: 4px; box-shadow: 0 2px 4px rgba(0,0,0,0.1);" crossorigin="anonymous" />
        </div>
        ` : ""}

        <div style="margin-bottom: 30px;">
          <h2 style="font-size: 17px; border-bottom: 1.5px solid #eaeaea; padding-bottom: 6px; color: #222; font-weight: 700; margin: 0 0 12px 0;">📝 원본 정보 및 수집 본문</h2>
          <p style="font-size: 14px; line-height: 1.6; white-space: pre-wrap; color: #444; margin: 0;">${card.originalText}</p>
        </div>

        <div style="margin-bottom: 30px;">
          <h2 style="font-size: 17px; border-bottom: 1.5px solid #eaeaea; padding-bottom: 6px; color: #222; font-weight: 700; margin: 0 0 12px 0;">🤖 Gemini 팩트체크 판정 결과</h2>
          <div style="font-size: 14px; line-height: 1.6; color: #333;">
            ${parseMarkdownToHtml(card.factCheckResult || "")}
          </div>
        </div>

        <div style="border-top: 1.5px solid #eee; padding-top: 18px; text-align: center; font-size: 11px; color: #999; margin-top: 40px;">
          본 보고서는 Google Gemini AI 모델의 분석 결과를 기초로 작성되었으며 실시간 정보와 차이가 있을 수 있습니다.
        </div>
      `;

      document.body.appendChild(container);
      await new Promise(resolve => setTimeout(resolve, 850));

      const canvas = await (window as any).html2canvas(container, {
        scale: 2.2,
        useCORS: true,
        allowTaint: true,
        logging: false
      });

      document.body.removeChild(container);

      const imgData = canvas.toDataURL("image/jpeg", 0.95);
      const pdf = new (window as any).jspdf.jsPDF("p", "mm", "a4");
      const imgWidth = 210;
      const pageHeight = 297;
      const imgHeight = (canvas.height * imgWidth) / canvas.width;
      let heightLeft = imgHeight;
      let position = 0;

      pdf.addImage(imgData, "JPEG", 0, position, imgWidth, imgHeight);
      heightLeft -= pageHeight;

      while (heightLeft >= 0) {
        position = heightLeft - imgHeight;
        pdf.addPage();
        pdf.addImage(imgData, "JPEG", 0, position, imgWidth, imgHeight);
        heightLeft -= pageHeight;
      }

      pdf.save(`AI_팩트체크_${card.category}_${card.keyword}_${card.entryDate}.pdf`);
    } catch (error) {
      console.error("PDF download error:", error);
      alert("PDF 리포트 생성에 실패했습니다: " + error);
    } finally {
      setInstaLoading(false);
    }
  }

  // CRUD: Save/Update Instagram Card
  // CRUD: Save/Update Instagram Card
  async function saveInstaCard() {
    if (!instaInputText.trim() && !instaInputImageUrl) {
      alert("인스타 글 또는 이미지를 추가해주세요.");
      return;
    }

    const dateStr = instaInputDate || entryDate(currentMonth, currentDay, currentYear);
    const [tYear, tMonth, tDay] = dateStr.split("-").map(Number);
    const targetKey = key(tMonth, tDay, tYear);

    const targetPreviousCards = infoTextCards[targetKey] || [];
    registerUndo({
      label: editingInstaCardId ? "정보보관소 글 카드 수정" : "정보보관소 글 카드 추가",
      target: "infoTextCards",
      year: tYear,
      month: tMonth,
      day: tDay,
      previousData: JSON.stringify(targetPreviousCards),
    });

    let originalCard = allInstaCards.find(c => c.id === editingInstaCardId);
    let originalDate = originalCard ? originalCard.entryDate : dateStr;

    if (editingInstaCardId && originalDate !== dateStr) {
      const [oYear, oMonth, oDay] = originalDate.split("-").map(Number);
      const oldKey = key(oMonth, oDay, oYear);
      const oldPreviousCards = infoTextCards[oldKey] || [];
      const updatedOldCards = oldPreviousCards.filter(c => c.id !== editingInstaCardId);
      saveInfoTextCards(oMonth, oDay, updatedOldCards, oYear);
    }

    let nextCards: InfoTextCard[] = [];
    const content = JSON.stringify({
      type: "insta_info",
      title: instaInputTitle.trim(),
      category: instaInputCategory || "기타",
      keyword: instaInputKeyword.trim() || "일반",
      entryDate: dateStr,
      imageUrl: instaInputImageUrl,
      imageStoragePath: instaInputImageStoragePath,
      imageUrls: instaInputImageUrls,
      imageStoragePaths: instaInputImageStoragePaths,
      originalText: instaInputText.trim(),
      extractedText: instaInputExtractedText,
      factCheckResult: originalCard?.factCheckResult || ""
    });

    if (editingInstaCardId) {
      const destinationCards = infoTextCards[targetKey] || [];
      const exists = destinationCards.some(c => c.id === editingInstaCardId);
      if (exists) {
        nextCards = destinationCards.map(c => c.id === editingInstaCardId ? { ...c, content } : c);
      } else {
        nextCards = [...destinationCards, { id: editingInstaCardId, content, createdAt: originalCard?.createdAt || new Date().toISOString() }];
      }
      setEditingInstaCardId(null);
    } else {
      const destinationCards = infoTextCards[targetKey] || [];
      const newCard: InfoTextCard = {
        id: `insta-${Date.now()}`,
        content,
        createdAt: new Date().toISOString()
      };
      nextCards = [...destinationCards, newCard];
    }

    saveInfoTextCards(tMonth, tDay, nextCards, tYear);

    // Sync global states
    await refreshAllInfoData();

    // Reset Form
    setInstaInputTitle("");
    setInstaInputText("");
    setInstaInputImageUrl("");
    setInstaInputImageStoragePath("");
    setInstaInputImageUrls([]);
    setInstaInputImageStoragePaths([]);
    setInstaInputCategory("기타");
    setInstaInputKeyword("");
    setInstaInputExtractedText("");
    setInstaInputImage(null);
    setInstaInputDate(entryDate(currentMonth, currentDay));
    setActiveItem(null);
  }

  // CRUD: Edit Instagram Card Trigger
  function triggerEditInstaCard(card: InstaInfoCard) {
    setEditingInstaCardId(card.id);
    setInstaInputText(card.originalText);
    setInstaInputImageUrl(card.imageUrl || "");
    setInstaInputImageStoragePath(card.imageStoragePath || "");
    setInstaInputImageUrls(card.imageUrls || (card.imageUrl ? [card.imageUrl] : []));
    setInstaInputImageStoragePaths(card.imageStoragePaths || (card.imageStoragePath ? [card.imageStoragePath] : []));
    setInstaInputCategory(card.category);
    setInstaInputKeyword(card.keyword);
    setInstaInputExtractedText(card.extractedText || "");
    setInstaInputDate(card.entryDate);
    setActiveItem({ type: "insta", id: card.id });
  }

  // CRUD: Cancel Edit Instagram Card
  function cancelEditInstaCard() {
    setEditingInstaCardId(null);
    setInstaInputText("");
    setInstaInputImageUrl("");
    setInstaInputImageStoragePath("");
    setInstaInputImageUrls([]);
    setInstaInputImageStoragePaths([]);
    setInstaInputCategory("기타");
    setInstaInputKeyword("");
    setInstaInputExtractedText("");
    setInstaInputImage(null);
    setInstaInputDate(entryDate(currentMonth, currentDay));
  }

  // CRUD: Delete Instagram Card
  async function deleteInstaCard(cardId: string) {
    const targetCard = allInstaCards.find(c => c.id === cardId);
    if (!targetCard) return;

    if (!window.confirm("이 인스타 정보를 삭제할까요?")) return;

    const [tYear, tMonth, tDay] = targetCard.entryDate.split("-").map(Number);
    const cardKey = key(tMonth, tDay, tYear);
    const previousCards = infoTextCards[cardKey] || [];

    registerUndo({
      label: "정보보관소 글 카드 삭제",
      target: "infoTextCards",
      year: tYear,
      month: tMonth,
      day: tDay,
      previousData: JSON.stringify(previousCards),
    });

    if (targetCard.imageStoragePath) {
      void deleteSupabasePhoto("info-photos", "info_photos", targetCard.imageStoragePath);
    }

    const nextCards = previousCards.filter(c => c.id !== cardId);
    saveInfoTextCards(tMonth, tDay, nextCards, tYear);

    // Sync global states
    await refreshAllInfoData();
    if (activeItem?.id === cardId) {
      setActiveItem(null);
    }
  }

  // CRUD: Save/Update Photo Book Item
  async function savePhotoBookItemForm() {
    if (photoBookInputImageUrls.length === 0) {
      alert("포토북에 업로드할 이미지를 추가해주세요.");
      return;
    }

    const primaryUrl = photoBookInputImageUrls[0] || "";
    const primaryStoragePath = photoBookInputImageStoragePaths[0] || "";

    const additionalImages = photoBookInputImageUrls.slice(1).map((url, i) => ({
      url,
      storagePath: photoBookInputImageStoragePaths[i + 1] || ""
    }));

    const dateStr = photoBookInputDate || entryDate(currentMonth, currentDay, currentYear);
    const [tYear, tMonth, tDay] = dateStr.split("-").map(Number);
    const targetKey = key(tMonth, tDay, tYear);

    const targetPreviousItems = infoPhotos[targetKey] || [];

    registerUndo({
      label: editingPhotoBookItemId ? "정보보관소 사진 수정" : "정보보관소 사진 추가",
      target: "infoPhotos",
      photoKey: targetKey,
      year: tYear,
      previousData: JSON.stringify(targetPreviousItems),
    });

    let originalItem = allPhotoBookItems.find(p => p.id === editingPhotoBookItemId);
    const parsedOriginal = originalItem ? parsePhotoBookMemo(originalItem.memo || "") : null;
    const isPinned = parsedOriginal ? (parsedOriginal.isPinned || false) : false;

    const imageMemos = photoBookInputImageUrls.map((_, index) => photoBookInputImageMemos[index] || "");
    const serializedCaption = JSON.stringify({
      type: "photobook",
      keyword: photoBookInputKeyword.trim() || "일반",
      category2: photoBookInputCategory2.trim() || "기타",
      memo: photoBookInputMemo,
      imageMemos,
      additionalImages,
      isPinned
    });

    let originalDate = originalItem ? originalItem.tag : dateStr;
    const originalStoragePath = originalItem?.storagePath || photoBookInputImageStoragePath;

    if (editingPhotoBookItemId && originalDate !== dateStr) {
      const [oYear, oMonth, oDay] = originalDate.split("-").map(Number);
      const oldKey = key(oMonth, oDay, oYear);
      const oldPreviousItems = infoPhotos[oldKey] || [];
      const updatedOldItems = oldPreviousItems.filter(p => p.id !== editingPhotoBookItemId);
      setInfoPhotos(prev => ({ ...prev, [oldKey]: updatedOldItems }));
      saveInfoPhotos(oMonth, oDay, updatedOldItems, oYear);
    }

    let nextPhotosForDay: PhotoItem[] = [];

    if (editingPhotoBookItemId) {
      const destinationItems = infoPhotos[targetKey] || [];
      const exists = destinationItems.some(p => p.id === editingPhotoBookItemId);
      if (exists) {
        nextPhotosForDay = destinationItems.map(item => {
          if (item.id === editingPhotoBookItemId || (item.storagePath && item.storagePath === originalStoragePath)) {
            return { 
              ...item, 
              url: primaryUrl,
              name: primaryStoragePath.split("/").pop() || "photo.jpg",
              storagePath: primaryStoragePath,
              memo: serializedCaption, 
              tag: dateStr,
              isPinned
            };
          }
          return item;
        });
      } else {
        const itemObj: PhotoItem = {
          url: primaryUrl,
          name: primaryStoragePath.split("/").pop() || "photo.jpg",
          tag: dateStr,
          extraTag: "",
          memo: serializedCaption,
          size: "360",
          memoWidth: "360",
          memoHeight: "110",
          storagePath: primaryStoragePath,
          id: editingPhotoBookItemId,
          isPinned
        };
        nextPhotosForDay = [...destinationItems, itemObj];
      }

      if (isSupabaseConfigured && supabase) {
        const updatePayload = {
          caption: serializedCaption,
          entry_date: dateStr,
          public_url: primaryUrl,
          storage_path: primaryStoragePath
        };
        const { error } = editingPhotoBookItemId.startsWith("temp-")
          ? await supabase.from("info_photos").update(updatePayload).eq("storage_path", originalStoragePath)
          : await supabase.from("info_photos").update(updatePayload).eq("id", editingPhotoBookItemId);
        if (error) {
          alert("이미지 메모 저장에 실패했습니다. 다시 저장해 주세요.\n" + error.message);
          return;
        }
      }
      setEditingPhotoBookItemId(null);
    } else {
      const destinationItems = infoPhotos[targetKey] || [];
      const sortOrder = destinationItems.length;
      const uploadedItem: PhotoItem = {
        url: primaryUrl,
        name: primaryStoragePath.split("/").pop() || "photo.jpg",
        tag: dateStr,
        extraTag: "",
        memo: serializedCaption,
        size: "360",
        memoWidth: "360",
        memoHeight: "110",
        storagePath: primaryStoragePath,
        id: `temp-${Date.now()}`
      };

      if (isSupabaseConfigured && supabase) {
        const { data, error } = await supabase.from("info_photos").insert({
          entry_date: dateStr,
          storage_path: uploadedItem.storagePath,
          public_url: uploadedItem.url,
          caption: serializedCaption,
          sort_order: sortOrder,
        }).select("id").maybeSingle();

        if (error) {
          alert("이미지 메모 저장에 실패했습니다. 다시 저장해 주세요.\n" + error.message);
          return;
        }
        if (data?.id) {
          uploadedItem.id = data.id;
        }
      }
      nextPhotosForDay = [...destinationItems, uploadedItem];
    }

    setInfoPhotos(prev => ({ ...prev, [targetKey]: nextPhotosForDay }));
    saveInfoPhotos(tMonth, tDay, nextPhotosForDay, tYear);

    // Sync global states
    await refreshAllInfoData();

    // Reset Form
    setPhotoBookInputImageUrl("");
    setPhotoBookInputImageStoragePath("");
    setPhotoBookInputImageUrls([]);
    setPhotoBookInputImageStoragePaths([]);
    setPhotoBookInputKeyword("");
    setPhotoBookInputCategory2("");
    setPhotoBookInputMemo("");
    setPhotoBookInputImage(null);
    setPhotoBookInputDate(entryDate(currentMonth, currentDay));
    setPhotoBookInputImageMemos([]);
    setPbMemoEditIdx(null);
    setActiveItem(null);
    setPhotoBookTab("index");
  }

  function makePhotoBookRepresentative(index: number) {
    if (index <= 0 || index >= photoBookInputImageUrls.length) return;
    const nextUrls = [...photoBookInputImageUrls];
    const nextPaths = [...photoBookInputImageStoragePaths];
    const nextMemos = [...photoBookInputImageMemos];
    
    const tempUrl = nextUrls[0];
    nextUrls[0] = nextUrls[index];
    nextUrls[index] = tempUrl;
    
    const tempPath = nextPaths[0];
    nextPaths[0] = nextPaths[index];
    nextPaths[index] = tempPath;
    
    const tempMemo = nextMemos[0];
    nextMemos[0] = nextMemos[index];
    nextMemos[index] = tempMemo;
    
    setPhotoBookInputImageUrls(nextUrls);
    setPhotoBookInputImageStoragePaths(nextPaths);
    setPhotoBookInputImageMemos(nextMemos);
    
    setPhotoBookInputImageUrl(nextUrls[0] || "");
    setPhotoBookInputImageStoragePath(nextPaths[0] || "");
  }

  // CRUD: Edit Photo Book Trigger
  async function togglePhotoBookPin(item: PhotoItem) {
    const parsed = parsePhotoBookMemo(item.memo || "");
    const newIsPinned = !parsed.isPinned;
    const newCaption = JSON.stringify({
      type: "photobook",
      keyword: parsed.keyword,
      category2: parsed.category2,
      memo: parsed.memo,
      imageMemos: parsed.imageMemos,
      additionalImages: parsed.additionalImages || [],
      isPinned: newIsPinned
    });

    // 로컬 상태 즉시 업데이트
    setAllPhotoBookItems(prev => prev.map(p =>
      p.id === item.id ? { ...p, memo: newCaption, isPinned: newIsPinned } : p
    ));

    // Supabase 동기화
    if (isSupabaseConfigured && supabase && item.id && !item.id.startsWith("temp-")) {
      await supabase.from("info_photos").update({ caption: newCaption }).eq("id", item.id);
    }
  }

  function triggerEditPhotoBook(item: PhotoItem) {
    const parsed = parsePhotoBookMemo(item.memo || "");
    setEditingPhotoBookItemId(item.id || `temp-${Date.now()}`);
    
    const mainUrl = item.url || "";
    const mainStorage = item.storagePath || "";
    const additionalUrls = parsed.additionalImages?.map(img => img.url) || [];
    const additionalStorages = parsed.additionalImages?.map(img => img.storagePath) || [];

    setPhotoBookInputImageUrl(mainUrl);
    setPhotoBookInputImageStoragePath(mainStorage);
    setPhotoBookInputImageUrls(mainUrl ? [mainUrl, ...additionalUrls] : additionalUrls);
    setPhotoBookInputImageStoragePaths(mainStorage ? [mainStorage, ...additionalStorages] : additionalStorages);

    setPhotoBookInputKeyword(parsed.keyword);
    setPhotoBookInputCategory2(parsed.category2);
    setPhotoBookInputMemo(parsed.memo);
    setPhotoBookInputDate(item.tag);
    setPhotoBookInputImageMemos(parsed.imageMemos || []);
    setPbMemoEditIdx(null);
    setPhotoBookTab("register");
  }

  // CRUD: Cancel Edit Photo Book
  function cancelEditPhotoBook() {
    setEditingPhotoBookItemId(null);
    setPhotoBookInputImageUrl("");
    setPhotoBookInputImageStoragePath("");
    setPhotoBookInputImageUrls([]);
    setPhotoBookInputImageStoragePaths([]);
    setPhotoBookInputKeyword("");
    setPhotoBookInputCategory2("");
    setPhotoBookInputMemo("");
    setPhotoBookInputImage(null);
    setPhotoBookInputDate(entryDate(currentMonth, currentDay));
    setPhotoBookInputImageMemos([]);
    setPbMemoEditIdx(null);
    setPhotoBookTab("index");
  }

  // CRUD: Delete Photo Book Item
  function toPhotobookPersonSource(photo: PhotoItem): PhotobookPersonSource | null {
    if (!photo.id) return null;
    const parsed = parsePhotoBookMemo(photo.memo || "");
    const imageUrls = [
      photo.url,
      ...((parsed.additionalImages || []).map((img) => img.url).filter(Boolean)),
    ].filter(Boolean);
    return {
      id: photo.id,
      keyword: parsed.keyword || "일반",
      category2: parsed.category2 || "기타",
      memo: parsed.memo || "",
      imageMemos: parsed.imageMemos || [],
      tag: photo.tag || "",
      imageUrls,
    };
  }

  async function deletePhotoBookItem(itemId: string) {
    let targetItem = allPhotoBookItems.find(p => p.id === itemId);
    if (!targetItem) return;

    if (!window.confirm("이 포토북 카드를 삭제할까요?")) return;

    const personSource = toPhotobookPersonSource(targetItem);
    const matchedAlbum = personSource ? sceneAlbumForCategory(personSource.category2) : null;
    const keepInSceneAlbum = Boolean(matchedAlbum && personSource);
    if (keepInSceneAlbum && personSource && matchedAlbum) {
      // 분류 앨범에 사진을 남기므로 스토리지 파일은 삭제하지 않음
      keepPersonPhotosFromDeletedItems([personSource], {
        storageKey: matchedAlbum.storageKey,
        categories: matchedAlbum.categories,
      });
    }

    const dateStr = targetItem.tag;
    const [tYear, tMonth, tDay] = dateStr.split("-").map(Number);
    const photoKey = key(tMonth, tDay, tYear);
    const previousItems = infoPhotos[photoKey] || [];

    registerUndo({
      label: "정보보관소 사진 삭제",
      target: "infoPhotos",
      photoKey,
      year: tYear,
      previousData: JSON.stringify(previousItems),
    });

    if (!keepInSceneAlbum) {
      if (targetItem.storagePath) {
        await deleteSupabasePhoto("info-photos", "info_photos", targetItem.storagePath);
      }

      // Delete any additional images from storage
      if (isSupabaseConfigured && supabase) {
        const parsed = parsePhotoBookMemo(targetItem.memo || "");
        if (parsed.additionalImages && parsed.additionalImages.length > 0) {
          for (const img of parsed.additionalImages) {
            if (img.storagePath) {
              const { error: storageError } = await supabase.storage.from("info-photos").remove([img.storagePath]);
              if (storageError) console.warn("Supabase additional photo storage delete error:", storageError.message);
            }
          }
        }
      }
    } else if (isSupabaseConfigured && supabase && targetItem.id) {
      // DB 행만 제거 (스토리지 URL은 분류 앨범 keep용으로 유지)
      try {
        await supabase.from("info_photos").delete().eq("id", targetItem.id);
      } catch (error) {
        console.warn("info_photos row delete for scene-album keep failed", error);
      }
    }

    const nextPhotosForDay = previousItems.filter(p => p.id !== itemId && p.storagePath !== targetItem?.storagePath);
    setInfoPhotos(prev => ({ ...prev, [photoKey]: nextPhotosForDay }));
    saveInfoPhotos(tMonth, tDay, nextPhotosForDay, tYear);

    // Sync global states
    await refreshAllInfoData();
    if (activeItem?.id === itemId) {
      setActiveItem(null);
    }
  }

  // Image upload handler for Photo book
  async function handlePhotoBookImageUpload(files: File | File[]) {
    setInstaLoading(true);
    try {
      const fileList = Array.isArray(files) ? files : [files];
      if (fileList.length === 0) return;

      const uploadedItems: PhotoItem[] = [];
      for (const file of fileList) {
        const item = await uploadPhotoToSupabase(file, "info-photos", currentMonth, currentDay, 999, currentYear);
        if (item) {
          uploadedItems.push(item);
        }
      }

      if (uploadedItems.length > 0) {
        setPhotoBookInputImageUrls(prev => {
          const next = [...prev, ...uploadedItems.map(item => item.url)];
          return next;
        });

        setPhotoBookInputImageStoragePaths(prev => {
          const next = [...prev, ...uploadedItems.map(item => item.storagePath || "")];
          return next;
        });

        // Set primary fallback images if not already set
        setPhotoBookInputImageUrl(prev => prev || uploadedItems[0].url);
        setPhotoBookInputImageStoragePath(prev => prev || uploadedItems[0].storagePath || "");
        setPhotoBookInputImageMemos(prev => [...prev, ...uploadedItems.map(() => "")]);

        // Auto classify photo book using AI!
        await runPhotoBookAIClassification(fileList[0]);
      } else {
        alert("이미지 업로드에 실패했습니다.");
      }
    } catch (e) {
      console.error(e);
      alert("이미지 업로드 중 오류 발생: " + e);
    } finally {
      setInstaLoading(false);
    }
  }

  function updatePhotoBookImageMemo(index: number, value: string) {
    setPhotoBookInputImageMemos((prev) => {
      const length = Math.max(prev.length, photoBookInputImageUrls.length, index + 1);
      const next = Array.from({ length }, (_, itemIndex) => prev[itemIndex] || "");
      next[index] = value;
      return next;
    });
  }

  function renderPhotoBookImageMemoFields() {
    if (photoBookInputImageUrls.length === 0) return null;
    return (
      <div className="pbImageMemoFields">
        {photoBookInputImageUrls.map((url, idx) => (
          <label key={`${idx}-${url.slice(0, 24)}`} className="pbImageMemoField">
            <span>이미지 {idx + 1} 메모 입력</span>
            <textarea
              value={photoBookInputImageMemos[idx] || ""}
              onChange={(event) => updatePhotoBookImageMemo(idx, event.target.value)}
              placeholder="이미지 메모 입력..."
            />
          </label>
        ))}
      </div>
    );
  }

  // Drag & Drop handlers for Photo book
  function handleDragOver(e: React.DragEvent) {
    e.preventDefault();
    e.stopPropagation();
  }

  async function handlePhotoBookDrop(e: React.DragEvent) {
    e.preventDefault();
    e.stopPropagation();
    const files = Array.from(e.dataTransfer.files);
    const imageFiles = files.filter(file => file.type.startsWith("image/"));
    if (imageFiles.length > 0) {
      await handlePhotoBookImageUpload(imageFiles);
    }
  }

  // Clipboard Paste for Photo book
  async function handlePhotoBookPasteZone(event: ClipboardEvent<HTMLDivElement>) {
    const pastedFiles = (Array.from(event.clipboardData.items) as DataTransferItem[])
      .filter(item => item.type.startsWith("image/"))
      .map(item => item.getAsFile())
      .filter((file): file is File => Boolean(file));

    if (pastedFiles.length > 0) {
      event.preventDefault();
      await handlePhotoBookImageUpload(pastedFiles);
    }
  }

  // Clipboard Paste for Instagram Info Management
  async function handleInstaPasteZone(event: ClipboardEvent<HTMLDivElement>) {
    const pastedFiles = (Array.from(event.clipboardData.items) as DataTransferItem[])
      .filter(item => item.type.startsWith("image/"))
      .map(item => item.getAsFile())
      .filter((file): file is File => Boolean(file));

    if (pastedFiles.length > 0) {
      event.preventDefault();
      await handleInstaImageUpload(pastedFiles[0]);
      return;
    }

    const text = event.clipboardData.getData("text");
    if (text) {
      setInstaInputText(prev => prev ? `${prev}\n${text}` : text);
      await runAIClassification(text);
    }
  }

  // Clipboard Paste button handler for Instagram Info Management
  async function pasteInstaImageFromClipboard() {
    try {
      const clipboard = navigator.clipboard as Clipboard & { read?: () => Promise<ClipboardItem[]> };
      if (!clipboard.read) {
        alert("이 브라우저에서는 클립보드 붙여넣기를 지원하지 않습니다. '사진 가져오기'를 사용해 주세요.");
        return;
      }

      const clipboardItems = await clipboard.read();
      let file: File | null = null;

      for (const item of clipboardItems) {
        const imageType = item.types.find(type => type.startsWith("image/"));
        if (!imageType) continue;
        const blob = await item.getType(imageType);
        file = new File([blob], `insta_pasted_${Date.now()}.png`, { type: imageType });
        break;
      }

      if (!file) {
        alert("클립보드에 이미지 데이터가 없습니다. 이미지를 복사한 후 다시 시도해 주세요.");
        return;
      }

      await handleInstaImageUpload(file);
    } catch (e) {
      console.error(e);
      alert("클립보드 접근 권한이 없거나 지원되지 않는 브라우저입니다. 복사한 이미지를 입력 창에 직접 붙여넣거나(Ctrl+V) '사진 가져오기'를 사용해 주세요.");
    }
  }

  // Clipboard Paste button handler for Photo book
  async function pastePhotoBookImageFromClipboard() {
    try {
      const clipboard = navigator.clipboard as Clipboard & { read?: () => Promise<ClipboardItem[]> };
      if (!clipboard.read) {
        alert("이 브라우저에서는 클립보드 붙여넣기를 지원하지 않습니다. '사진 가져오기'를 사용해 주세요.");
        return;
      }

      const clipboardItems = await clipboard.read();
      let file: File | null = null;

      for (const item of clipboardItems) {
        const imageType = item.types.find(type => type.startsWith("image/"));
        if (!imageType) continue;
        const blob = await item.getType(imageType);
        file = new File([blob], `photobook_pasted_${Date.now()}.png`, { type: imageType });
        break;
      }

      if (!file) {
        alert("클립보드에 이미지 데이터가 없습니다. 이미지를 복사한 후 다시 시도해 주세요.");
        return;
      }

      await handlePhotoBookImageUpload(file);
    } catch (e) {
      console.error(e);
      alert("클립보드 접근 권한이 없거나 지원되지 않는 브라우저입니다. 복사한 이미지를 입력 창에 직접 붙여넣거나(Ctrl+V) '사진 가져오기'를 사용해 주세요.");
    }
  }

  // API Call: Auto Classify Photo book
  async function runPhotoBookAIClassification(file?: File, memoText?: string) {
    setInstaLoading(true);
    try {
      let imageBase64 = "";
      let mimeType = "";
      if (file) {
        imageBase64 = await fileToBase64(file);
        mimeType = file.type;
      } else if (photoBookInputImageUrl) {
        try {
          imageBase64 = await imageUrlToBase64(photoBookInputImageUrl);
          mimeType = "image/jpeg";
        } catch (e) {
          console.warn("Failed to fetch image base64 for classification:", e);
        }
      }

      const textContext = memoText || photoBookInputMemo;

      const res = await fetch("/api/gemini", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-gemini-api-key": geminiApiKey || ""
        },
        body: JSON.stringify({
          action: "photobook-classify",
          text: textContext,
          imageBase64,
          mimeType
        })
      });

      const data = await res.json();
      if (data.error) {
        console.warn("Photobook Classification API Error:", data.error);
        return;
      }

      try {
        const parsed = JSON.parse(data.result);
        if (parsed.keyword) setPhotoBookInputKeyword(parsed.keyword);
        if (parsed.category2) setPhotoBookInputCategory2(parsed.category2);
      } catch (e) {
        console.warn("Failed to parse photobook classification JSON:", data.result, e);
      }
    } catch (e) {
      console.error("Photobook classification error:", e);
    } finally {
      setInstaLoading(false);
    }
  }

  // PC share helper: Copy Card to clipboard
  function copyCardToClipboard(card: InstaInfoCard) {
    const text = `[인스타 주요 정보 리포트]
분류: ${card.category}
키워드: ${card.keyword}
작성일자: ${card.entryDate}
상세내용:
${card.originalText}

${card.factCheckResult ? `[Gemini AI 팩트체크]\n${card.factCheckResult}` : ""}`;

    navigator.clipboard.writeText(text).then(() => {
      alert("클립보드에 인스타 정보가 복사되었습니다.");
    }).catch(err => {
      console.error("복사 실패:", err);
      alert("복사 실패했습니다.");
    });
  }

  // PC share helper: Copy Photo Book to clipboard
  function copyPhotoBookToClipboard(photo: any) {
    let text = `[포토북 이미지 정보]
키워드: ${photo.keyword}
2차분류: ${photo.category2}
작성일자: ${photo.tag}
메모:
${photo.memoText}
대표 이미지: ${photo.url}`;

    if (photo.additionalImages && photo.additionalImages.length > 0) {
      text += `\n추가 이미지 목록:\n` + photo.additionalImages.map((img: any, i: number) => `${i + 1}. ${img.url}`).join("\n");
    }

    navigator.clipboard.writeText(text).then(() => {
      alert("클립보드에 포토북 정보가 복사되었습니다.");
    }).catch(err => {
      console.error("복사 실패:", err);
      alert("복사 실패했습니다.");
    });
  }

  // PhotoBook batch sharing helper
  async function shareSelectedPhotoBookItems() {
    const selectedPhotos = allPhotoBookItems.filter(p => p.id && selectedPhotoBookIds.includes(p.id)).map(photo => {
      const parsed = parsePhotoBookMemo(photo.memo || "");
      return {
        ...photo,
        keyword: parsed.keyword,
        category2: parsed.category2,
        memoText: parsed.memo,
        additionalImages: parsed.additionalImages || []
      };
    });
    if (selectedPhotos.length === 0) {
      alert("선택된 포토북 항목이 없습니다.");
      return;
    }

    let text = `[에어제타 포토북 공유]\n총 ${selectedPhotos.length}개의 사진 기록:\n\n`;
    selectedPhotos.forEach((p, idx) => {
      text += `${idx + 1}. #${p.keyword} #${p.category2} (작성일자: ${p.tag})\n`;
      if (p.memoText) text += `메모: ${p.memoText}\n`;
      if (p.url) text += `이미지: ${p.url}\n`;
      if (p.additionalImages && p.additionalImages.length > 0) {
        p.additionalImages.forEach((img, i) => {
          text += `추가 이미지 ${i + 1}: ${img.url}\n`;
        });
      }
      text += `\n`;
    });

    if (typeof navigator !== "undefined" && navigator.share) {
      try {
        await navigator.share({
          title: "에어제타 포토북 앨범",
          text: text,
        });
      } catch (e) {
        console.error("Web Share failed:", e);
      }
    } else {
      navigator.clipboard.writeText(text).then(() => {
        alert("선택한 포토북 정보가 클립보드에 복사되었습니다. 다른 기기나 PC로 공유해 보세요!");
      }).catch(err => {
        console.error("공유 텍스트 복사 실패:", err);
        alert("공유에 실패했습니다.");
      });
    }
  }

  // Instagram batch sharing helper
  async function shareSelectedInstaCards() {
    const selectedCards = allInstaCards.filter(c => selectedInstaCardIds.includes(c.id));
    if (selectedCards.length === 0) {
      alert("선택된 인스타 정보가 없습니다.");
      return;
    }

    let text = `[에어제타 인스타 주요 정보 공유]\n총 ${selectedCards.length}개의 정보 기록:\n\n`;
    selectedCards.forEach((c, idx) => {
      text += `${idx + 1}. [${c.category}] ${c.keyword} (작성일자: ${c.entryDate})\n`;
      text += `본문:\n${c.originalText}\n`;
      if (c.imageUrls && c.imageUrls.length > 0) {
        text += `이미지 목록:\n` + c.imageUrls.map(url => `- ${url}`).join("\n") + "\n";
      }
      if (c.factCheckResult) {
        text += `\n[Gemini AI 팩트체크]\n${c.factCheckResult}\n`;
      }
      text += `\n-------------------\n\n`;
    });

    if (typeof navigator !== "undefined" && navigator.share) {
      try {
        await navigator.share({
          title: "에어제타 인스타 주요 정보 정보북",
          text: text,
        });
      } catch (e) {
        console.error("Web Share failed:", e);
      }
    } else {
      navigator.clipboard.writeText(text).then(() => {
        alert("선택한 인스타 정보가 클립보드에 복사되었습니다. 다른 기기나 PC로 공유해 보세요!");
      }).catch(err => {
        console.error("공유 텍스트 복사 실패:", err);
        alert("공유에 실패했습니다.");
      });
    }
  }

  // PC share helper: Download Card as TXT
  function downloadCardAsTxt(card: InstaInfoCard) {
    const text = `[인스타 주요 정보 리포트]
분류: ${card.category}
키워드: ${card.keyword}
작성일자: ${card.entryDate}
상세내용:
${card.originalText}

${card.factCheckResult ? `[Gemini AI 팩트체크]\n${card.factCheckResult}` : ""}`;

    const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `insta_info_${card.category}_${card.keyword}_${card.entryDate}.txt`;
    link.click();
    URL.revokeObjectURL(url);
  }

  // PC share helper: Download Photo Book as TXT
  function downloadPhotoBookAsTxt(photo: any) {
    let text = `[포토북 이미지 정보]
키워드: ${photo.keyword}
2차분류: ${photo.category2}
작성일자: ${photo.tag}
메모:
${photo.memoText}
대표 이미지: ${photo.url}`;

    if (photo.additionalImages && photo.additionalImages.length > 0) {
      text += `\n추가 이미지 목록:\n` + photo.additionalImages.map((img: any, i: number) => `${i + 1}. ${img.url}`).join("\n");
    }

    const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `photobook_${photo.keyword}_${photo.category2}_${photo.tag}.txt`;
    link.click();
    URL.revokeObjectURL(url);
  }

  function InfoView() {
    const photoCategories2 = [
      "여행", "일상", "음식", "기억", "풍경", "인물", "취미", "She", "기타"
    ];
    const openSceneAlbum = sceneAlbumByTab(photoBookTab);

    // Filter Photo Book list
    const filteredPhotoBookItems = allPhotoBookItems.map(photo => {
      const parsed = parsePhotoBookMemo(photo.memo || "");
      return {
        ...photo,
        keyword: parsed.keyword,
        category2: parsed.category2,
        memoText: parsed.memo,
        imageMemos: parsed.imageMemos || [],
        additionalImages: parsed.additionalImages || [],
        isPinned: parsed.isPinned || photo.isPinned || false
      };
    }).filter(photo => {
      if (!photoSearchKey.trim()) return true;
      const query = photoSearchKey.toLowerCase();
      return (
        photo.keyword.toLowerCase().includes(query) ||
        photo.category2.toLowerCase().includes(query) ||
        photo.tag.toLowerCase().includes(query) ||
        photo.memoText.toLowerCase().includes(query)
      );
    }).sort((a, b) => {
      if (a.isPinned && !b.isPinned) return -1;
      if (!a.isPinned && b.isPinned) return 1;
      return 0;
    });

    const selectedPhotoBookItems = allPhotoBookItems.map(photo => {
      const parsed = parsePhotoBookMemo(photo.memo || "");
      return {
        ...photo,
        keyword: parsed.keyword,
        category2: parsed.category2,
        memoText: parsed.memo,
        additionalImages: parsed.additionalImages || []
      };
    }).filter(photo => selectedPhotoBookIds.includes(photo.id || ""));

    // Find active photobook item details
    let activePhoto: any | undefined;
    if (activeItem && activeItem.type === "photobook") {
      const rawPhoto = allPhotoBookItems.find(p => p.id === activeItem.id);
      if (rawPhoto) {
        const parsed = parsePhotoBookMemo(rawPhoto.memo || "");
        activePhoto = {
          ...rawPhoto,
          keyword: parsed.keyword,
          category2: parsed.category2,
          memoText: parsed.memo,
          imageMemos: parsed.imageMemos || [],
          additionalImages: parsed.additionalImages || []
        };
      }
    }

    return (
      <section>
        <div className="box info-box" style={{ border: "2px solid var(--deep)", minHeight: 740 }} tabIndex={0}>
          {/* Header */}
          <div className="info-head info-head-one-line" style={{ marginBottom: "20px" }}>
            <div className="info-title-one-line">
              <h2 className="info-title">📂 정보보관소 지식 Wiki</h2>
              <button type="button" className="pill-btn" onClick={() => {
                if (!infoState.confirmLeaveGeneralInfoCollect()) return;
                openCalendar(currentMonth);
              }}>📅 월간 캘린더</button>
            </div>

            <div className="info-action-one-line">
              <button type="button" className="pill-btn" onClick={() => {
                if (!infoState.confirmLeaveGeneralInfoCollect()) return;
                openDiary(currentMonth, currentDay);
              }}>✍️ 일기</button>
              <button type="button" className="undo-btn" onClick={applyUndo} disabled={!undoHistory.length}>↩ 되돌리기</button>
            </div>
          </div>

          <StorageUsageBar />

          {/* Tab Selector */}
          <div className="info-subview-tabs" style={{ marginBottom: "20px", display: "flex", gap: "10px" }}>
            <button
              type="button"
              className={`info-subview-tab ${infoSubView === "generalInfo" ? "active" : ""}`}
              onClick={() => {
                setInfoSubView("generalInfo");
                setActiveItem(null);
              }}
              style={{ flex: 1, padding: "10px", borderRadius: "8px", border: "1px solid rgba(255,255,255,0.1)", background: infoSubView === "generalInfo" ? "rgba(122,184,255,0.15)" : "transparent", color: infoSubView === "generalInfo" ? "#7ab8ff" : "#ccc", cursor: "pointer" }}
            >
              📂 정보 인덱스
            </button>
            <button
              type="button"
              className={`info-subview-tab ${infoSubView === "photobook" ? "active" : ""}`}
              onClick={() => {
                if (!infoState.confirmLeaveGeneralInfoCollect()) return;
                setInfoSubView("photobook");
                setActiveItem(null);
                setEditingPhotoBookItemId(null);
              }}
              style={{ flex: 1, padding: "10px", borderRadius: "8px", border: "1px solid rgba(255,255,255,0.1)", background: infoSubView === "photobook" ? "rgba(122,184,255,0.15)" : "transparent", color: infoSubView === "photobook" ? "#7ab8ff" : "#ccc", cursor: "pointer" }}
            >
              📖 포토북 (Photo Book)
            </button>
          </div>

          {infoSubView === "generalInfo" ? (
            /* Render Chapter 3 Component */
            <Chapter3Info
              generalInfoDraft={infoState.generalInfoDraft}
              setGeneralInfoDraft={infoState.setGeneralInfoDraft}
              generalInfoEditingId={infoState.generalInfoEditingId}
              setGeneralInfoKeywordText={infoState.setGeneralInfoKeywordText}
              generalInfoRichTextEditorKey={infoState.generalInfoRichTextEditorKey}
              generalInfoRichTextRef={infoState.generalInfoRichTextRef}
              generalInfoRichTextInitialHtml={infoState.generalInfoRichTextInitialHtml}
              syncGeneralInfoRichTextToDraft={infoState.syncGeneralInfoRichTextToDraft}
              handleGeneralInfoRichPaste={infoState.handleGeneralInfoRichPaste}
              handleGeneralInfoRichCommand={infoState.handleGeneralInfoRichCommand}
              handleGeneralInfoRichInput={infoState.handleGeneralInfoRichInput}
              handleGeneralInfoRichEditorClick={infoState.handleGeneralInfoRichEditorClick}
              handleGeneralInfoRichImagePick={infoState.handleGeneralInfoRichImagePick}
              uploadRichImages={infoState.handleGeneralInfoUploadRichImages}
              getGeneralInfoToolbarButtonStyle={infoState.getGeneralInfoToolbarButtonStyle}
              handleResetGeneralInfoDraft={infoState.handleResetGeneralInfoDraft}
              handleUndoGeneralInfoDraft={infoState.handleUndoGeneralInfoDraft}
              generalInfoDraftBackup={infoState.generalInfoDraftBackup}
              handleAddGeneralInfoParagraph={infoState.handleAddGeneralInfoParagraph}
              handleRemoveGeneralInfoParagraph={infoState.handleRemoveGeneralInfoParagraph}
              handleGeneralInfoFileUpload={infoState.handleGeneralInfoFileUpload}
              handleClearGeneralInfoCoverImage={infoState.handleClearGeneralInfoCoverImage}
              handleClearGeneralInfoInfographics={infoState.handleClearGeneralInfoInfographics}
              handleRemoveGeneralInfoMediaItem={infoState.handleRemoveGeneralInfoMediaItem}
              handleConfirmGeneralInfo={infoState.handleConfirmGeneralInfo}
              handleExtractGeneralInfoUrl={infoState.handleExtractGeneralInfoUrl}
              isExtractingGeneralInfoUrl={infoState.isExtractingGeneralInfoUrl}
              generalInfoUrlMeta={infoState.generalInfoUrlMeta}
              generalInfoUrlNotice={infoState.generalInfoUrlNotice}
              webReaderUrl={infoState.webReaderUrl}
              setWebReaderUrl={infoState.setWebReaderUrl}
              isReadingWebUrl={infoState.isReadingWebUrl}
              webReaderNotice={infoState.webReaderNotice}
              importWebPageIntoBody={infoState.importWebPageIntoBody}
              handleCancelEditGeneralInfo={infoState.handleCancelEditGeneralInfo}
              handleStartNewGeneralInfo={infoState.handleStartNewGeneralInfo}
              confirmLeaveGeneralInfoCollect={infoState.confirmLeaveGeneralInfoCollect}
              generalInfoDeleteUndo={infoState.generalInfoDeleteUndo}
              handleUndoDeleteGeneralInfo={infoState.handleUndoDeleteGeneralInfo}
              handleStartEditGeneralInfo={infoState.handleStartEditGeneralInfo}
              handleDeleteGeneralInfo={infoState.handleDeleteGeneralInfo}
              handleImportGeneralInfoAppFile={infoState.handleImportGeneralInfoAppFile}
              handleExportGeneralInfoAppBundle={infoState.handleExportGeneralInfoAppBundle}
              handleExportSelectedGeneralInfoAppFiles={infoState.handleExportSelectedGeneralInfoAppFiles}
              handleOpenGeneralInfoTempDraft={infoState.handleOpenGeneralInfoTempDraft}
              generalInfoItems={infoState.generalInfoItems}
              filteredGeneralInfoItems={infoState.filteredGeneralInfoItems}
              generalInfoSearchTerm={infoState.generalInfoSearchTerm}
              setGeneralInfoSearchTerm={infoState.setGeneralInfoSearchTerm}
              setGeneralInfoDetailId={infoState.setGeneralInfoDetailId}
              generalInfoDetailId={infoState.generalInfoDetailId}
              generalInfoActiveTab={infoState.generalInfoActiveTab}
              setGeneralInfoActiveTab={infoState.setGeneralInfoActiveTab}
              handleTogglePinGeneralInfo={infoState.handleTogglePinGeneralInfo}
              loadGeneralInfoItemsFromSupabase={infoState.loadGeneralInfoItemsFromSupabase}
              generalInfoSupabaseStatus={infoState.generalInfoSupabaseStatus}
              generalInfoCategories={infoState.generalInfoCategories}
              normalizeGeneralInfoMediaItems={infoState.normalizeGeneralInfoMediaItems}
              getGeneralInfoDisplayMediaItems={infoState.getGeneralInfoDisplayMediaItems}
              handleSaveTemporaryGeneralInfoDraft={infoState.handleSaveTemporaryGeneralInfoDraft}
              onOpenTheme={(themeId) => {
                if (!infoState.confirmLeaveGeneralInfoCollect()) return;
                openTheme(themeId);
              }}
            />
          ) : (
            /* Photo Book Tab-based Layout */
            <div style={{ width: "100%" }}>
              {/* Tab buttons */}
              <div className="ch3TabBar pbPhotoBookTabs">
                <button
                  className={`ch3TabBtn ${photoBookTab === "index" ? "active" : ""}`}
                  onClick={() => setPhotoBookTab("index")}
                >포토북 인덱스</button>
                <button
                  className={`ch3TabBtn ${photoBookTab === "register" ? "active" : ""}`}
                  onClick={() => {
                    setActiveItem(null);
                    setEditingPhotoBookItemId(null);
                    setPhotoBookInputKeyword("");
                    setPhotoBookInputCategory2("여행");
                    setPhotoBookInputMemo("");
                    setPhotoBookInputImageUrl("");
                    setPhotoBookInputImageStoragePath("");
                    setPhotoBookInputImageUrls([]);
                    setPhotoBookInputImageStoragePaths([]);
                    setPhotoBookInputDate(entryDate(currentMonth, currentDay));
                    setPhotoBookTab("register");
                  }}
                >포토북 등록</button>
                <button
                  className={`ch3TabBtn tabPersonalAlbum ${photoBookTab === "personal-album" ? "active" : ""}`}
                  onClick={() => setPhotoBookTab("personal-album")}
                >개인앨범</button>
              </div>

              {/* Register Tab: edit / create / detail forms */}
              {photoBookTab === "register" && (
              <div style={{ position: "relative" }}>
                {/* Scroll to Top Button */}
                <button
                  type="button"
                  className="scroll-to-top-btn"
                  onClick={(e) => {
                    if (window.innerWidth <= 900) {
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    } else {
                      e.currentTarget.parentElement?.scrollTo({ top: 0, behavior: 'smooth' });
                    }
                  }}
                  title="맨위로"
                >맨 위로 ↑</button>
{/* 선택 액션 바는 인덱스 탭으로 이동 */}

                {activeItem ? (
                  /* Detail/Edit View */
                  activeItem.type === "photobook" && activePhoto ? (
                    editingPhotoBookItemId === activePhoto.id ? (
                      /* Photo Book Edit Form */
                      <div className="insta-input-card" style={{ background: "transparent", border: "none", padding: 0 }}>
                        <h3 className="form-title" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "nowrap", gap: "10px" }}>
                          <span>📝 포토북 메모 수정</span>
                          <span style={{ fontSize: "13px", color: "#ccc", fontWeight: "normal", display: "inline-flex", alignItems: "center", gap: "5px", whiteSpace: "nowrap" }}>
                            작성일자:
                            <input
                              type="date"
                              className="info-date-input"
                              min="2026-05-01"
                              max="2036-12-31"
                              value={photoBookInputDate}
                              onChange={e => setPhotoBookInputDate(e.target.value)}
                            />
                          </span>
                        </h3>

                        <div 
                          className="insta-paste-zone" 
                          onPaste={handlePhotoBookPasteZone} 
                          onDragOver={handleDragOver}
                          onDrop={handlePhotoBookDrop}
                          tabIndex={0}
                          style={{ minHeight: "120px", display: "flex", flexDirection: "column", justifyContent: "center", alignItems: "center", border: "2px dashed rgba(255,255,255,0.15)", borderRadius: "10px", padding: "15px", background: "rgba(0,0,0,0.15)", outline: "none" }}
                        >
                          {photoBookInputImageUrls.length > 0 ? (
                            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(60px, 1fr))", gap: "6px", width: "100%" }}>
                              {photoBookInputImageUrls.map((url, idx) => (
                                <div key={idx} style={{ display: "flex", flexDirection: "column", alignItems: "center" }}>
                                  <div style={{ position: "relative", width: "52px", height: "52px", borderRadius: "5px", overflow: "hidden", border: idx === 0 ? "2px solid #eab308" : pbMemoEditIdx === idx ? "2px solid #62b19b" : "1px solid rgba(255,255,255,0.2)" }}>
                                    <img
                                      src={url}
                                      alt={`미리보기 ${idx + 1}`}
                                      style={{ width: "100%", height: "100%", objectFit: "cover", cursor: "pointer" }}
                                      onClick={() => setPbMemoEditIdx(pbMemoEditIdx === idx ? null : idx)}
                                    />
                                    <button 
                                      type="button" 
                                      className="remove-preview-btn" 
                                      title="이미지 삭제" 
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        const nextUrls = [...photoBookInputImageUrls];
                                        const nextPaths = [...photoBookInputImageStoragePaths];
                                        const nextMemos = [...photoBookInputImageMemos];
                                        nextUrls.splice(idx, 1);
                                        nextPaths.splice(idx, 1);
                                        nextMemos.splice(idx, 1);
                                        setPhotoBookInputImageUrls(nextUrls);
                                        setPhotoBookInputImageStoragePaths(nextPaths);
                                        setPhotoBookInputImageMemos(nextMemos);
                                        setPhotoBookInputImageUrl(nextUrls[0] || "");
                                        setPhotoBookInputImageStoragePath(nextPaths[0] || "");
                                        if (pbMemoEditIdx === idx) setPbMemoEditIdx(null);
                                      }}
                                      style={{ position: "absolute", top: "2px", right: "2px", background: "rgba(239, 68, 68, 0.8)", color: "#fff", border: "none", borderRadius: "50%", width: "18px", height: "18px", display: "flex", alignItems: "center", justifyContent: "center", fontSize: "12px", cursor: "pointer" }}
                                    >×</button>
                                  </div>
                                  <div className="generalInfoDraftMediaHint" onClick={() => setPbMemoEditIdx(pbMemoEditIdx === idx ? null : idx)}>
                                    {photoBookInputImageMemos[idx] ? "📝 메모" : "＋ 메모"}
                                  </div>
                                  {idx === 0 ? (
                                    <span style={{ fontSize: "10px", color: "#eab308", fontWeight: "bold", marginTop: "3px" }}>★ 대표</span>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => makePhotoBookRepresentative(idx)}
                                      style={{
                                        marginTop: "3px",
                                        background: "rgba(234, 179, 8, 0.15)",
                                        color: "#facc15",
                                        border: "1px solid rgba(234, 179, 8, 0.4)",
                                        borderRadius: "4px",
                                        fontSize: "9px",
                                        padding: "1px 4px",
                                        cursor: "pointer",
                                        fontWeight: "bold"
                                      }}
                                    >
                                      ★ 대표 설정
                                    </button>
                                  )}
                                  {pbMemoEditIdx === idx && (
                                    <div className="generalInfoMediaMemoEdit">
                                      <textarea
                                        className="generalInfoMediaMemoTextarea"
                                        value={photoBookInputImageMemos[idx] || ""}
                                        onChange={e => {
                                          const next = [...photoBookInputImageMemos];
                                          next[idx] = e.target.value;
                                          setPhotoBookInputImageMemos(next);
                                        }}
                                        placeholder="이미지 메모 입력..."
                                        autoFocus
                                      />
                                      <div className="generalInfoMediaMemoEditActions">
                                        <button className="generalInfoMediaMemoBtnOk" onClick={() => setPbMemoEditIdx(null)}>✓ 완료</button>
                                        {photoBookInputImageMemos[idx] && (
                                          <button className="generalInfoMediaMemoBtnDelete" onClick={() => {
                                            const next = [...photoBookInputImageMemos];
                                            next[idx] = "";
                                            setPhotoBookInputImageMemos(next);
                                            setPbMemoEditIdx(null);
                                          }}>✕ 삭제</button>
                                        )}
                                      </div>
                                    </div>
                                  )}
                                  {pbMemoEditIdx !== idx && photoBookInputImageMemos[idx] && (
                                    <div className="generalInfoMediaMemoDisplay">
                                      <p className="generalInfoMediaMemoText">{photoBookInputImageMemos[idx]}</p>
                                      <div className="generalInfoMediaMemoActions">
                                        <button className="generalInfoMediaMemoBtn generalInfoMediaMemoBtnEdit" onClick={() => setPbMemoEditIdx(idx)}>(0)</button>
                                        <button className="generalInfoMediaMemoBtn generalInfoMediaMemoBtnDel" onClick={() => {
                                          const next = [...photoBookInputImageMemos];
                                          next[idx] = "";
                                          setPhotoBookInputImageMemos(next);
                                        }}>(-)</button>
                                      </div>
                                    </div>
                                  )}
                                </div>
                              ))}
                              <label style={{ display: "flex", flexDirection: "column", justifyContent: "center", alignItems: "center", width: "52px", height: "52px", borderRadius: "5px", border: "1px dashed rgba(255,255,255,0.4)", background: "rgba(255,255,255,0.05)", cursor: "pointer", fontSize: "11px", color: "#ccc" }}>
                                <span>➕ 추가</span>
                                <input
                                  type="file"
                                  accept="image/*"
                                  multiple
                                  className="hidden-input"
                                  style={{ display: "none" }}
                                  onChange={async e => {
                                    const files = Array.from(e.target.files || []) as File[];
                                    if (files.length > 0) await handlePhotoBookImageUpload(files);
                                  }}
                                />
                              </label>
                            </div>
                          ) : (
                            <div className="paste-placeholder">
                              <span className="icon">📖</span>
                              <p>여기에 이미지를 드롭하거나 복사-붙여넣기(Ctrl+V) 하세요. (여러 장 가능)</p>
                            </div>
                          )}
                        </div>

                        {renderPhotoBookImageMemoFields()}
                        <div className="info-image-actions" style={{ display: "flex", gap: "10px", marginTop: "10px", flexWrap: "wrap" }}>
                          <label className="file-select-btn" style={{ margin: 0 }}>
                            📸 사진 가져오기
                            <input
                              type="file"
                              accept="image/*"
                              multiple
                              className="hidden-input"
                              onChange={async e => {
                                const files = Array.from(e.target.files || []) as File[];
                                if (files.length > 0) await handlePhotoBookImageUpload(files);
                              }}
                            />
                          </label>
                          <button
                            type="button"
                            className="file-select-btn"
                            onClick={pastePhotoBookImageFromClipboard}
                            style={{ margin: 0 }}
                          >
                            📋 클립보드 붙여넣기
                          </button>
                        </div>

                        {/* 📱 아이폰 이미지/인스타 붙여넣기 존 */}
                        <div
                          className="generalInfoIphonePasteZone"
                          contentEditable
                          suppressContentEditableWarning
                          role="textbox"
                          tabIndex={0}
                          onPaste={async (e) => {
                            e.preventDefault();
                            const items = Array.from(e.clipboardData.items);
                            const files: File[] = [];
                            for (const item of items) {
                              if (item.kind === "file" && item.type.startsWith("image/")) {
                                const f = item.getAsFile();
                                if (f) files.push(f);
                              }
                            }
                            if (files.length > 0) {
                              await handlePhotoBookImageUpload(files);
                            } else {
                              const text = e.clipboardData.getData("text/plain") || e.clipboardData.getData("text/uri-list");
                              if (text.trim()) alert(`붙여넣기된 텍스트:\n${text.trim().slice(0, 100)}`);
                            }
                          }}
                          style={{ textAlign: "center", display: "flex", alignItems: "center", justifyContent: "center", padding: "12px", cursor: "pointer", marginTop: "8px" }}
                        >
                          <strong>📱 아이폰 이미지 / 인스타 링크 붙여넣기</strong>
                        </div>

                        <div className="input-group" style={{ marginTop: "15px" }}>
                          <label className="field-label">키워드 (1-2단어):</label>
                          <input
                            type="text"
                            className="info-title-input"
                            style={{
                              width: "100%",
                              padding: "10px",
                              borderRadius: "8px",
                              border: "1px solid rgba(255,255,255,0.15)",
                              background: "rgba(0,0,0,0.2)",
                              color: "#fff",
                              boxSizing: "border-box",
                              fontSize: "14px"
                            }}
                            placeholder="예: 가족, 바다, 일상"
                            value={photoBookInputKeyword}
                            onChange={e => setPhotoBookInputKeyword(e.target.value)}
                          />
                        </div>

                        <div className="input-group" style={{ marginTop: "15px" }}>
                          <label className="field-label">2차 분류 선택:</label>
                          <select
                            className="info-category-select"
                            style={{
                              width: "100%",
                              padding: "10px",
                              borderRadius: "8px",
                              border: "1px solid rgba(255,255,255,0.15)",
                              background: "rgba(0,0,0,0.2)",
                              color: "#fff",
                              fontSize: "14px"
                            }}
                            value={photoBookInputCategory2}
                            onChange={e => setPhotoBookInputCategory2(e.target.value)}
                          >
                            {photoCategories2.map(cat => (
                              <option key={cat} value={cat}>{cat}</option>
                            ))}
                          </select>
                        </div>

                        <div className="input-group" style={{ marginTop: "15px" }}>
                          <label className="field-label">메모 내용:</label>
                          <textarea
                            ref={photoBookMemoEditRef}
                            className="info-text-textarea generalInfoFormattedTextView pbMemoField"
                            style={{
                              width: "100%",
                              minHeight: "200px",
                              height: "auto",
                              boxSizing: "border-box",
                              resize: "none",
                              overflow: "hidden"
                            }}
                            placeholder="사진에 관련된 메모나 일기 내용을 입력하세요."
                            value={photoBookInputMemo}
                            onChange={(e) => {
                              setPhotoBookInputMemo(e.target.value);
                              resizePhotoBookMemoField(e.target);
                            }}
                          />
                        </div>

                        <div className="index-preview-box" style={{ margin: "15px 0" }}>
                          <span className="preview-label">생성될 Index 형식:</span>
                          <span className="preview-value">#{photoBookInputKeyword.trim() || "keyword"}#{photoBookInputCategory2.trim() || "분류"}#{photoBookInputDate}</span>
                        </div>

                        <div style={{ position: "sticky", bottom: "70px", zIndex: 10, background: "rgba(10,18,32,0.92)", borderTop: "1px solid rgba(255,255,255,0.1)", padding: "12px 0", marginTop: "24px", marginBottom: "20px", display: "flex", gap: "10px", flexWrap: "wrap", backdropFilter: "blur(6px)" }}>
                          <button type="button" className="pill-btn save-btn" onClick={savePhotoBookItemForm} style={{ fontSize: "15px", padding: "12px 28px", fontWeight: "bold" }}>💾 수정 완료</button>
                          <button type="button" className="pill-btn cancel-btn" onClick={cancelEditPhotoBook} style={{ background: "rgba(255,255,255,0.08)", color: "#fff", fontSize: "14px", padding: "12px 22px" }}>✕ 취소</button>
                        </div>
                      </div>
                    ) : (
                      /* Photo Book Detail View */
                      <div className="info-detail-view" style={{ color: "#fff" }}>
                        <h3 className="detail-title" style={{ fontSize: "20px", display: "flex", justifyContent: "space-between", alignItems: "center", borderBottom: "1px solid rgba(255,255,255,0.1)", paddingBottom: "10px" }}>
                          <span>📖 포토북 상세 보기</span>
                          <span style={{ fontSize: "14px", fontWeight: "normal", color: "#aaa" }}>작성일: {activePhoto.tag}</span>
                        </h3>

                        {activePhoto.url && (() => {
                          const allImgUrls: string[] = [activePhoto.url, ...(activePhoto.additionalImages?.map((img: any) => img.url) || [])];
                          const curUrl = activePreviewPhotoUrl || activePhoto.url;
                          const curIdx = allImgUrls.indexOf(curUrl) === -1 ? 0 : allImgUrls.indexOf(curUrl);
                          const hasPrev = curIdx > 0;
                          const hasNext = curIdx < allImgUrls.length - 1;
                          const imageMemo = String((activePhoto.imageMemos || [])[curIdx] || "").trim();
                          const entryMemo = String(activePhoto.memoText || "").trim();
                          const overlayMemo = imageMemo;
                          const arrowBtnStyle: React.CSSProperties = {
                            position: "absolute",
                            top: "50%",
                            transform: "translateY(-50%)",
                            background: "rgba(0,0,0,0.52)",
                            border: "1px solid rgba(255,255,255,0.18)",
                            borderRadius: "50%",
                            width: 44,
                            height: 44,
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            color: "#fff",
                            fontSize: 22,
                            cursor: "pointer",
                            zIndex: 10,
                            userSelect: "none",
                            lineHeight: 1,
                            transition: "background 0.15s",
                            flexShrink: 0,
                          };
                          return (
                            <div className="detail-media-container" style={{ textAlign: "center", margin: "15px 0", background: "rgba(0,0,0,0.15)", borderRadius: "10px", padding: "12px", minHeight: "65vh", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center" }}>
                              {/* 이미지 + 좌우 화살표 */}
                              <div style={{ position: "relative", width: "100%", display: "flex", alignItems: "center", justifyContent: "center" }}>
                                {allImgUrls.length > 1 && (
                                  <button
                                    type="button"
                                    style={{ ...arrowBtnStyle, left: 0, opacity: hasPrev ? 1 : 0.25, pointerEvents: hasPrev ? "auto" : "none" }}
                                    onClick={() => setActivePreviewPhotoUrl(allImgUrls[curIdx - 1])}
                                    aria-label="이전 이미지"
                                  >
                                    ‹
                                  </button>
                                )}
                                {overlayMemo ? (
                                  <div className={`pbImageMemoPin ${isPhotoMemoExpanded ? "is-open" : ""} ${overlayMemo.length > 80 ? "has-more" : ""}`}>
                                    {overlayMemo}
                                    {overlayMemo.length > 80 ? (
                                      <button
                                        type="button"
                                        className="pbImageMemoPinMore"
                                        onClick={(event) => {
                                          event.stopPropagation();
                                          setIsPhotoMemoExpanded((open) => !open);
                                        }}
                                      >
                                        {isPhotoMemoExpanded ? "접기" : "전체"}
                                      </button>
                                    ) : null}
                                  </div>
                                ) : null}
                                <img
                                  src={curUrl}
                                  alt="포토북 상세 사진"
                                  style={{ width: "100%", height: "auto", minHeight: "60vh", maxWidth: "100%", borderRadius: "8px", cursor: "zoom-in", objectFit: "contain", display: "block" }}
                                  onClick={() => { window.open(curUrl, "_blank"); }}
                                />
                                {allImgUrls.length > 1 && (
                                  <button
                                    type="button"
                                    style={{ ...arrowBtnStyle, right: 0, opacity: hasNext ? 1 : 0.25, pointerEvents: hasNext ? "auto" : "none" }}
                                    onClick={() => setActivePreviewPhotoUrl(allImgUrls[curIdx + 1])}
                                    aria-label="다음 이미지"
                                  >
                                    ›
                                  </button>
                                )}
                              </div>

                              {/* 이미지 인덱스 표시 + 썸네일 */}
                              {allImgUrls.length > 1 && (
                                <>
                                  <div style={{ fontSize: "12px", color: "#94a3b8", marginTop: "8px" }}>
                                    {curIdx + 1} / {allImgUrls.length}
                                  </div>
                                  <div style={{ display: "flex", justifyContent: "center", gap: "8px", marginTop: "10px", flexWrap: "wrap" }}>
                                    {allImgUrls.map((imgUrl, idx) => (
                                      <div
                                        key={idx}
                                        onClick={() => setActivePreviewPhotoUrl(imgUrl)}
                                        style={{
                                          width: "56px", height: "56px", borderRadius: "4px", overflow: "hidden",
                                          border: idx === curIdx ? "2px solid #62b19b" : "2px solid transparent",
                                          cursor: "pointer",
                                          opacity: idx === curIdx ? 1 : 0.55,
                                          transition: "all 0.2s",
                                        }}
                                      >
                                        <img src={imgUrl} alt={`이미지 ${idx + 1}`} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
                                      </div>
                                    ))}
                                  </div>
                                </>
                              )}

                              {imageMemo && entryMemo && imageMemo !== entryMemo ? (
                                <div className="generalInfoDetailMediaMemo" style={{ marginTop: "12px", padding: "12px 16px", borderRadius: "10px", background: "rgba(98,177,155,0.12)", border: "1px solid rgba(98,177,155,0.3)" }}>
                                  <span className="generalInfoDetailMediaMemoIcon" style={{ fontSize: "22px", marginRight: "8px" }}>📝</span>
                                  <span className="generalInfoDetailMediaMemoText" style={{ fontSize: "18px", lineHeight: "1.7", fontWeight: "500" }}>{entryMemo}</span>
                                </div>
                              ) : null}
                            </div>
                          );
                        })()}

                        <div className="detail-meta-grid" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px", margin: "15px 0", background: "rgba(255,255,255,0.03)", padding: "10px", borderRadius: "8px" }}>
                          <div>
                            <strong style={{ color: "#62b19b" }}>🔑 키워드:</strong> <span style={{ fontSize: "15px", fontWeight: "bold" }}>#{activePhoto.keyword}</span>
                          </div>
                          <div>
                            <strong style={{ color: "#62b19b" }}>📂 2차 분류:</strong> <span style={{ fontSize: "15px", fontWeight: "bold" }}>{activePhoto.category2}</span>
                          </div>
                        </div>

                        {!activePhoto.url ? <div className="detail-content-box" style={{ margin: "20px 0" }}>
                          <h4 style={{ margin: "0 0 8px 0", color: "#aaa", fontSize: "17px" }}>📝 메모 내용</h4>
                          <div style={{
                            background: "rgba(0,0,0,0.15)",
                            border: "1px solid rgba(255,255,255,0.08)",
                            borderRadius: "8px",
                            padding: "18px",
                            fontSize: "22px",
                            lineHeight: "1.7",
                            wordBreak: "break-all",
                            whiteSpace: "pre-wrap",
                            maxHeight: isPhotoMemoExpanded ? "none" : "200px",
                            overflow: "hidden",
                            position: "relative"
                          }} className="infobook-card-memo">
                            {activePhoto.memoText || "입력된 메모가 없습니다."}
                            {!isPhotoMemoExpanded && activePhoto.memoText && activePhoto.memoText.length > 150 && (
                              <div style={{
                                position: "absolute",
                                bottom: 0,
                                left: 0,
                                right: 0,
                                height: "40px",
                                background: "linear-gradient(to top, rgba(15,23,42,0.95), transparent)",
                                pointerEvents: "none"
                              }} />
                            )}
                          </div>
                          {activePhoto.memoText && activePhoto.memoText.length > 150 && (
                            <button
                              type="button"
                              onClick={() => setIsPhotoMemoExpanded(!isPhotoMemoExpanded)}
                              style={{
                                width: "100%",
                                padding: "6px 0",
                                marginTop: "6px",
                                background: "rgba(255,255,255,0.05)",
                                border: "1px solid rgba(255,255,255,0.08)",
                                borderRadius: "6px",
                                color: "#62b19b",
                                fontSize: "12px",
                                fontWeight: "bold",
                                cursor: "pointer",
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "center",
                                gap: "4px"
                              }}
                            >
                              {isPhotoMemoExpanded ? "🔼 접기" : "🔽 메모 전체 보기 (펼치기)"}
                            </button>
                          )}
                        </div> : null}

                        <div className="info-detail-actions no-print">
                          <button type="button" className="action-btn" onClick={() => { setActiveItem(null); setPhotoBookTab("index"); }} style={{ background: "rgba(255,255,255,0.08)", color: "#fff" }}>🏠 목록으로</button>
                          <button type="button" className="action-btn" onClick={() => triggerEditPhotoBook(activePhoto!)}>✏️ 수정</button>
                          <button type="button" className="action-btn delete-btn" onClick={() => deletePhotoBookItem(activePhoto!.id!)}>🗑️ 삭제</button>
                          <button type="button" className="action-btn" onClick={() => copyPhotoBookToClipboard(activePhoto!)}>📋 복사</button>
                          <button type="button" className="action-btn" onClick={() => downloadPhotoBookAsTxt(activePhoto!)}>📥 TXT 다운로드</button>
                        </div>
                      </div>
                    )
                  ) : (
                    <div className="empty-state">정보를 불러올 수 없습니다.</div>
                  )
                ) : (
                  /* Creation Mode Form */
                  <div className="insta-view-container">
                    {/* Photo Book Create Form */}
                    <div className="insta-input-card" style={{ background: "transparent", border: "none", padding: 0 }}>
                      <h3 className="form-title" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "nowrap", gap: "10px" }}>
                        <span>📖 포토북 (Photo Book) 등록</span>
                        <span style={{ fontSize: "13px", color: "#ccc", fontWeight: "normal", display: "inline-flex", alignItems: "center", gap: "5px", whiteSpace: "nowrap" }}>
                          작성일자:
                          <input
                            type="date"
                            className="info-date-input"
                            min="2026-05-01"
                            max="2036-12-31"
                            value={photoBookInputDate}
                            onChange={e => setPhotoBookInputDate(e.target.value)}
                          />
                        </span>
                      </h3>

                      <div 
                        className="insta-paste-zone" 
                        onPaste={handlePhotoBookPasteZone} 
                        onDragOver={handleDragOver}
                        onDrop={handlePhotoBookDrop}
                        tabIndex={0}
                        style={{ minHeight: "120px", display: "flex", flexDirection: "column", justifyContent: "center", alignItems: "center", border: "2px dashed rgba(255,255,255,0.15)", borderRadius: "10px", padding: "15px", background: "rgba(0,0,0,0.15)", outline: "none" }}
                      >
                        {photoBookInputImageUrls.length > 0 ? (
                          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(60px, 1fr))", gap: "6px", width: "100%" }}>
                            {photoBookInputImageUrls.map((url, idx) => (
                              <div key={idx} style={{ display: "flex", flexDirection: "column", alignItems: "center" }}>
                                <div style={{ position: "relative", width: "52px", height: "52px", borderRadius: "5px", overflow: "hidden", border: idx === 0 ? "2px solid #eab308" : pbMemoEditIdx === idx ? "2px solid #62b19b" : "1px solid rgba(255,255,255,0.2)" }}>
                                  <img
                                    src={url}
                                    alt={`미리보기 ${idx + 1}`}
                                    style={{ width: "100%", height: "100%", objectFit: "cover", cursor: "pointer" }}
                                    onClick={() => setPbMemoEditIdx(pbMemoEditIdx === idx ? null : idx)}
                                  />
                                  <button 
                                    type="button" 
                                    className="remove-preview-btn" 
                                    title="이미지 삭제" 
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      const nextUrls = [...photoBookInputImageUrls];
                                      const nextPaths = [...photoBookInputImageStoragePaths];
                                      const nextMemos = [...photoBookInputImageMemos];
                                      nextUrls.splice(idx, 1);
                                      nextPaths.splice(idx, 1);
                                      nextMemos.splice(idx, 1);
                                      setPhotoBookInputImageUrls(nextUrls);
                                      setPhotoBookInputImageStoragePaths(nextPaths);
                                      setPhotoBookInputImageMemos(nextMemos);
                                      setPhotoBookInputImageUrl(nextUrls[0] || "");
                                      setPhotoBookInputImageStoragePath(nextPaths[0] || "");
                                      if (pbMemoEditIdx === idx) setPbMemoEditIdx(null);
                                    }}
                                    style={{ position: "absolute", top: "2px", right: "2px", background: "rgba(239, 68, 68, 0.8)", color: "#fff", border: "none", borderRadius: "50%", width: "18px", height: "18px", display: "flex", alignItems: "center", justifyContent: "center", fontSize: "12px", cursor: "pointer" }}
                                  >×</button>
                                </div>
                                <div className="generalInfoDraftMediaHint" onClick={() => setPbMemoEditIdx(pbMemoEditIdx === idx ? null : idx)}>
                                  {photoBookInputImageMemos[idx] ? "📝 메모" : "＋ 메모"}
                                </div>
                                {idx === 0 ? (
                                  <span style={{ fontSize: "10px", color: "#eab308", fontWeight: "bold", marginTop: "3px" }}>★ 대표</span>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => makePhotoBookRepresentative(idx)}
                                    style={{
                                      marginTop: "3px",
                                      background: "rgba(234, 179, 8, 0.15)",
                                      color: "#facc15",
                                      border: "1px solid rgba(234, 179, 8, 0.4)",
                                      borderRadius: "4px",
                                      fontSize: "9px",
                                      padding: "1px 4px",
                                      cursor: "pointer",
                                      fontWeight: "bold"
                                    }}
                                  >
                                    ★ 대표 설정
                                  </button>
                                )}
                                {pbMemoEditIdx === idx && (
                                  <div className="generalInfoMediaMemoEdit">
                                    <textarea
                                      className="generalInfoMediaMemoTextarea"
                                      value={photoBookInputImageMemos[idx] || ""}
                                      onChange={e => {
                                        const next = [...photoBookInputImageMemos];
                                        next[idx] = e.target.value;
                                        setPhotoBookInputImageMemos(next);
                                      }}
                                      placeholder="이미지 메모 입력..."
                                      autoFocus
                                    />
                                    <div className="generalInfoMediaMemoEditActions">
                                      <button className="generalInfoMediaMemoBtnOk" onClick={() => setPbMemoEditIdx(null)}>✓ 완료</button>
                                      {photoBookInputImageMemos[idx] && (
                                        <button className="generalInfoMediaMemoBtnDelete" onClick={() => {
                                          const next = [...photoBookInputImageMemos];
                                          next[idx] = "";
                                          setPhotoBookInputImageMemos(next);
                                          setPbMemoEditIdx(null);
                                        }}>✕ 삭제</button>
                                      )}
                                    </div>
                                  </div>
                                )}
                                {pbMemoEditIdx !== idx && photoBookInputImageMemos[idx] && (
                                  <div className="generalInfoMediaMemoDisplay">
                                    <p className="generalInfoMediaMemoText">{photoBookInputImageMemos[idx]}</p>
                                    <div className="generalInfoMediaMemoActions">
                                      <button className="generalInfoMediaMemoBtn generalInfoMediaMemoBtnEdit" onClick={() => setPbMemoEditIdx(idx)}>(0)</button>
                                      <button className="generalInfoMediaMemoBtn generalInfoMediaMemoBtnDel" onClick={() => {
                                        const next = [...photoBookInputImageMemos];
                                        next[idx] = "";
                                        setPhotoBookInputImageMemos(next);
                                      }}>(-)</button>
                                    </div>
                                  </div>
                                )}
                              </div>
                            ))}
                            <label style={{ display: "flex", flexDirection: "column", justifyContent: "center", alignItems: "center", width: "52px", height: "52px", borderRadius: "5px", border: "1px dashed rgba(255,255,255,0.4)", background: "rgba(255,255,255,0.05)", cursor: "pointer", fontSize: "11px", color: "#ccc" }}>
                              <span>➕ 추가</span>
                              <input
                                type="file"
                                accept="image/*"
                                multiple
                                className="hidden-input"
                                style={{ display: "none" }}
                                onChange={async e => {
                                  const files = Array.from(e.target.files || []) as File[];
                                  if (files.length > 0) await handlePhotoBookImageUpload(files);
                                }}
                              />
                            </label>
                          </div>
                        ) : (
                          <div className="paste-placeholder">
                            <span className="icon">📖</span>
                            <p>여기에 이미지를 드롭하거나 복사-붙여넣기(Ctrl+V) 하세요. (여러 장 가능)</p>
                          </div>
                        )}
                      </div>

                      {renderPhotoBookImageMemoFields()}
                      <div className="info-image-actions" style={{ display: "flex", gap: "10px", marginTop: "10px", flexWrap: "wrap" }}>
                        <label className="file-select-btn" style={{ margin: 0 }}>
                          📸 사진 가져오기
                          <input
                            type="file"
                            accept="image/*"
                            multiple
                            className="hidden-input"
                            onChange={async e => {
                              const files = Array.from(e.target.files || []) as File[];
                              if (files.length > 0) await handlePhotoBookImageUpload(files);
                            }}
                          />
                        </label>
                        <button
                          type="button"
                          className="file-select-btn"
                          onClick={pastePhotoBookImageFromClipboard}
                          style={{ margin: 0 }}
                        >
                          📋 클립보드 붙여넣기
                        </button>
                      </div>

                      {/* 📱 아이폰 이미지/인스타 붙여넣기 존 */}
                      <div
                        className="generalInfoIphonePasteZone"
                        contentEditable
                        suppressContentEditableWarning
                        role="textbox"
                        tabIndex={0}
                        onPaste={async (e) => {
                          e.preventDefault();
                          const items = Array.from(e.clipboardData.items);
                          const files: File[] = [];
                          for (const item of items) {
                            if (item.kind === "file" && item.type.startsWith("image/")) {
                              const f = item.getAsFile();
                              if (f) files.push(f);
                            }
                          }
                          if (files.length > 0) {
                            await handlePhotoBookImageUpload(files);
                          } else {
                            const text = e.clipboardData.getData("text/plain") || e.clipboardData.getData("text/uri-list");
                            if (text.trim()) alert(`붙여넣기된 텍스트:\n${text.trim().slice(0, 100)}`);
                          }
                        }}
                        style={{ textAlign: "center", display: "flex", alignItems: "center", justifyContent: "center", padding: "12px", cursor: "pointer", marginTop: "8px" }}
                      >
                        <strong>📱 아이폰 이미지 / 인스타 링크 붙여넣기</strong>
                      </div>

                      <div className="input-group" style={{ marginTop: "15px" }}>
                        <label className="field-label">키워드 (1-2단어):</label>
                        <input
                          type="text"
                          className="info-title-input"
                          style={{
                            width: "100%",
                            padding: "10px",
                            borderRadius: "8px",
                            border: "1px solid rgba(255,255,255,0.15)",
                            background: "rgba(0,0,0,0.2)",
                            color: "#fff",
                            boxSizing: "border-box",
                            fontSize: "14px"
                          }}
                          placeholder="예: 가족, 바다, 일상"
                          value={photoBookInputKeyword}
                          onChange={e => setPhotoBookInputKeyword(e.target.value)}
                        />
                      </div>

                      <div className="input-group" style={{ marginTop: "15px" }}>
                        <label className="field-label">2차 분류 선택:</label>
                        <select
                          className="info-category-select"
                          style={{
                            width: "100%",
                            padding: "10px",
                            borderRadius: "8px",
                            border: "1px solid rgba(255,255,255,0.15)",
                            background: "rgba(0,0,0,0.2)",
                            color: "#fff",
                            fontSize: "14px"
                          }}
                          value={photoBookInputCategory2}
                          onChange={e => setPhotoBookInputCategory2(e.target.value)}
                        >
                          {photoCategories2.map(cat => (
                            <option key={cat} value={cat}>{cat}</option>
                          ))}
                        </select>
                      </div>

                      <div className="input-group" style={{ marginTop: "15px" }}>
                        <label className="field-label">메모 내용:</label>
                        <textarea
                          ref={photoBookMemoCreateRef}
                          className="info-text-textarea generalInfoFormattedTextView pbMemoField"
                          style={{
                            width: "100%",
                            minHeight: "200px",
                            height: "auto",
                            boxSizing: "border-box",
                            resize: "none",
                            overflow: "hidden"
                          }}
                          placeholder="사진에 관련된 메모나 일기 내용을 입력하세요."
                          value={photoBookInputMemo}
                          onChange={(e) => {
                            setPhotoBookInputMemo(e.target.value);
                            resizePhotoBookMemoField(e.target);
                          }}
                        />
                      </div>

                      <div className="index-preview-box" style={{ margin: "15px 0" }}>
                        <span className="preview-label">생성될 Index 형식:</span>
                        <span className="preview-value">#{photoBookInputKeyword.trim() || "keyword"}#{photoBookInputCategory2.trim() || "분류"}#{photoBookInputDate}</span>
                      </div>

                      <div style={{ position: "sticky", bottom: "70px", zIndex: 10, background: "rgba(10,18,32,0.92)", borderTop: "1px solid rgba(255,255,255,0.1)", padding: "12px 0", marginTop: "24px", marginBottom: "20px", backdropFilter: "blur(6px)" }}>
                        <button type="button" className="pill-btn save-btn" onClick={savePhotoBookItemForm} style={{ fontSize: "15px", padding: "12px 28px", fontWeight: "bold" }}>📖 포토북 저장</button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
              )}

              {personalAlbumKeepAlive && (
              <div
                style={{
                  position: "relative",
                  display: photoBookTab === "personal-album" ? "block" : "none",
                }}
              >
                <PersonalAlbumApp />
              </div>
              )}

              {/* Index Tab: search + list */}
              {photoBookTab === "index" && (
              <div style={{ position: "relative" }}>
              {/* (Index tab content below — replaces right sidebar) */}
              <div style={{ position: "relative" }}>
                {/* Scroll to Top Button */}
                <button
                  type="button"
                  className="scroll-to-top-btn"
                  onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
                  title="맨위로"
                >맨 위로 ↑</button>
                <input
                  type="text"
                  className="info-sidebar-search"
                  placeholder="키워드/분류/메모 검색..."
                  value={photoSearchKey}
                  onChange={e => setPhotoSearchKey(e.target.value)}
                />
                {/* 선택 액션 바 — 항목 선택 시 표시 */}
                {selectedPhotoBookIds.length > 0 && (
                  <div style={{
                    background: "rgba(98, 177, 155, 0.12)",
                    border: "1px solid rgba(98, 177, 155, 0.3)",
                    borderRadius: "8px",
                    padding: "8px 12px",
                    marginBottom: "10px",
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    flexWrap: "wrap",
                    gap: "8px"
                  }}>
                    <span style={{ fontSize: "13px", fontWeight: "bold", color: "#62b19b" }}>
                      ☑️ 선택된 항목: {selectedPhotoBookIds.length}개
                    </span>
                    <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
                      <button
                        type="button"
                        className="pill-btn compact-pill"
                        style={{ background: "#62b19b", color: "#fff", border: "none", fontSize: "11px", padding: "4px 10px", borderRadius: "6px", cursor: "pointer" }}
                        onClick={() => setIsPhotoAlbumModalOpen(true)}
                      >🖼️ 포토앨범 & PDF</button>
                      <button
                        type="button"
                        className="pill-btn compact-pill"
                        style={{ background: "rgba(255,255,255,0.08)", color: "#e2e8f0", border: "1px solid rgba(255,255,255,0.15)", fontSize: "11px", padding: "4px 10px", borderRadius: "6px", cursor: "pointer" }}
                        onClick={shareSelectedPhotoBookItems}
                      >🔗 공유하기</button>
                      <button
                        type="button"
                        className="pill-btn compact-pill"
                        style={{ background: "rgba(239, 68, 68, 0.12)", color: "#ef4444", border: "1px solid rgba(239, 68, 68, 0.3)", fontSize: "11px", padding: "4px 10px", borderRadius: "6px", cursor: "pointer" }}
                        onClick={() => setSelectedPhotoBookIds([])}
                      >✕ 선택 해제</button>
                    </div>
                  </div>
                )}
                {/* 체크박스 안내 */}
                <div style={{ fontSize: "10px", color: "#64748b", textAlign: "right", marginBottom: "6px", paddingRight: "4px" }}>
                  ☑️ 체크박스: 여러 항목 선택 후 포토앨범 보기 / PDF 저장 / 공유
                </div>
                <div className="pbIndexList">
                  {filteredPhotoBookItems.length === 0 ? (
                    <div className="empty-state">포토북 목록이 비어 있습니다.</div>
                  ) : (
                    filteredPhotoBookItems.map((photo, idx) => {
                      const isActive = activeItem?.type === "photobook" && activeItem?.id === photo.id;
                      const isSelected = selectedPhotoBookIds.includes(photo.id || "");
                      const isPinned = photo.isPinned || false;
                      return (
                        <div
                          key={photo.id || idx}
                          className={`pbIndexCard ${isActive ? "active" : ""} ${isPinned ? "pbIndexCardPinned" : ""}`}
                        >
                          {/* ── 이미지 — 2fr (generalInfoCardThumbnail과 동일) ── */}
                          <div
                            className="pbIndexCardPhoto"
                            onClick={() => { setActiveItem({ type: "photobook", id: photo.id || "" }); setPhotoBookTab("register"); }}
                          >
                            {isPinned && (
                              <div className="pbIndexCardPinBadge">📌</div>
                            )}
                            {photo.url ? (
                              <img src={photo.url} alt={photo.keyword} />
                            ) : (
                              <div className="pbIndexCardPlaceholder">📖</div>
                            )}
                          </div>
                          {/* ── 키워드/날짜/분류 — 2fr (generalInfoCardContent와 동일) ── */}
                          <div
                            className="pbIndexCardInfo"
                            onClick={() => { setActiveItem({ type: "photobook", id: photo.id || "" }); setPhotoBookTab("register"); }}
                          >
                            <strong className="pbIndexCardKeyword">#{photo.keyword}</strong>
                            <p className="pbIndexCardDate">{photo.tag}</p>
                            <p className="pbIndexCardCategory">{photo.category2}</p>
                          </div>
                          {/* ── 버튼 — 1fr (generalInfoCardActions와 동일) ── */}
                          <div className="pbIndexCardActions">
                            <div className="pbIndexCardCheckbox">
                              <input
                                type="checkbox"
                                checked={isSelected}
                                onChange={(e) => {
                                  e.stopPropagation();
                                  if (e.target.checked) {
                                    setSelectedPhotoBookIds([...selectedPhotoBookIds, photo.id || ""]);
                                  } else {
                                    setSelectedPhotoBookIds(selectedPhotoBookIds.filter(id => id !== photo.id));
                                  }
                                }}
                              />
                            </div>
                            <button
                              type="button"
                              className="pbIndexCardBtnAuto"
                              title="이 목록 이미지를 3초마다 전체 화면으로 재생"
                              onClick={(e) => {
                                e.stopPropagation();
                                const urls = [photo.url, ...(photo.additionalImages || []).map((img: { url: string }) => img.url)].filter(Boolean);
                                if (!urls.length) {
                                  alert("자동 재생할 이미지가 없습니다.");
                                  return;
                                }
                                setPhotoListAuto({
                                  id: photo.id || urls[0],
                                  urls,
                                  memos: urls.map((_, index) => String((photo.imageMemos || [])[index] || "").trim()),
                                  index: 0,
                                });
                              }}
                            >자동</button>
                            <button
                              className={`pbIndexCardBtnPin ${isPinned ? "active" : ""}`}
                              title={isPinned ? "상단 고정 해제" : "상단 고정"}
                              onClick={(e) => { e.stopPropagation(); togglePhotoBookPin(photo); }}
                            >{isPinned ? "📌 고정됨" : "📌 고정"}</button>
                            <button
                              className="pbIndexCardBtnEdit"
                              onClick={(e) => { e.stopPropagation(); triggerEditPhotoBook(photo); }}
                            >✏️ 수정</button>
                            <button
                              className="pbIndexCardBtnDetail"
                              onClick={(e) => { e.stopPropagation(); setActiveItem({ type: "photobook", id: photo.id || "" }); setPhotoBookTab("register"); }}
                            >상세보기</button>
                            <button
                              className="pbIndexCardBtnDelete"
                              onClick={(e) => {
                                e.stopPropagation();
                                if (photo.id) void deletePhotoBookItem(photo.id);
                              }}
                            >삭제</button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
              </div>
              )}
            </div>
          )}
        </div>
      </section>
    );
  }


  return (
    <main className={view === "info" ? "app appInfoWide" : view === "calendar" ? "app appCalendarWide" : view === "diary" || view === "theme" || view === "notes" || view === "todos" ? "app appFullWide" : "app"}>
      {view === "calendar" && CalendarView()}
      {view === "diary" && DiaryView()}
      {view === "theme" && (
        <ThemeBoard initialThemeId={themeFocusId} onBack={() => openCalendar(currentMonth)} />
      )}
      {view === "notes" && <InkNotesBoard onBack={() => openCalendar(currentMonth)} />}
      {view === "todos" && todosReady && <TodoAllBoard today={todayTodoKey} onBack={() => openCalendar(currentMonth)} />}
      {view === "info" && InfoView()}
      {view === "schedule" && ScheduleView()}
      {view === "redDate" && RedDateView()}
      {view === "markDate" && MarkDateView()}
      {isPhotoAlbumModalOpen && (
        <div
          className="pbPersonAlbumModal"
          role="dialog"
          aria-modal="true"
          aria-label="포토앨범"
          onClick={() => setIsPhotoAlbumModalOpen(false)}
        >
          <div className="pbPersonAlbumModalPanel" onClick={(event) => event.stopPropagation()}>
            <div className="pbPersonAlbumModalBar">
              <h3>🖼️ 포토앨범</h3>
              <button
                type="button"
                className="pbPersonAlbumModalClose"
                onClick={() => setIsPhotoAlbumModalOpen(false)}
              >
                닫기
              </button>
            </div>
            <PhotobookPersonAlbumGallery
              mode="selection"
              items={allPhotoBookItems
                .filter((photo) => photo.id && selectedPhotoBookIds.includes(photo.id))
                .map((photo) => toPhotobookPersonSource(photo))
                .filter((item): item is PhotobookPersonSource => Boolean(item))}
              onOpenItem={(id) => {
                setIsPhotoAlbumModalOpen(false);
                setActiveItem({ type: "photobook", id });
                setPhotoBookTab("register");
              }}
              onPrint={() => window.print()}
            />
          </div>
        </div>
      )}
      {photoListAuto && photoListAuto.urls[photoListAuto.index] ? (
        <div className="pbPersonAlbumFullscreen" role="dialog" aria-modal="true" aria-label="포토북 자동 재생">
          <img src={photoListAuto.urls[photoListAuto.index]} alt="" />
          {photoListAuto.memos[photoListAuto.index] ? (
            <div className="pbImageMemoPin pbImageMemoPinFullscreen">
              {photoListAuto.memos[photoListAuto.index]}
            </div>
          ) : null}
          <div className="pbPersonAlbumFullscreenBar">
            <span>
              {photoListAuto.index + 1} / {photoListAuto.urls.length}
              {photoListAuto.urls.length > 1 ? " · 3초" : ""}
            </span>
            <button type="button" onClick={() => setPhotoListAuto(null)}>
              자동 끄기
            </button>
          </div>
        </div>
      ) : null}
      {datePickerMode && (
        <div className="date-picker-modal" role="dialog" aria-modal="true" onClick={() => setDatePickerMode(null)}>
          <div className="date-picker-panel" onClick={event => event.stopPropagation()}>
            <h3>{datePickerMode === "diary" ? "일기장 날짜 선택" : "정보보관소 날짜 선택"}</h3>
            <input
              type="date"
              min="2026-05-01"
              max="2036-12-31"
              value={datePickerValue}
              onChange={event => setDatePickerValue(event.target.value)}
            />
            <div className="date-picker-actions">
              <button type="button" className="soft-btn" onClick={() => setDatePickerMode(null)}>취소</button>
              <button type="button" className="pill-btn" onClick={applyDatePicker}>이동</button>
            </div>
          </div>
        </div>
      )}
      {showExternalImport && (
        <ExternalCalendarModal
          sources={externalSources}
          onApply={(results) => applyExternalCalendars(results)}
          onUpdateSource={updateExternalSource}
          onRemoveSource={removeExternalSource}
          onWorkScheduleFile={(file) => { void importWorkScheduleMarksFromFile(file); }}
          onClose={() => setShowExternalImport(false)}
        />
      )}
      {editingInfoTextCard && (
        <div className="info-text-card-edit-overlay" role="dialog" aria-modal="true" onClick={() => setEditingInfoTextCard(null)}>
          <div className="info-text-card-edit-panel" onClick={event => event.stopPropagation()}>
            <h3>글 카드 수정</h3>
            <textarea
              className="info-text-card-edit-textarea"
              value={editingInfoTextCard.content}
              onChange={event => setEditingInfoTextCard({ ...editingInfoTextCard, content: event.target.value })}
              placeholder="글 카드 내용을 수정하세요."
            />
            <div className="info-text-card-edit-actions">
              <button type="button" className="soft-btn" onClick={() => setEditingInfoTextCard(null)}>취소</button>
              <button type="button" className="pill-btn" onClick={saveEditingInfoTextCard}>수정 저장</button>
            </div>
          </div>
        </div>
      )}
      {selectedInfoPhotoMenu && (
        <div className="info-photo-menu-overlay" role="dialog" aria-modal="true" onClick={() => setSelectedInfoPhotoMenu(null)}>
          <div className="info-photo-menu-panel" onClick={event => event.stopPropagation()}>
            <h3>사진 작업 선택</h3>
            <p>{selectedInfoPhotoMenu.index + 1}번 사진</p>
            <div className="info-photo-menu-actions">
              <button
                type="button"
                className="soft-btn"
                onClick={() => void handleInfoPhotoMenuAction("view")}
              >
                전체화면 보기
              </button>
              
              <button
                type="button"
                className="soft-btn delete-btn"
                onClick={() => void handleInfoPhotoMenuAction("delete")}
              >
                사진 삭제
              </button>
              <button
                type="button"
                className="soft-btn"
                onClick={() => void handleInfoPhotoMenuAction("clearMemo")}
              >
                메모 삭제
              </button>
              <button
                type="button"
                className="soft-btn"
                onClick={() => void handleInfoPhotoMenuAction("editMemo")}
              >
                메모 입력/수정
              </button>
              <button
                type="button"
                className="soft-btn"
                onClick={() => void handleInfoPhotoMenuAction("prev")}
                disabled={selectedInfoPhotoMenu.index === 0}
              >
                ← 이전
              </button>
              <button
                type="button"
                className="soft-btn"
                onClick={() => void handleInfoPhotoMenuAction("next")}
                disabled={selectedInfoPhotoMenu.index >= ((infoPhotos[selectedInfoPhotoMenu.photoKey] || []).length - 1)}
              >
                다음 →
              </button>
              <button type="button" className="pill-btn" onClick={() => setSelectedInfoPhotoMenu(null)}>취소</button>
            </div>
          </div>
        </div>
      )}
      {originalImageUrl && (
        <div className="original-image-modal" role="dialog" aria-modal="true" onClick={closeOriginalImage}>
          <div className="original-image-panel" onClick={event => event.stopPropagation()}>
            <div className="original-modal-actions">
              {originalImageTarget?.type === "diary" && (
                <>
                  <button
                    type="button"
                    className="original-primary-btn"
                    onClick={async (e) => {
                      e.stopPropagation();
                      if (originalImageTarget) {
                        await setCalendarPhoto(originalImageTarget.photoKey, originalImageTarget.index);
                        closeOriginalImage();
                      }
                    }}
                  >
                    ★ 캘린더 대표 설정
                  </button>
                  <button type="button" className="original-delete-btn" onClick={deleteOriginalDiaryPhoto}>사진 삭제</button>
                </>
              )}
              {originalImageTarget?.type !== "diary" && (
                <button type="button" className="original-close-btn" onClick={closeOriginalImage}>닫기</button>
              )}
              {originalImageTarget?.type === "diary" && (
                <button type="button" className="original-close-btn" onClick={closeOriginalImage}>닫기</button>
              )}
            </div>
            <img src={originalImageUrl} alt="원본 사진" />
          </div>
        </div>
      )}
    
      {infoState.selectedGeneralInfoItem && (
        <GeneralInfoDetailModal
          item={infoState.selectedGeneralInfoItem}
          onClose={() => infoState.setGeneralInfoDetailId(null)}
          onEdit={infoState.handleStartEditGeneralInfo}
          onDelete={(item) => infoState.handleDeleteGeneralInfo(item.id)}
          onDownloadPdf={infoState.handleDownloadGeneralInfoPdf}
          onShareGoodNotes={infoState.handleShareGeneralInfoPdf}
          onDownloadAppFile={infoState.handleDownloadGeneralInfoAppFile}
        />
      )}

      {infoState.generalInfoExportItem && (
        <GeneralInfoExportActionsModal
          item={infoState.generalInfoExportItem}
          onClose={() => infoState.setGeneralInfoExportItem(null)}
          onPdfExported={(item) => infoState.markGeneralInfoPdfSaved(item.id)}
          onAppFileExported={(item) => infoState.removeGeneralInfoAfterAppFileSave([item])}
        />
      )}
  
</main>
  );
}

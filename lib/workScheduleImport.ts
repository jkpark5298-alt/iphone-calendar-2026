/**
 * 근무표 캘린더(excel-schedule-calendar) ICS / JSON → 현재 앱 근무 표시 변환
 * - SUMMARY의 본인 근무(myShift)만 사용
 * - 검정색 블록(relatedCoworkers / 익일 타인)은 DESCRIPTION에만 있어 무시
 */

export type ImportedWorkMarkType = "C" | "A" | "당" | "休" | "심야" | "노조";

export type ImportedWorkDayMark = {
  year: number;
  month: number;
  day: number;
  type: ImportedWorkMarkType;
  plus: boolean;
  sourceTitle: string;
};

export type WorkScheduleImportResult = {
  ok: boolean;
  message: string;
  targetName?: string;
  year?: number;
  month?: number;
  marks: ImportedWorkDayMark[];
  skipped: number;
};

const REST_ALIASES = new Set(["休", "휴", "전", "X", "주", "연", "오프", "휴무"]);

function unfoldIcs(text: string) {
  return text.replace(/\r?\n[ \t]/g, "").split(/\r?\n/);
}

function unescapeIcs(value: string) {
  return value
    .replace(/\\n/g, "\n")
    .replace(/\\,/g, ",")
    .replace(/\\;/g, ";")
    .replace(/\\\\/g, "\\");
}

function pad2(n: number) {
  return String(n).padStart(2, "0");
}

function parseIcsDate(value: string): { year: number; month: number; day: number } | null {
  const match = String(value || "").match(/^(\d{4})(\d{2})(\d{2})/);
  if (!match) return null;
  return {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
  };
}

/** SUMMARY의 👍 또는 "리더"는 근무 코드가 아니라 리더(+) 표시 */
export function summaryHasLeaderMark(summary: string): boolean {
  const s = String(summary || "");
  return s.includes("👍") || /(?:^|\s)리더(?:\s|$)/u.test(s);
}

/** SUMMARY 예: "박종규 C근무", "👍 박종규 당근무", "박종규 休(휴무)", "박종규 B7(11:00~20:00) 리더" */
export function extractShiftFromSummary(summary: string): string {
  let s = String(summary || "").trim();
  s = s.replace(/👍/gu, " ").replace(/(?:^|\s)리더(?=\s|$)/gu, " ").replace(/\s+/g, " ").trim();

  // "이름 + 근무코드..." 형태면 이름 제거
  const named = s.match(/^[가-힣A-Za-z0-9]+?\s+(.+)$/u);
  if (named?.[1]) s = named[1].trim();

  s = s
    .replace(/근무\s*$/u, "")
    .replace(/\(휴무\)\s*$/u, "")
    .replace(/\([^)]*\)\s*$/u, "")
    .trim();

  // "C/김우석" → C
  const slash = s.match(/^([^/\s]+)\s*\//u);
  if (slash?.[1]) return slash[1].trim();

  return s;
}

export function mapShiftToMarkType(rawShift: string): ImportedWorkMarkType | null {
  const shift = String(rawShift || "").trim();
  if (!shift) return null;

  if (REST_ALIASES.has(shift) || /休|휴무/.test(shift)) return "休";
  if (shift === "C" || /^C$/i.test(shift)) return "C";
  if (shift === "A" || /^A$/i.test(shift)) return "A";
  if (shift === "당" || shift === "당직") return "당";
  if (shift === "심야" || shift === "N") return "심야";
  // excel-schedule-calendar 는 노조 근무를 "노교"로 내보냄
  if (shift === "노조" || shift === "노교") return "노조";

  // 승무 코드 등은 현재 근무 표시에 없음 → 스킵(안전)
  return null;
}

function parseIcsEvents(text: string) {
  const lines = unfoldIcs(text);
  const events: Array<{ summary: string; description: string; start: string }> = [];
  let current: Record<string, string> | null = null;

  for (const line of lines) {
    if (line === "BEGIN:VEVENT") {
      current = {};
      continue;
    }
    if (line === "END:VEVENT") {
      if (current?.DTSTART) {
        events.push({
          summary: unescapeIcs(current.SUMMARY || ""),
          description: unescapeIcs(current.DESCRIPTION || ""),
          start: current.DTSTART,
        });
      }
      current = null;
      continue;
    }
    if (!current) continue;
    const sep = line.indexOf(":");
    if (sep < 0) continue;
    const key = line.slice(0, sep).split(";")[0];
    if (["SUMMARY", "DESCRIPTION", "DTSTART", "DTEND"].includes(key)) {
      current[key] = line.slice(sep + 1);
    }
  }

  return events;
}

/** 같은 날·같은 근무가 두 번 있으면 리더(+) 표시를 남긴다. */
function dedupeImportedMarks(marks: ImportedWorkDayMark[]): ImportedWorkDayMark[] {
  const map = new Map<string, ImportedWorkDayMark>();
  for (const mark of marks) {
    const id = `${mark.year}-${mark.month}-${mark.day}-${mark.type}`;
    const prev = map.get(id);
    if (!prev || (mark.plus && !prev.plus)) map.set(id, mark);
  }
  return Array.from(map.values());
}

/** ICS DESCRIPTION의 검정(relatedCoworkers) 줄은 무시하고 SUMMARY만 사용 */
export function importWorkScheduleFromIcs(icsText: string): WorkScheduleImportResult {
  const events = parseIcsEvents(icsText);
  if (!events.length) {
    return { ok: false, message: "ICS에서 일정을 찾지 못했습니다.", marks: [], skipped: 0 };
  }

  const marks: ImportedWorkDayMark[] = [];
  let skipped = 0;
  let targetName = "";
  const monthCounter = new Map<string, number>();

  for (const event of events) {
    const date = parseIcsDate(event.start);
    if (!date) {
      skipped += 1;
      continue;
    }

    const summary = String(event.summary || "").trim();
    // 김현숙(탑승수속) 일정은 "같이 보기"로 따로 가져온다.
    if (isPartnerSummary(summary)) continue;
    // SUMMARY: "👍 박종규 C근무" → 이름 추출
    const nameMatch = summary.replace(/^👍\s*/u, "").match(/^([가-힣A-Za-z0-9]+)\s+/u);
    if (nameMatch?.[1] && !targetName) targetName = nameMatch[1];

    const rawShift = extractShiftFromSummary(summary);
    const type = mapShiftToMarkType(rawShift);
    if (!type) {
      skipped += 1;
      continue;
    }

    marks.push({
      year: date.year,
      month: date.month,
      day: date.day,
      type,
      plus: type !== "노조" && summaryHasLeaderMark(summary),
      sourceTitle: event.summary,
    });
  }

  const uniqueMarks = dedupeImportedMarks(marks);
  marks.length = 0;
  marks.push(...uniqueMarks);

  for (const mark of marks) {
    const mk = `${mark.year}-${mark.month}`;
    monthCounter.set(mk, (monthCounter.get(mk) || 0) + 1);
  }

  if (!marks.length) {
    return {
      ok: false,
      message: "가져올 수 있는 근무 코드(C/A/당/休/심야/노조)가 없습니다. 검정(타인) 정보는 제외됩니다.",
      marks: [],
      skipped,
      targetName,
    };
  }

  // 가장 많은 월을 대표 월로
  let year = marks[0].year;
  let month = marks[0].month;
  let best = 0;
  for (const [k, count] of monthCounter) {
    if (count > best) {
      best = count;
      const [y, m] = k.split("-").map(Number);
      year = y;
      month = m;
    }
  }

  return {
    ok: true,
    message: `${targetName || "근무표"} ${year}년 ${month}월 ${marks.length}건 준비됨 (타인/익일 검정 제외)`,
    targetName,
    year,
    month,
    marks,
    skipped,
  };
}

type ExcelScheduleDay = {
  date?: number;
  myShift?: string;
  isLeader?: boolean;
  relatedCoworkers?: { label?: string; type?: string; names?: string[] } | null;
};

type ExcelScheduleMonth = {
  targetName?: string;
  year?: number;
  month?: number;
  days?: ExcelScheduleDay[];
};

/**
 * excel-schedule-calendar "PC 저장" JSON도 지원
 * relatedCoworkers(검정)는 읽고 버림, myShift만 반영
 */
export function importWorkScheduleFromJson(raw: unknown): WorkScheduleImportResult {
  let schedule: ExcelScheduleMonth | null = null;

  if (raw && typeof raw === "object") {
    const obj = raw as Record<string, unknown>;
    if (Array.isArray(obj.days) && obj.year && obj.month) {
      schedule = (obj as ExcelScheduleMonth).targetName === PARTNER_NAME ? null : (obj as ExcelScheduleMonth);
    } else if (obj.schedules && typeof obj.schedules === "object") {
      const schedules = obj.schedules as Record<string, ExcelScheduleMonth>;
      const values = Object.values(schedules).filter(Boolean).filter((item) => item.targetName !== PARTNER_NAME);
      // 가장 최근/첫 월
      schedule = values.sort((a, b) => {
        const ay = Number(a.year || 0) * 100 + Number(a.month || 0);
        const by = Number(b.year || 0) * 100 + Number(b.month || 0);
        return by - ay;
      })[0] || null;
      if (schedule && !schedule.targetName && typeof obj.targetName === "string") {
        schedule = { ...schedule, targetName: obj.targetName };
      }
    }
  }

  if (!schedule?.days?.length || !schedule.year || !schedule.month) {
    return { ok: false, message: "JSON에서 월간 근무표(days)를 찾지 못했습니다.", marks: [], skipped: 0 };
  }

  const marks: ImportedWorkDayMark[] = [];
  let skipped = 0;
  const year = Number(schedule.year);
  const month = Number(schedule.month);

  for (const day of schedule.days) {
    const d = Number(day.date);
    if (!Number.isInteger(d) || d < 1 || d > 31) {
      skipped += 1;
      continue;
    }
    // relatedCoworkers는 의도적으로 무시 (검정색 타인/익일)
    const rawShift = String(day.myShift || "");
    const type = mapShiftToMarkType(extractShiftFromSummary(rawShift));
    if (!type) {
      skipped += 1;
      continue;
    }
    marks.push({
      year,
      month,
      day: d,
      type,
      plus: type !== "노조" && (Boolean(day.isLeader) || summaryHasLeaderMark(rawShift)),
      sourceTitle: `${schedule.targetName || ""} ${rawShift}${day.isLeader ? " 리더" : ""}`.trim(),
    });
  }

  const uniqueJsonMarks = dedupeImportedMarks(marks);
  marks.length = 0;
  marks.push(...uniqueJsonMarks);

  if (!marks.length) {
    return {
      ok: false,
      message: "JSON에 반영 가능한 본인 근무(myShift)가 없습니다.",
      marks: [],
      skipped,
      targetName: schedule.targetName,
      year,
      month,
    };
  }

  return {
    ok: true,
    message: `${schedule.targetName || "근무표"} ${year}년 ${month}월 ${marks.length}건 준비됨 (검정/타인 제외)`,
    targetName: schedule.targetName,
    year,
    month,
    marks,
    skipped,
  };
}

export async function importWorkScheduleFromFile(file: File): Promise<WorkScheduleImportResult> {
  const name = String(file.name || "").toLowerCase();
  const text = await file.text();

  if (name.endsWith(".ics") || /BEGIN:VCALENDAR/i.test(text)) {
    return importWorkScheduleFromIcs(text);
  }

  if (name.endsWith(".json") || text.trimStart().startsWith("{")) {
    try {
      return importWorkScheduleFromJson(JSON.parse(text));
    } catch {
      return { ok: false, message: "JSON 파싱에 실패했습니다.", marks: [], skipped: 0 };
    }
  }

  // 내용으로 재시도
  if (/BEGIN:VCALENDAR/i.test(text)) return importWorkScheduleFromIcs(text);
  try {
    return importWorkScheduleFromJson(JSON.parse(text));
  } catch {
    return {
      ok: false,
      message: "지원 형식: 근무표 ICS(.ics) 또는 PC 저장 JSON(.json)",
      marks: [],
      skipped: 0,
    };
  }
}


// ---------------- 김현숙 같이 보기 ----------------

/** 근무표 앱의 "같이 보기" 대상(탑승수속) */
export const PARTNER_NAME = "김현숙";
const PARTNER_SHIFT_CODES = new Set([
  "B7", "A5", "P", "D", "P6", "P7", "교육", "파견",
  // 2026-12 추가
  "A", "A53", "A63", "P#", "PE09", "L",
]);
/** 박종규 근무와 이름이 같은 코드. 일정 제목에 이름이 없을 때 김현숙 근무로 단정하지 않는다. */
const OPS_SHARED_CODES = new Set(["A", "C", "당", "심야", "노조", "노교"]);
/** 근무표 앱(SHIFT_TIME_LABELS)과 같은 근무 시간 */
const PARTNER_SHIFT_TIMES: Record<string, [string, string]> = {
  B7: ["11:00", "20:00"],
  A5: ["05:40", "14:40"],
  P: ["13:00", "21:30"],
  D: ["05:00", "11:30"],
  P6: ["13:30", "22:30"],
  A: ["06:30", "15:00"],
  A53: ["05:30", "14:00"],
  A63: ["06:00", "14:30"],
  "P#": ["13:00", "22:00"],
  PE09: ["14:30", "23:00"],
  L: ["07:30", "19:30"],
};

export type PartnerShift = {
  year: number;
  month: number;
  day: number;
  code: string;
  /** HH:MM, 시간을 모르는 근무(교육 등)는 빈 값 */
  start: string;
  end: string;
  leader: boolean;
};

export type PartnerImportResult = { shifts: PartnerShift[]; name: string };

function summaryName(summary: string) {
  return summary.replace(/^👍\s*/u, "").match(/^([가-힣A-Za-z0-9]+)\s+/u)?.[1] || "";
}

/**
 * 김현숙 일정인지.
 * - 제목에 사람 이름이 있으면 이름으로만 판단한다("박종규 A근무"는 김현숙 코드 A와 같아도 박종규 근무).
 * - 이름이 없으면 탑승수속 근무 코드(B7/A5/P/D/P6…)로 판단하되, 박종규 근무와 같은 코드(A 등)는 제외한다.
 */
function isPartnerSummary(summary: string): boolean {
  const name = summaryName(summary);
  if (/^[가-힣]{2,4}$/u.test(name)) return name === PARTNER_NAME;
  const code = extractShiftFromSummary(summary);
  return PARTNER_SHIFT_CODES.has(code) && !OPS_SHARED_CODES.has(code);
}

function padHm(hour: string, minute?: string) {
  return `${hour.padStart(2, "0")}:${(minute || "00").padStart(2, "0")}`;
}

function partnerTimes(code: string, summary: string): { start: string; end: string } {
  const matched = summary.match(/\((\d{1,2})(?::(\d{2}))?\s*~\s*(\d{1,2})(?::(\d{2}))?\)/);
  if (matched) return { start: padHm(matched[1], matched[2]), end: padHm(matched[3], matched[4]) };
  const preset = PARTNER_SHIFT_TIMES[code];
  return preset ? { start: preset[0], end: preset[1] } : { start: "", end: "" };
}

function dedupePartnerShifts(shifts: PartnerShift[]) {
  const map = new Map<string, PartnerShift>();
  for (const shift of shifts) map.set(`${shift.year}-${shift.month}-${shift.day}`, shift);
  return Array.from(map.values());
}

function partnerShiftsFromIcs(text: string): PartnerShift[] {
  const shifts: PartnerShift[] = [];
  for (const event of parseIcsEvents(text)) {
    const date = parseIcsDate(event.start);
    if (!date) continue;
    const summary = String(event.summary || "").trim();
    if (!isPartnerSummary(summary)) continue;
    const rawCode = extractShiftFromSummary(summary);
    // 휴무(休)도 담는다: 두 사람이 같이 쉬는 날("동시休") 표기를 계산하는 데 필요하다. 달력에는 휴무 막대를 그리지 않는다.
    const rest = mapShiftToMarkType(rawCode) === "休";
    if (!rest && !PARTNER_SHIFT_CODES.has(rawCode)) continue;
    const code = rest ? "休" : rawCode;
    shifts.push({ ...date, code, ...partnerTimes(code, summary), leader: summaryHasLeaderMark(summary) });
  }
  return dedupePartnerShifts(shifts);
}

function partnerShiftsFromJson(raw: unknown): PartnerShift[] {
  if (!raw || typeof raw !== "object") return [];
  const obj = raw as Record<string, unknown>;
  const months: ExcelScheduleMonth[] = [];
  if (Array.isArray(obj.days) && obj.year && obj.month) {
    if ((obj as ExcelScheduleMonth).targetName === PARTNER_NAME) months.push(obj as ExcelScheduleMonth);
  } else if (obj.schedules && typeof obj.schedules === "object") {
    for (const [key, value] of Object.entries(obj.schedules as Record<string, ExcelScheduleMonth>)) {
      if (!value) continue;
      if (value.targetName === PARTNER_NAME || key.startsWith(`${PARTNER_NAME}|`)) months.push(value);
    }
  }
  const shifts: PartnerShift[] = [];
  for (const month of months) {
    const year = Number(month.year);
    const monthNumber = Number(month.month);
    for (const day of month.days || []) {
      const date = Number(day.date);
      const rawCode = String(day.myShift || "").trim();
      const rest = mapShiftToMarkType(rawCode) === "休";
      const code = rest ? "休" : rawCode;
      if (!Number.isInteger(date) || date < 1 || date > 31 || (!rest && !PARTNER_SHIFT_CODES.has(code))) continue;
      shifts.push({ year, month: monthNumber, day: date, code, ...partnerTimes(code, ""), leader: Boolean(day.isLeader) });
    }
  }
  return dedupePartnerShifts(shifts);
}

/** 근무표 ICS / PC 저장 JSON에서 김현숙 근무를 읽는다. 김현숙 근무가 없으면 shifts가 비어 있다. */
export async function importPartnerShiftsFromFile(file: File): Promise<PartnerImportResult> {
  try {
    const name = String(file.name || "").toLowerCase();
    const text = await file.text();
    if (name.endsWith(".ics") || /BEGIN:VCALENDAR/i.test(text)) {
      return { name: PARTNER_NAME, shifts: partnerShiftsFromIcs(text) };
    }
    return { name: PARTNER_NAME, shifts: partnerShiftsFromJson(JSON.parse(text)) };
  } catch {
    return { name: PARTNER_NAME, shifts: [] };
  }
}

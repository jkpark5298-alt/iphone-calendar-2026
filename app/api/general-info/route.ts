import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { createHash } from "node:crypto";

type GeneralInfoPayload = {
  id: number;
  title: string;
  text: string;
  sourceUrl?: string;
  fileName?: string;
  filePreview?: string;
  fileType: "none" | "image" | "video";
  storagePath?: string;
  mediaItems?: Array<{
    id: number;
    name: string;
    type: "none" | "image" | "video";
    preview: string;
    storagePath?: string;
    fileUrl?: string;
    memo?: string;
  }>;
  primaryCategory: string;
  secondaryCategory: string;
  thirdCategory: string;
  keywords: string[];
  inputTypes: string[];
  summary: string;
  factCheckStatus: string;
  factCheckSummary: string;
  formattedTextHtml?: string;
  extraNote?: string;
  confirmed: boolean;
  createdAt: string;
};

const MAX_TEXT_LENGTH = 50000;
const MAX_HTML_LENGTH = 200000;
const MAX_KEYWORDS = 30;
const MAX_INPUT_TYPES = 8;
const MAX_MEDIA_ITEMS = 20;

const normalizeString = (value: unknown, maxLength = 1000) =>
  typeof value === "string" ? value.trim().slice(0, maxLength) : "";

const normalizeNumberId = (value: unknown) => {
  const id = Number(value);
  return Number.isFinite(id) && id > 0 ? id : 0;
};

const normalizeStringArray = (value: unknown, maxItems: number) =>
  Array.isArray(value)
    ? value
        .map((item) => normalizeString(item, 120))
        .filter(Boolean)
        .slice(0, maxItems)
    : [];

const normalizeMediaItems = (value: unknown): GeneralInfoPayload["mediaItems"] => {
  if (!Array.isArray(value)) return [];

  return value
    .map((item) => {
      const source =
        item && typeof item === "object" ? (item as Record<string, unknown>) : {};
      const mediaType = normalizeString(source.type, 20);
      const safeType: "none" | "image" | "video" =
        mediaType === "image" || mediaType === "video" ? mediaType : "none";

      const preview = normalizeString(source.preview, 4000);
      const storagePath = normalizeString(source.storagePath, 1000) || undefined;
      const fileUrl = normalizeString((source as Record<string, unknown>).fileUrl, 4000) || undefined;

      const memo = normalizeString(source.memo, 2000) || undefined;

      return {
        id: normalizeNumberId(source.id) || Date.now(),
        name: normalizeString(source.name, 240),
        type: safeType,
        preview: preview || fileUrl || "",
        storagePath,
        fileUrl,
        ...(memo ? { memo } : {}),
      };
    })
    // storagePath나 fileUrl이 있으면 preview가 없어도 저장 (Storage 이미지 보존)
    .filter((item) => item.preview || item.storagePath || item.fileUrl)
    .slice(0, MAX_MEDIA_ITEMS);
};

const normalizePayload = (value: unknown): GeneralInfoPayload | null => {
  if (!value || typeof value !== "object") return null;

  const source = value as Record<string, unknown>;
  const fileType = normalizeString(source.fileType, 20);

  return {
    id: normalizeNumberId(source.id),
    title: normalizeString(source.title, 300),
    text: normalizeString(source.text, MAX_TEXT_LENGTH),
    sourceUrl: normalizeString(source.sourceUrl, 2000) || undefined,
    fileName: normalizeString(source.fileName, 300) || undefined,
    filePreview: normalizeString(source.filePreview, 4000) || undefined,
    fileType: fileType === "image" || fileType === "video" ? fileType : "none",
    storagePath: normalizeString(source.storagePath, 1000) || undefined,
    mediaItems: normalizeMediaItems(source.mediaItems),
    primaryCategory: normalizeString(source.primaryCategory, 80) || "사회",
    secondaryCategory: normalizeString(source.secondaryCategory, 80) || "일반",
    thirdCategory: normalizeString(source.thirdCategory, 80) || "기타",
    keywords: normalizeStringArray(source.keywords, MAX_KEYWORDS),
    inputTypes: normalizeStringArray(source.inputTypes, MAX_INPUT_TYPES),
    summary: normalizeString(source.summary, 4000),
    factCheckStatus: normalizeString(source.factCheckStatus, 80) || "확인 전",
    factCheckSummary: normalizeString(source.factCheckSummary, 4000),
    formattedTextHtml: normalizeString(source.formattedTextHtml, MAX_HTML_LENGTH) || undefined,
    extraNote: normalizeString(source.extraNote, 4000) || undefined,
    confirmed: source.confirmed !== false,
    createdAt: normalizeString(source.createdAt, 80),
  };
};

/** 본문이 너무 길면 조용히 잘라 저장하지 않고 오류로 알린다. */
const tooLargeError = (raw: unknown) => {
  const html = (raw as { formattedTextHtml?: unknown } | null)?.formattedTextHtml;
  if (typeof html === "string" && html.trim().length > MAX_HTML_LENGTH) {
    return NextResponse.json(
      { ok: false, error: "본문이 너무 커서 저장하지 못했습니다. 사진을 줄이거나 나누어 저장해 주세요." },
      { status: 413 },
    );
  }
  return null;
};

const getWriteAuthError = (request: NextRequest) => {
  const token = process.env.GENERAL_INFO_API_TOKEN;
  if (!token) return null;

  // 1. Bearer Token Check (for external APIs, iOS Shortcuts, etc.)
  const authorization = request.headers.get("authorization") || "";
  if (authorization === `Bearer ${token}`) return null;

  // Gather host headers (including reverse proxy forwarding)
  const host = request.headers.get("host") || request.nextUrl.host;
  const forwardedHost = request.headers.get("x-forwarded-host");

  // 2. Origin check (POST/PUT/DELETE requests always send Origin header in modern browsers)
  const origin = request.headers.get("origin");
  if (origin) {
    try {
      const originUrl = new URL(origin);
      if (
        originUrl.host === host ||
        originUrl.host === request.nextUrl.host ||
        (forwardedHost && originUrl.host === forwardedHost)
      ) {
        return null;
      }
    } catch (e) {
      // ignore
    }
  }

  // 3. Same-origin request check using Referer header
  const referer = request.headers.get("referer");
  if (referer) {
    try {
      const refererUrl = new URL(referer);
      if (
        refererUrl.host === host ||
        refererUrl.host === request.nextUrl.host ||
        (forwardedHost && refererUrl.host === forwardedHost)
      ) {
        return null;
      }
    } catch (e) {
      // ignore parsing error
    }
  }

  // 4. Sec-Fetch-Site check (not supported in Safari but useful for other browsers)
  const secFetchSite = request.headers.get("sec-fetch-site");
  if (secFetchSite === "same-origin" || secFetchSite === "same-site") {
    return null;
  }

  return NextResponse.json(
    {
      ok: false,
      error: "일반 정보 변경 권한이 없습니다.",
    },
    { status: 401 },
  );
};

const getSupabaseAdmin = () => {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error("Supabase URL 또는 Key 환경변수가 없습니다.");
  }

  return createClient(supabaseUrl, serviceRoleKey, {
    auth: {
      persistSession: false,
    },
  });
};

const toDbRow = (item: GeneralInfoPayload, includeFormattedHtml = true) => {
  const row: Record<string, unknown> = {
    id: item.id,
    title: item.title || "",
    text: item.text || "",
    source_url: item.sourceUrl || null,
    file_name: item.fileName || null,
    file_preview: item.filePreview || null,
    file_type: item.fileType || "none",
    media_items: Array.isArray(item.mediaItems) ? item.mediaItems : [],

    primary_category: item.primaryCategory || "사회",
    secondary_category: item.secondaryCategory || "일반",
    third_category: item.thirdCategory || "기타",

    keywords: Array.isArray(item.keywords) ? item.keywords : [],
    input_types: Array.isArray(item.inputTypes) ? item.inputTypes : [],

    summary: item.summary || "",
    fact_check_status: item.factCheckStatus || "확인 전",
    fact_check_summary: item.factCheckSummary || "",

    extra_note: item.extraNote || "",
    confirmed: item.confirmed !== false,
    created_at_text: item.createdAt || "",
  };
  if (includeFormattedHtml) {
    row.formatted_text_html = item.formattedTextHtml || "";
  }
  return row;
};

const fromDbRow = (row: Record<string, unknown>): GeneralInfoPayload => {
  // media_items에서 storagePath로 공개 URL 복원
  const rawMediaItems = Array.isArray(row.media_items) ? row.media_items : [];
  const restoredMediaItems = rawMediaItems.map((item: Record<string, unknown>) => {
    const storagePath = normalizeString(item.storagePath, 1000) || undefined;
    let preview = normalizeString(item.preview, 4000);
    const fileUrl = normalizeString(item.fileUrl, 4000) || undefined;

    // preview가 blob: 또는 없으면 storagePath/fileUrl로 대체
    if ((!preview || preview.startsWith("blob:")) && (storagePath || fileUrl)) {
      preview = fileUrl || "";
    }

    return { ...item, preview, storagePath, fileUrl };
  });

  return {
    id: Number(row.id),
    title: normalizeString(row.title, 300),
    text: normalizeString(row.text, MAX_TEXT_LENGTH),
    sourceUrl: normalizeString(row.source_url, 2000) || undefined,
    fileName: normalizeString(row.file_name, 300) || undefined,
    filePreview: normalizeString(row.file_preview, 4000) || undefined,
    fileType: row.file_type === "image" || row.file_type === "video" ? row.file_type : "none",
    mediaItems: normalizeMediaItems(restoredMediaItems),

    primaryCategory: normalizeString(row.primary_category, 80) || "사회",
    secondaryCategory: normalizeString(row.secondary_category, 80) || "일반",
    thirdCategory: normalizeString(row.third_category, 80) || "기타",

    keywords: normalizeStringArray(row.keywords, MAX_KEYWORDS),
    inputTypes: normalizeStringArray(row.input_types, MAX_INPUT_TYPES),

    summary: normalizeString(row.summary, 4000),
    factCheckStatus: normalizeString(row.fact_check_status, 80) || "확인 전",
    factCheckSummary: normalizeString(row.fact_check_summary, 4000),
    formattedTextHtml:
      normalizeString(row.formatted_text_html, MAX_HTML_LENGTH) || undefined,

    extraNote: normalizeString(row.extra_note, 4000),
    confirmed: row.confirmed !== false,
    createdAt:
      normalizeString(row.created_at_text, 80) ||
      (row.created_at ? new Date(String(row.created_at)).toLocaleString("ko-KR") : ""),
    };
};

const isMissingFormattedHtmlColumn = (message: string) =>
  /formatted_text_html/i.test(message) &&
  (/column/i.test(message) || /schema/i.test(message) || /does not exist/i.test(message));

const upsertGeneralInfoRow = async (
  supabase: ReturnType<typeof getSupabaseAdmin>,
  item: GeneralInfoPayload,
) => {
  const first = await supabase
    .from("general_info_items")
    .upsert(toDbRow(item, true))
    .select("*")
    .single();

  if (!first.error) {
    const mapped = fromDbRow(first.data as Record<string, unknown>);
    return {
      data: {
        ...mapped,
        formattedTextHtml: mapped.formattedTextHtml || item.formattedTextHtml || "",
      },
      error: null as null,
    };
  }

  if (!isMissingFormattedHtmlColumn(String(first.error.message || ""))) {
    return { data: null, error: first.error };
  }

  const second = await supabase
    .from("general_info_items")
    .upsert(toDbRow(item, false))
    .select("*")
    .single();

  if (second.error) return { data: null, error: second.error };

  const mapped = fromDbRow(second.data as Record<string, unknown>);
  return {
    data: {
      ...mapped,
      formattedTextHtml: item.formattedTextHtml || mapped.formattedTextHtml || "",
    },
    error: null as null,
  };
};

/**
 * 목록이 바뀌었는지 알려 주는 짧은 값.
 * 글 추가·삭제, 제목·분류·확정 여부 변경이 있으면 값이 달라진다.
 * (updated_at 열이 없을 때 쓰는 예전 방식. 본문만 고친 경우는 달라지지 않아서, 앱이 몇 분에 한 번 전체를 다시 받는다.)
 */
const SIGNATURE_COLUMNS = "id, title, primary_category, secondary_category, third_category, confirmed, created_at";

const listSignature = (rows: Array<Record<string, unknown>>) =>
  createHash("sha1")
    .update(
      JSON.stringify(
        rows.map((row) => [
          row.id,
          row.title,
          row.primary_category,
          row.secondary_category,
          row.third_category,
          row.confirmed,
          row.created_at,
        ]),
      ),
    )
    .digest("hex")
    .slice(0, 16);

/**
 * updated_at 열(20261224_general_info_updated_at.sql)이 있으면 "개수 + 마지막 수정 시각"만 읽는다(1KB 미만).
 * 본문만 고쳐도 값이 달라지므로 앱이 몇 분마다 전체를 다시 받을 필요가 없다(contentAware: true).
 * 열이 없으면 예전 방식(제목·분류 목록)으로 확인한다.
 */
// 열이 없다고 확인한 시각. SQL을 나중에 실행해도 알아채도록 10분이 지나면 다시 확인한다.
let generalInfoNoUpdatedAtAt = 0;
const NO_UPDATED_AT_RECHECK_MS = 10 * 60 * 1000;

async function readListSignature(
  supabase: ReturnType<typeof getSupabaseAdmin>,
): Promise<{ sig: string; contentAware: boolean } | { error: string }> {
  if (Date.now() - generalInfoNoUpdatedAtAt > NO_UPDATED_AT_RECHECK_MS) {
    const latest = await supabase
      .from("general_info_items")
      .select("updated_at", { count: "exact" })
      .order("updated_at", { ascending: false, nullsFirst: false })
      .limit(1);
    if (!latest.error) {
      generalInfoNoUpdatedAtAt = 0;
      const row = (latest.data?.[0] || {}) as { updated_at?: string | null };
      return { sig: `u:${latest.count ?? 0}:${row.updated_at ?? ""}`, contentAware: true };
    }
    if (latest.error.code === "42703" || /updated_at/i.test(latest.error.message)) {
      generalInfoNoUpdatedAtAt = Date.now();
    } else {
      return { error: latest.error.message };
    }
  }

  const probe = await supabase
    .from("general_info_items")
    .select(SIGNATURE_COLUMNS)
    .order("created_at", { ascending: false })
    .limit(300);
  if (probe.error) return { error: probe.error.message };
  return { sig: listSignature(probe.data || []), contentAware: false };
}

export async function GET(request: NextRequest) {
  try {
    const supabase = getSupabaseAdmin();

    // 확인만 하는 요청: 본문·사진 정보를 빼고 가볍게 보낸다
    if (request.nextUrl.searchParams.get("probe") === "1") {
      const probe = await readListSignature(supabase);
      if ("error" in probe) {
        return NextResponse.json(
          { ok: false, error: "일반 정보 확인 실패", detail: probe.error },
          { status: 500 },
        );
      }
      return NextResponse.json(
        { ok: true, sig: probe.sig, contentAware: probe.contentAware },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    // 확인 값은 전체 목록과 같은 방식으로 따로 구해야 다음 확인과 비교가 맞는다.
    const [{ data, error }, signature] = await Promise.all([
      supabase
        .from("general_info_items")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(300),
      readListSignature(supabase),
    ]);

    if (error) {
      return NextResponse.json(
        {
          ok: false,
          error: "일반 정보 불러오기 실패",
          detail: error.message,
        },
        { status: 500 },
      );
    }

    return NextResponse.json({
      ok: true,
      sig: "error" in signature ? "" : signature.sig,
      contentAware: "error" in signature ? false : signature.contentAware,
      items: (data || []).map(fromDbRow),
    });
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        error: "일반 정보 API GET 처리 중 오류",
        detail: error instanceof Error ? error.message : String(error),
      },
      { status: 500 },
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const authError = getWriteAuthError(request);
    if (authError) return authError;

    const rawBody = await request.json();
    const sizeError = tooLargeError(rawBody);
    if (sizeError) return sizeError;
    const item = normalizePayload(rawBody);
    if (!item || !item.id) {
      return NextResponse.json(
        {
          ok: false,
          error: "저장할 일반 정보 id가 필요합니다.",
        },
        { status: 400 },
      );
    }
    if (!item.title) item.title = "(제목 없음)";

    const supabase = getSupabaseAdmin();
    const { data, error } = await upsertGeneralInfoRow(supabase, item);

    if (error) {
      return NextResponse.json(
        {
          ok: false,
          error: "일반 정보 저장 실패",
          detail: error.message,
        },
        { status: 500 },
      );
    }

    return NextResponse.json({
      ok: true,
      item: data,
    });
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        error: "일반 정보 API POST 처리 중 오류",
        detail: error instanceof Error ? error.message : String(error),
      },
      { status: 500 },
    );
  }
}

export async function PUT(request: NextRequest) {
  try {
    const authError = getWriteAuthError(request);
    if (authError) return authError;

    const rawBody = await request.json();
    const sizeError = tooLargeError(rawBody);
    if (sizeError) return sizeError;
    const item = normalizePayload(rawBody);
    const supabase = getSupabaseAdmin();

    if (!item?.id) {
      return NextResponse.json(
        {
          ok: false,
          error: "수정할 일반 정보 id가 없습니다.",
        },
        { status: 400 },
      );
    }

    const { data, error } = await upsertGeneralInfoRow(supabase, item);

    if (error) {
      return NextResponse.json(
        {
          ok: false,
          error: "일반 정보 수정 실패",
          detail: error.message,
        },
        { status: 500 },
      );
    }

    return NextResponse.json({
      ok: true,
      item: data,
    });
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        error: "일반 정보 API PUT 처리 중 오류",
        detail: error instanceof Error ? error.message : String(error),
      },
      { status: 500 },
    );
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const authError = getWriteAuthError(request);
    if (authError) return authError;

    const { id: rawId } = (await request.json()) as { id?: number };
    const id = normalizeNumberId(rawId);
    const supabase = getSupabaseAdmin();

    if (!id) {
      return NextResponse.json(
        {
          ok: false,
          error: "삭제할 일반 정보 id가 없습니다.",
        },
        { status: 400 },
      );
    }

    const { error } = await supabase
      .from("general_info_items")
      .delete()
      .eq("id", id);

    if (error) {
      return NextResponse.json(
        {
          ok: false,
          error: "일반 정보 삭제 실패",
          detail: error.message,
        },
        { status: 500 },
      );
    }

    return NextResponse.json({
      ok: true,
      id,
    });
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        error: "일반 정보 API DELETE 처리 중 오류",
        detail: error instanceof Error ? error.message : String(error),
      },
      { status: 500 },
    );
  }
}

"use client";

import React from "react";
import { REMIND_OPTIONS } from "../lib/pushSchedule";
import { lunarParts } from "../lib/lunar";
import { imageFilesFromClipboard } from "../lib/compressImageFile";

export type ScheduleQuickNotice = { state: "saving" | "saved" | "error" | "invalid" | "info"; text: string } | null;

/** 일정 입력 폼(일정 / 날짜 / 시간 / 반복 / 색깔). 일정 화면과 일기장 화면에서 같이 쓴다. */
export function ScheduleQuickForm({
  title,
  onTitle,
  date,
  onDate,
  endDate,
  onEndDate,
  time,
  onTime,
  repeat,
  onRepeat,
  remind,
  onRemind,
  footer,
  extras,
  onPasteFiles,
  color,
  onColor,
  colors,
  editing,
  onSubmit,
  onCancel,
  notice,
  onRetry,
  titleRef,
}: {
  title: string;
  onTitle: (value: string) => void;
  date: string;
  onDate: (value: string) => void;
  /** 종료일(기간). 수정할 때만 보이고, 비워 두면 하루 일정이다. */
  endDate: string;
  onEndDate: (value: string) => void;
  time: string;
  onTime: (value: string) => void;
  repeat: string;
  onRepeat: (value: string) => void;
  /** 알림 시점: "" 없음 / at / 10m / 1h / 1d */
  remind: string;
  onRemind: (value: string) => void;
  /** 폼 맨 아래에 붙일 내용(알림 켜기 버튼 등) */
  footer?: React.ReactNode;
  /** 저장 버튼 위에 붙일 내용(메모·사진 칸 등) */
  extras?: React.ReactNode;
  /** 폼 안에서 사진을 붙여넣으면(Ctrl+V) 호출된다 */
  onPasteFiles?: (files: File[]) => void;
  color: string;
  onColor: (value: string) => void;
  colors: { value: string; label: string }[];
  editing: boolean;
  onSubmit: () => void;
  onCancel: () => void;
  notice: ScheduleQuickNotice;
  onRetry?: () => void;
  titleRef?: React.Ref<HTMLInputElement>;
}) {
  const noticeColor = notice?.state === "error" || notice?.state === "invalid" ? "#c0392b" : notice?.state === "saved" ? "#2e7d32" : "#7a8594";
  return (
    <div
      className="scheduleQuick"
      onPaste={
        onPasteFiles
          ? (event) => {
              const files = imageFilesFromClipboard(event.clipboardData);
              if (!files.length) return;
              event.preventDefault();
              onPasteFiles(files);
            }
          : undefined
      }
    >
      <input
        ref={titleRef}
        className="scheduleQuickTitle"
        value={title}
        onChange={(event) => onTitle(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.nativeEvent.isComposing) {
            event.preventDefault();
            onSubmit();
          }
        }}
        placeholder="일정 내용"
        enterKeyHint="done"
        aria-label="일정 내용"
      />
      <div className="scheduleQuickRow">
        <label>
          <span>날짜</span>
          <input type="date" value={date} onChange={(event) => onDate(event.target.value)} />
        </label>
        <label>
          <span>시간 (선택)</span>
          <span className="scheduleQuickTimeWrap">
            <input type="time" value={time} onChange={(event) => onTime(event.target.value)} />
            {time ? (
              <button type="button" className="scheduleQuickClear" onClick={() => onTime("")} aria-label="시간 지우기">
                ×
              </button>
            ) : null}
          </span>
        </label>
      </div>
      {editing ? (
        <div className="scheduleQuickRow scheduleQuickRowSingle">
          <label>
            <span>종료일 (기간, 선택)</span>
            <span className="scheduleQuickTimeWrap">
              <input type="date" value={endDate} min={date} onChange={(event) => onEndDate(event.target.value)} />
              {endDate ? (
                <button type="button" className="scheduleQuickClear scheduleQuickClearDate" onClick={() => onEndDate("")} aria-label="종료일 지우기">
                  ×
                </button>
              ) : null}
            </span>
          </label>
          <span className="scheduleQuickHint">비워 두면 하루 일정입니다.</span>
        </div>
      ) : null}
      <div className="scheduleQuickRow">
        <label>
          <span>반복</span>
          <select value={repeat} onChange={(event) => onRepeat(event.target.value)}>
            {["없음", "매일", "매주", "매월", "매년", "매년(음력)"].map((item) => (
              <option key={item}>{item}</option>
            ))}
          </select>
        </label>
        <div className="scheduleQuickColors" role="radiogroup" aria-label="색깔">
          <span>색깔</span>
          <div>
            {colors.map((item) => (
              <button
                type="button"
                key={item.value}
                role="radio"
                aria-checked={color === item.value}
                aria-label={item.label}
                title={item.label}
                className={`scheduleQuickColor schedule-${item.value}${color === item.value ? " active" : ""}`}
                onClick={() => onColor(item.value)}
              />
            ))}
          </div>
        </div>
      </div>
      {repeat === "매년(음력)" ? (
        <div className="scheduleQuickHint">
          {(() => {
            const lunar = /^\d{4}-\d{2}-\d{2}$/.test(date) ? lunarParts(new Date(`${date}T12:00:00`)) : null;
            return lunar
              ? `선택한 날짜는 음력 ${lunar.leap ? "윤" : ""}${lunar.month}월 ${lunar.day}일입니다. 매년 이 음력 날짜에 표시됩니다.`
              : "선택한 날짜의 음력 날짜에 매년 표시됩니다.";
          })()}
        </div>
      ) : null}
      <div className="scheduleQuickRow">
        <label>
          <span>🔔 알림</span>
          <select value={remind} onChange={(event) => onRemind(event.target.value)}>
            {REMIND_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        <span className="scheduleQuickHint">시간 없는 일정은 오전 9시 기준</span>
      </div>
      {extras}
      <div className="scheduleQuickActions">
        <button type="button" className="scheduleQuickSubmit" onClick={onSubmit}>
          {editing ? "수정 저장" : "저장하고 계속 입력"}
        </button>
        {editing ? (
          <button type="button" className="scheduleQuickCancel" onClick={onCancel}>
            수정 취소
          </button>
        ) : null}
      </div>
      {notice ? (
        <div className="scheduleQuickNotice" role="status" aria-live="polite" style={{ color: noticeColor }}>
          <span>{notice.text}</span>
          {notice.state === "error" && onRetry ? (
            <button type="button" onClick={onRetry}>
              다시 저장
            </button>
          ) : null}
        </div>
      ) : null}
      {footer}
    </div>
  );
}

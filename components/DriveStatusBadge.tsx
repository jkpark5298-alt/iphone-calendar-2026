"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";

type DriveStatus = {
  configured: boolean;
  connected: boolean;
  healthy: boolean;
  email?: string;
  message?: string;
  storage?: { usedBytes: number; limitBytes: number };
};

/** 마지막 확인 결과. 화면을 옮겨 다녀도 다시 묻지 않도록 잠시 기억한다. */
let lastCheck: { at: number; value: DriveStatus | "error" } | null = null;
const RECHECK_MS = 10 * 60 * 1000;

const gb = (bytes: number) => (bytes / 1024 / 1024 / 1024).toFixed(1);

/**
 * 구글 드라이브 연결 상태를 항상 보여 준다.
 * 저장 공간이 80%를 넘으면 사진을 드라이브로 옮기는데, 연결이 끊기면 그 일이 조용히 멈추기 때문이다.
 */
export function DriveStatusBadge() {
  const [status, setStatus] = useState<DriveStatus | "error" | null>(lastCheck?.value ?? null);
  const checkingRef = useRef(false);

  const check = useCallback(async (force: boolean) => {
    if (checkingRef.current) return;
    if (!force && lastCheck && Date.now() - lastCheck.at < RECHECK_MS) {
      setStatus(lastCheck.value);
      return;
    }
    checkingRef.current = true;
    try {
      const response = await fetch(`/api/google-drive/status${force ? "?force=1" : ""}`, { cache: "no-store" });
      if (!response.ok) throw new Error(String(response.status));
      const value = (await response.json()) as DriveStatus;
      lastCheck = { at: Date.now(), value };
      setStatus(value);
    } catch {
      lastCheck = null; // 확인 실패는 기억하지 않고 다음에 다시 묻는다
      setStatus("error");
    } finally {
      checkingRef.current = false;
    }
  }, []);

  useEffect(() => {
    void check(false);
    const onVisible = () => {
      if (document.visibilityState === "visible") void check(false);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [check]);

  let tone: "ok" | "bad" | "wait" = "wait";
  let label = "드라이브 확인 중";
  let title = "구글 드라이브 연결을 확인하고 있습니다.";

  if (status === "error") {
    label = "드라이브 확인 실패";
    title = "연결 상태를 확인하지 못했습니다. 누르면 다시 확인합니다.";
  } else if (status) {
    if (status.healthy) {
      tone = "ok";
      const usage = status.storage ? ` ${gb(status.storage.usedBytes)}/${Math.round(Number(gb(status.storage.limitBytes)))}GB` : "";
      label = `드라이브 정상${usage}`;
      title = `구글 드라이브 연결 정상${status.email ? ` · ${status.email}` : ""}${usage ? ` · 사용${usage}` : ""}. 누르면 다시 확인합니다.`;
    } else {
      tone = "bad";
      label = "드라이브 끊김 · 다시 연결";
      title = `${status.message || "구글 드라이브가 연결되어 있지 않습니다."} 누르면 다시 연결합니다.`;
    }
  }

  const onClick = () => {
    if (status && status !== "error" && !status.healthy) {
      if (window.confirm("구글 드라이브를 다시 연결할까요? 구글 로그인 화면으로 이동합니다.")) {
        window.location.href = "/api/google-drive/start";
      }
      return;
    }
    setStatus(null);
    void check(true);
  };

  return (
    <button
      type="button"
      className={`driveStatusBadge is-${tone}`}
      onClick={onClick}
      title={title}
      aria-label={title}
    >
      <span className="driveStatusDot" aria-hidden="true" />
      <span>{label}</span>
    </button>
  );
}

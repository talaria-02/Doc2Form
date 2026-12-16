/**
 * Zero-Telemetry 익명 진단 리포트 생성기 (INV-1 준수 — 네트워크 전송 없음, 사용자 클릭 시 클립보드 복사 전용).
 *
 * 개인정보 보호 원칙:
 *  - 문서 원문, 추출값, 파일명, 필드 라벨, 템플릿 이름, 로컬 파일 경로, URL 경로·쿼리·해시는 절대 포함하지 않는다.
 *  - 오류 사유 안의 따옴표("...") 문자열도 모두 "<redacted>" 로 마스킹해 문서 값이 새지 않게 차단한다.
 */
import type { SourceFormat } from "./doc_open";
import type { FillExecutionResult } from "../shared/types";
import type { SupportedLocale } from "../shared/i18n";

export interface DiagnosticInput {
  version: string;
  locale: SupportedLocale;
  sourceFormat: SourceFormat | "none";
  activeTabUrl: string | undefined;
  fieldCount: number;
  linkedCount: number;
  lastFillResult: FillExecutionResult | null;
  lastError: string | null;
}

/** URL 에서 경로·쿼리·해시·로컬 파일 경로를 모두 제거하고 최소 출처만 남긴다 */
export function sanitizeDiagnosticOrigin(url: string | undefined): string {
  if (!url) return "(unknown)";
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return `${parsed.protocol}//${parsed.host}`;
    }
    if (parsed.protocol === "file:") return "file://(local)";
    return `${parsed.protocol}//(internal)`;
  } catch {
    return "(unknown)";
  }
}

/** 에러 메시지 안에 포함될 수 있는 따옴표 값("...")·URL 쿼리·파일 경로를 마스킹한다 */
export function sanitizeDiagnosticReason(text: string): string {
  return text
    .replace(/"[^"]*"/g, '"<redacted>"')
    .replace(/[A-Za-z]:\\[^\s)]+/g, "<local-path>")
    .replace(/file:\/\/\/[^\s)]+/gi, "file://(local)")
    .replace(/\?[^\s)]+/g, "?<redacted>")
    .slice(0, 200);
}

export function buildSafeDiagnosticReport(input: DiagnosticInput): string {
  const report = {
    extension: "doc2form",
    version: input.version,
    locale: input.locale,
    sourceFormat: input.sourceFormat,
    siteOrigin: sanitizeDiagnosticOrigin(input.activeTabUrl),
    templateStats: {
      fieldCount: input.fieldCount,
      linkedCount: input.linkedCount,
    },
    lastFill: input.lastFillResult
      ? {
          filledCount: input.lastFillResult.filledCount,
          missingCount: input.lastFillResult.missingSelectors.length,
          failedCount: input.lastFillResult.failedFields.length,
          failedReasons: input.lastFillResult.failedFields.slice(0, 10).map((f) => sanitizeDiagnosticReason(f.reason)),
        }
      : null,
    lastError: input.lastError ? sanitizeDiagnosticReason(input.lastError) : null,
    privacyNote: "No document text, filenames, field values, URL paths, or queries are included.",
  };
  return `${JSON.stringify(report, null, 2)}\n`;
}

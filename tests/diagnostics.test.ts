import { describe, expect, it } from "vitest";
import {
  buildSafeDiagnosticReport,
  sanitizeDiagnosticOrigin,
  sanitizeDiagnosticReason,
} from "../src/core/diagnostics";

describe("Zero-Telemetry 익명 진단 리포트 — 개인정보 비유출 검증", () => {
  it("URL 의 경로·쿼리·토큰과 로컬 파일 경로를 모두 제거하고 최소 출처만 남긴다", () => {
    expect(sanitizeDiagnosticOrigin("https://intranet.ktr.or.kr/lims/detail/999?token=SECRET123#hash")).toBe(
      "https://intranet.ktr.or.kr",
    );
    expect(sanitizeDiagnosticOrigin("file:///C:/Users/HongGilDong/Desktop/기밀성적서.html")).toBe("file://(local)");
    expect(sanitizeDiagnosticOrigin("chrome://extensions/")).toBe("chrome://(internal)");
    expect(sanitizeDiagnosticOrigin(undefined)).toBe("(unknown)");
  });

  it("오류 사유 안의 따옴표 추출값·로컬 경로·쿼리 문자열을 모두 마스킹한다", () => {
    expect(sanitizeDiagnosticReason('일치하는 선택지 없음: "홍길동 010-1234-5678"')).toBe(
      '일치하는 선택지 없음: "<redacted>"',
    );
    expect(sanitizeDiagnosticReason("열기 실패 C:\\Users\\secret\\report.pdf?key=abc")).not.toContain("secret");
    expect(sanitizeDiagnosticReason("열기 실패 C:\\Users\\secret\\report.pdf?key=abc")).not.toContain("abc");
  });

  it("생성된 진단 리포트 JSON 에 문서 추출값·파일명·필드 라벨·URL 쿼리가 단 1글자도 포함되지 않는다", () => {
    const report = buildSafeDiagnosticReport({
      version: "0.1.0",
      locale: "ko",
      sourceFormat: "xlsx",
      activeTabUrl: "https://erp.example.com/secret/user/42?auth=TOPSECRET",
      fieldCount: 5,
      linkedCount: 4,
      lastFillResult: {
        filledCount: 3,
        missingSelectors: [{ fieldId: "f1", label: "주민등록번호", selector: "#rrn_secret" }],
        failedFields: [
          {
            fieldId: "f2",
            label: "환자성명",
            reason: '일치하는 선택지 없음: "김철수_기밀값"',
          },
        ],
        canUndo: true,
      },
      lastError: '접근 불가 file:///C:/Users/kim/Desktop/test.html "민감데이터"',
    });

    expect(report).toContain('"siteOrigin": "https://erp.example.com"');
    expect(report).toContain('"sourceFormat": "xlsx"');
    expect(report).toContain('"filledCount": 3');
    expect(report).toContain('"missingCount": 1');
    expect(report).not.toContain("TOPSECRET");
    expect(report).not.toContain("주민등록번호");
    expect(report).not.toContain("#rrn_secret");
    expect(report).not.toContain("환자성명");
    expect(report).not.toContain("김철수_기밀값");
    expect(report).not.toContain("C:/Users/kim");
    expect(report).not.toContain("민감데이터");
  });
});

import { describe, expect, it } from "vitest";
import { createDocField, createField } from "../src/shared/storage";
import type { AutofillTemplate } from "../src/shared/types";
import {
  chooseTemplateForUrl,
  extractOriginPattern,
  isUrlMismatch,
  matchesUrlPattern,
} from "../src/sidepanel/panel_logic";

function makeTemplate(
  id: string,
  urlPattern: string,
  kind: "pdf" | "doc" | "empty" = "empty",
): AutofillTemplate {
  const fields =
    kind === "pdf"
      ? [createField({ id: `${id}-f`, label: "A", page: 1, rect: { x: 0.1, y: 0.1, w: 0.2, h: 0.1 } })]
      : kind === "doc"
        ? [createDocField({ id: `${id}-f`, label: "A", docTarget: { kind: "cell", tableIndex: 0, rowIndex: 0, colIndex: 1 } })]
        : [];
  return {
    id,
    name: id,
    urlPattern,
    fields,
    createdAt: "2026-12-14T00:00:00Z",
    updatedAt: "2026-12-14T00:00:00Z",
  };
}

describe("Slice B — extractOriginPattern (최소 권한 Origin 추출)", () => {
  it("http/https URL 에서 호스트 1개에 대한 origin/* 패턴만 반환한다", () => {
    expect(extractOriginPattern("https://intranet.ktr.or.kr/lims/register?id=42")).toBe("https://intranet.ktr.or.kr/*");
    expect(extractOriginPattern("http://localhost:8080/form/edit")).toBe("http://localhost:8080/*");
  });

  it("로컬 파일(file://)은 file:///* 로, 브라우저 내부 페이지는 null 로 처리한다", () => {
    expect(extractOriginPattern("file:///C:/projects/demo/test-form.html")).toBe("file:///*");
    expect(extractOriginPattern("chrome://extensions/")).toBeNull();
    expect(extractOriginPattern("edge://settings")).toBeNull();
    expect(extractOriginPattern(undefined)).toBeNull();
    expect(extractOriginPattern("not a url")).toBeNull();
  });
});

describe("Slice B — matchesUrlPattern & isUrlMismatch", () => {
  it("부분 문자열·프로토콜 생략·와일드카드(*)를 대소문자 무시로 매칭한다", () => {
    expect(matchesUrlPattern("https://intranet.ktr.or.kr/lims/register", "intranet.ktr.or.kr/lims")).toBe(true);
    expect(matchesUrlPattern("https://intranet.ktr.or.kr/lims/register", "https://intranet.ktr.or.kr/lims")).toBe(true);
    expect(matchesUrlPattern("file:///C:/demo/test-form.html", "test-form.html")).toBe(true);
    expect(matchesUrlPattern("https://erp.example.com/v2/report/new", "*.example.com/*/report*")).toBe(true);
    expect(matchesUrlPattern("https://other.site.com/form", "intranet.ktr.or.kr")).toBe(false);
    expect(matchesUrlPattern("https://intranet.ktr.or.kr/lims", "")).toBe(false);
  });

  it("urlPattern 이 비어 있거나 탭 URL 을 모르면 오입력 경고를 띄우지 않고, 다를 때만 true 를 반환한다", () => {
    const universal = makeTemplate("u", "");
    const scoped = makeTemplate("s", "intranet.ktr.or.kr/lims");

    expect(isUrlMismatch(universal, "https://anywhere.com")).toBe(false);
    expect(isUrlMismatch(scoped, undefined)).toBe(false);
    expect(isUrlMismatch(scoped, "https://intranet.ktr.or.kr/lims/new")).toBe(false);
    expect(isUrlMismatch(scoped, "https://mail.google.com/inbox")).toBe(true);
  });
});

describe("Slice B — chooseTemplateForUrl (탭 전환 시 자동 템플릿 선택)", () => {
  const templates = [
    makeTemplate("generic", "intranet.ktr.or.kr", "pdf"),
    makeTemplate("specific-pdf", "intranet.ktr.or.kr/lims/register", "pdf"),
    makeTemplate("specific-doc", "intranet.ktr.or.kr/lims/register", "doc"),
    makeTemplate("demo", "test-form.html", "doc"),
  ];

  it("URL 에 더 구체적으로 일치하고 현재 열린 문서 형식과 호환되는 템플릿을 우선 선택한다", () => {
    expect(chooseTemplateForUrl(templates, "demo", "https://intranet.ktr.or.kr/lims/register?no=1", "doc")).toEqual({
      nextId: "specific-doc",
      switched: true,
    });
    expect(chooseTemplateForUrl(templates, "demo", "https://intranet.ktr.or.kr/lims/register?no=1", "pdf")).toEqual({
      nextId: "specific-pdf",
      switched: true,
    });
  });

  it("일치하는 템플릿이 없는 사이트로 이동해도 기존 선택을 강제로 지우지 않는다", () => {
    expect(chooseTemplateForUrl(templates, "demo", "https://news.ycombinator.com/", "doc")).toEqual({
      nextId: "demo",
      switched: false,
    });
  });

  it("현재 선택된 템플릿이 이미 URL 과 문서 형식에 맞으면 불필요하게 전환하지 않는다", () => {
    expect(chooseTemplateForUrl(templates, "specific-doc", "https://intranet.ktr.or.kr/lims/register", "doc")).toEqual({
      nextId: "specific-doc",
      switched: false,
    });
  });
});

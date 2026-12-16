// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { strToU8, zipSync } from "fflate";
import { beforeEach, describe, expect, it } from "vitest";
import { fillFields, injectValue, isFillableElement } from "../src/content/injector";
import { ElementPicker, type PickerResult } from "../src/content/picker";
import { MAX_CSV_BYTES, parseCsv } from "../src/core/csv_doc";
import { escapeAttrValue } from "../src/core/selector";
import { parseDocxXml, unzipEntries } from "../src/core/xml_doc";
import { t } from "../src/shared/i18n";
import { MAX_IMPORT_TEXT_BYTES, importTemplatesJson } from "../src/shared/storage";
import { canAutoFillOnUrl, globMatch, matchesUrlPattern } from "../src/sidepanel/panel_logic";
import { requestSiteAccess } from "../src/sidepanel/tab_bridge";

beforeEach(() => {
  document.body.innerHTML = "";
});

describe("H-1 & M-2 — 구조적 URL 매칭(스푸핑·HTTP 다운그레이드·ReDoS 차단) 및 빈 URL 자동 입력 금지", () => {
  it("쿼리 문자열·경로·서브도메인 스푸핑 및 HTTP 다운그레이드를 모두 차단한다", () => {
    expect(matchesUrlPattern("https://evil.com/?q=intranet.ktr.or.kr/lims", "intranet.ktr.or.kr/lims")).toBe(false);
    expect(matchesUrlPattern("https://evil.com/intranet.ktr.or.kr/lims", "intranet.ktr.or.kr/lims")).toBe(false);
    expect(matchesUrlPattern("https://intranet.ktr.or.kr.evil.com/lims", "intranet.ktr.or.kr/lims")).toBe(false);
    expect(matchesUrlPattern("http://intranet.ktr.or.kr/lims", "https://intranet.ktr.or.kr/lims")).toBe(false);
    expect(matchesUrlPattern("https://intranet.ktr.or.kr/lims/new", "https://intranet.ktr.or.kr/lims")).toBe(true);
  });

  it("urlPattern 이 비어 있는 템플릿은 canAutoFillOnUrl 이 false 를 반환해 임의 탭 자동 유출을 막는다", () => {
    expect(canAutoFillOnUrl({ urlPattern: "" }, "https://any.example.com")).toBe(false);
    expect(canAutoFillOnUrl({ urlPattern: "intranet.ktr.or.kr" }, "https://intranet.ktr.or.kr/form")).toBe(true);
    expect(canAutoFillOnUrl({ urlPattern: "intranet.ktr.or.kr" }, "https://evil.com/?q=intranet.ktr.or.kr")).toBe(false);
  });

  it("다중 와일드카드('*') 패턴도 선형 시간으로 처리되어 ReDoS 가 발생하지 않는다", () => {
    const evilPattern = "*a*a*a*a*a*a*a*a*a*a*a*a*a*a*a*a*a*a*b";
    const start = performance.now();
    expect(globMatch("a".repeat(80), evilPattern)).toBe(false);
    expect(performance.now() - start).toBeLessThan(50);
  });
});

describe("H-2 — ElementPicker isTrusted 강제 (악성 웹페이지 피커 하이재킹 차단)", () => {
  it("requireTrusted=true 일 때 웹페이지 JS 가 발송한 합성 click/mousedown/keydown 을 모두 무시한다", () => {
    document.body.innerHTML = `<input id="trap" type="text" />`;
    const trap = document.getElementById("trap")!;
    const results: PickerResult[] = [];
    const picker = new ElementPicker(document, (r) => results.push(r), "ko", true);
    picker.start();

    trap.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
    trap.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }));
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));

    expect(results).toHaveLength(0);
    expect(picker.isActive).toBe(true);
    picker.cancel();
  });
});

describe("H-3 & M-3 — ZIP/XML/CSV 파서 DoS(엔트리 폭주·재귀 깊이·CSV 크기) 방어", () => {
  it("매칭 엔트리가 MAX_MATCHED_ENTRIES(64)를 초과하는 ZIP 을 거부한다", () => {
    const files: Record<string, Uint8Array> = {};
    for (let i = 0; i < 70; i += 1) {
      files[`Contents/section${i}.xml`] = strToU8("<sec/>");
    }
    const zip = zipSync(files);
    expect(() => unzipEntries(zip, (n) => n.startsWith("Contents/"))).toThrow();
  });

  it("깊게 중첩된 악성 DOCX XML 도 스택 오버플로 없이 안전하게 잘라낸다", () => {
    const depth = 60;
    const open = "<w:sdt><w:sdtContent>".repeat(depth);
    const close = "</w:sdtContent></w:sdt>".repeat(depth);
    const xml = `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${open}<w:p><w:r><w:t>deep</w:t></w:r></w:p>${close}</w:body></w:document>`;
    expect(() => parseDocxXml(xml)).not.toThrow();
  });

  it("MAX_CSV_BYTES(20MB) 초과 CSV 를 거부한다", () => {
    const huge = new Uint8Array(MAX_CSV_BYTES + 1);
    expect(() => parseCsv(huge, "huge.csv")).toThrow("20MB");
  });
});

describe("H-4 — 최소 권한 원칙(단일 Origin 만 요청, *://*/* 폴백 금지)", () => {
  it("originPattern 이 null 이면 전체 권한을 요청하지 않고 false 를 반환한다", async () => {
    expect(await requestSiteAccess(null)).toBe(false);
  });
});

describe("M-1, M-4, L-1, L-2, L-4 — INV-2·숨김/민감 필드·JSON 제한·DOM Clobbering·CSP·i18n", () => {
  it("ARIA 역할이 붙은 <a> 링크·<button type=submit>·숨김 요소·신용카드/OTP 칸을 차단한다", () => {
    document.body.innerHTML = `
      <form>
        <a id="lnk" href="/delete" role="switch" aria-checked="false">삭제</a>
        <button id="sub" type="submit" role="switch" aria-checked="false">제출</button>
        <input id="hid" type="text" hidden />
        <input id="disp" type="text" style="display: none" />
        <input id="otp" type="text" autocomplete="one-time-code" />
        <input id="cc" type="tel" autocomplete="cc-number" />
        <input id="ok" type="text" />
      </form>`;

    for (const id of ["lnk", "sub", "hid", "disp", "otp", "cc"]) {
      expect(isFillableElement(document.getElementById(id)!), id).toBe(false);
    }
    expect(isFillableElement(document.getElementById("ok")!)).toBe(true);
  });

  it("HTMLFormElement DOM Clobbering(<input name='querySelectorAll'>) 이 있어도 라디오 주입이 예외 없이 동작한다", () => {
    document.body.innerHTML = `
      <form id="clobber">
        <input name="querySelectorAll" />
        <input type="radio" name="v" value="A" id="ra" />
        <input type="radio" name="v" value="B" id="rb" />
      </form>`;
    expect(injectValue(document.getElementById("ra")!, "B")).toEqual({ ok: true });
    expect((document.getElementById("rb") as HTMLInputElement).checked).toBe(true);
  });

  it("크기 초과 템플릿 JSON 및 과도한 길이의 urlPattern 을 거부한다", () => {
    expect(() => importTemplatesJson(" ".repeat(MAX_IMPORT_TEXT_BYTES + 1))).toThrow("2MB");
    const longUrl = JSON.stringify([
      {
        id: "t1",
        name: "bad",
        urlPattern: "a".repeat(300),
        fields: [],
        createdAt: "2026-12-16T00:00:00Z",
        updatedAt: "2026-12-16T00:00:00Z",
      },
    ]);
    expect(importTemplatesJson(longUrl)).toEqual({ templates: [], rejected: 1 });
  });

  it("escapeAttrValue 제어문자 이스케이프, i18n '$&' 치환 안전성, manifest object-src 'none' 을 확인한다", () => {
    expect(escapeAttrValue("a\rb\fc\0d")).not.toMatch(/[\r\f\0]/);
    expect(t("statusUrlSwitched", { name: "$& $' test" }, "ko")).toContain("$& $' test");

    const manifest = JSON.parse(readFileSync(resolve(__dirname, "../public/manifest.json"), "utf8"));
    expect(manifest.content_security_policy.extension_pages).toContain("object-src 'none'");
  });

  it("SVG 요소에 role='switch' 가 붙어도 isFillableElement 가 false 로 안전 거부한다", () => {
    document.body.innerHTML = `<svg><rect id="svgSw" role="switch" aria-checked="false" /></svg>`;
    expect(isFillableElement(document.getElementById("svgSw")!)).toBe(false);
    const { result } = fillFields(document, [{ fieldId: "f1", label: "svg", selector: "#svgSw", value: "예" }]);
    expect(result.filledCount).toBe(0);
  });
});

// @vitest-environment jsdom
/**
 * 비텍스트 입력 칸(date/number/tel) 자동 작성 버그 수정:
 *  (a) 피커가 input type 기반 suggestedTransform 을 PICKER_RESULT 로 전달
 *  (b) 주입기가 date/number 칸에 형식 보정 fallback 을 수행 (해석 불가 시 무환각 실패 + 원래 값 유지)
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fillFields, injectValue } from "../src/content/injector";
import { ElementPicker, suggestTransform, type PickerResult } from "../src/content/picker";
import { coerceForInputType, toNumberString } from "../src/core/postprocess";
import { isPanelEvent } from "../src/shared/messages";

const $ = <T extends HTMLElement = HTMLInputElement>(sel: string): T => {
  const el = document.querySelector<T>(sel);
  if (!el) throw new Error(`missing ${sel}`);
  return el;
};

describe("toNumberString", () => {
  it.each([
    ["523.4 MPa", "523.4"],
    ["1,234.5", "1234.5"],
    ["1,523.4 MPa", "1523.4"],
    ["-12.5 HRC", "-12.5"],
    ["  42 ", "42"],
    ["12,345,678원", "12345678"],
  ])("%j → %j", (input, expected) => expect(toNumberString(input)).toBe(expected));

  it("단어에 붙은 하이픈은 음수 부호로 만들지 않는다", () => {
    expect(toNumberString("Grade-3")).toBe("3");
    expect(toNumberString("No-123")).toBe("123");
    expect(toNumberString("온도 -12 ℃")).toBe("-12");
  });

  it("날짜: 더 긴 숫자열 중간의 'YYYY-MM-DD' 모양은 날짜로 보지 않는다", () => {
    expect(coerceForInputType("date", "010-2026-12-14")).toBeNull();
    expect(coerceForInputType("date", "접수 2026.12.14")).toBe("2026-12-14");
  });

  it.each(["", "없음", "02-1234-5678", "3 ~ 5", "1.2.3.4"])("숫자 토큰이 0개 또는 여러 개면 추측하지 않는다: %j", (input) => {
    expect(toNumberString(input)).toBeNull();
  });
});

describe("coerceForInputType", () => {
  it("date: ISO 는 그대로, 한국식 날짜는 변환, 해석 불가는 null", () => {
    expect(coerceForInputType("date", "2026-12-14")).toBe("2026-12-14");
    expect(coerceForInputType("date", "2026년 12월 14일")).toBe("2026-12-14");
    expect(coerceForInputType("date", "2026. 12. 14")).toBe("2026-12-14");
    expect(coerceForInputType("date", "접수 대기")).toBeNull();
    expect(coerceForInputType("date", "2026. 13. 40")).toBeNull();
  });

  it("number: 유효 실수는 그대로, 단위/콤마는 제거, 해석 불가는 null", () => {
    expect(coerceForInputType("number", "523.4")).toBe("523.4");
    expect(coerceForInputType("number", "-7")).toBe("-7");
    expect(coerceForInputType("number", "1,234.5 MPa")).toBe("1234.5");
    expect(coerceForInputType("number", "N/A")).toBeNull();
  });

  it("빈 값은 빈 값, 그 밖의 type 은 손대지 않는다", () => {
    expect(coerceForInputType("date", "  ")).toBe("");
    expect(coerceForInputType("number", "")).toBe("");
    expect(coerceForInputType("tel", "Tel. 02-1234-5678")).toBe("Tel. 02-1234-5678");
    expect(coerceForInputType("text", " a ")).toBe(" a ");
  });
});

describe("injector date/number fallback", () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <input id="date" type="date" value="2000-01-01">
      <input id="num" type="number" step="0.1" value="1">
      <input id="tel" type="tel">
      <input id="text" type="text">`;
  });

  it("전처리 없이 들어온 한국식 날짜·단위 붙은 숫자도 형식에 맞게 채운다", () => {
    expect(injectValue($("#date"), "2026년 12월 14일")).toEqual({ ok: true });
    expect($("#date").value).toBe("2026-12-14");
    expect(injectValue($("#num"), "523.4 MPa")).toEqual({ ok: true });
    expect($("#num").value).toBe("523.4");
    expect(injectValue($("#num"), "1,234.5")).toEqual({ ok: true });
    expect($("#num").value).toBe("1234.5");
    expect(injectValue($("#tel"), "Tel. 02-1234-5678")).toEqual({ ok: true });
    expect($("#tel").value).toBe("Tel. 02-1234-5678");
    expect(injectValue($("#text"), "2026년 12월 14일")).toEqual({ ok: true });
    expect($("#text").value).toBe("2026년 12월 14일"); // 텍스트 칸은 변환하지 않음
  });

  it("해석 불가 값은 무환각 실패 + 원래 값 유지 (fillFields 가 즉시 원복)", () => {
    const { result } = fillFields(
      document,
      [
        { fieldId: "d", label: "접수일자", selector: "#date", value: "접수 대기" },
        { fieldId: "n", label: "시험결과", selector: "#num", value: "3 ~ 5" },
      ],
      10,
    );
    expect(result.filledCount).toBe(0);
    expect(result.failedFields.map((f) => f.fieldId)).toEqual(["d", "n"]);
    expect(result.failedFields[0]!.reason).toMatch(/날짜로 해석할 수 없음/);
    expect(result.failedFields[1]!.reason).toMatch(/숫자 하나로 해석할 수 없음/);
    expect($("#date").value).toBe("2000-01-01");
    expect($("#num").value).toBe("1");
  });
});

describe("picker suggestedTransform", () => {
  const pickers: ElementPicker[] = [];
  afterEach(() => pickers.splice(0).forEach((p) => p.cancel("cleanup")));

  beforeEach(() => {
    document.body.innerHTML = `
      <label for="d">접수일자</label><input id="d" name="d" type="date">
      <input id="n" name="n" type="number">
      <input id="t" name="t" type="tel">
      <input id="x" name="x" type="text">
      <textarea id="ta" name="ta"></textarea>`;
  });

  it("input type 별 권장 전처리", () => {
    expect(suggestTransform($("#d"))).toBe("date_iso");
    expect(suggestTransform($("#n"))).toBe("digits_only");
    expect(suggestTransform($("#t"))).toBe("digits_only");
    expect(suggestTransform($("#x"))).toBeUndefined();
    expect(suggestTransform($("#ta"))).toBeUndefined();
  });

  it.each([
    ['label[for="d"]', "date_iso"],
    ["#n", "digits_only"],
    ["#t", "digits_only"],
  ])("%s 클릭 결과에 suggestedTransform=%s 가 담긴다", (sel, expected) => {
    const results: PickerResult[] = [];
    const picker = new ElementPicker(document, (r) => results.push(r));
    pickers.push(picker);
    picker.start();
    $(sel).click();
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ kind: "picked", suggestedTransform: expected });
  });

  it("텍스트 칸은 suggestedTransform 을 넣지 않는다", () => {
    const results: PickerResult[] = [];
    const picker = new ElementPicker(document, (r) => results.push(r));
    pickers.push(picker);
    picker.start();
    $("#x").click();
    expect(results[0]).not.toHaveProperty("suggestedTransform");
  });
});

describe("PICKER_RESULT 메시지 검증", () => {
  const base = { type: "PICKER_RESULT", fieldId: "f", selector: "#d", selectorHint: "접수일자" };

  it("suggestedTransform 은 선택적이며 알려진 전처리만 허용", () => {
    expect(isPanelEvent(base)).toBe(true);
    expect(isPanelEvent({ ...base, suggestedTransform: "date_iso" })).toBe(true);
    expect(isPanelEvent({ ...base, suggestedTransform: "rm -rf" })).toBe(false);
    expect(isPanelEvent({ ...base, suggestedTransform: 1 })).toBe(false);
  });
});

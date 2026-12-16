// @vitest-environment jsdom
/**
 * 회귀 테스트: 선택된 필드(focusedFieldId)를 Delete/Backspace 로 삭제하되,
 * 텍스트 편집 중(input/textarea/select/[contenteditable])에는 절대 삭제하지 않는다.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { fieldToDeleteOnKey, isTextEditingTarget, resolveLinkedTransform } from "../src/sidepanel/panel_logic";

const $ = (sel: string): HTMLElement => {
  const el = document.querySelector<HTMLElement>(sel);
  if (!el) throw new Error(`missing ${sel}`);
  return el;
};

beforeEach(() => {
  document.body.innerHTML = `
    <ol id="fieldList">
      <li class="field-row" id="row" tabindex="-1">
        <input id="label" class="label" value="접수일자">
        <select id="transform"><option>trim</option></select>
        <button id="pick" type="button">🎯</button>
      </li>
    </ol>
    <textarea id="memo"></textarea>
    <div contenteditable="true" id="editor"><b id="bold">굵게</b></div>
    <div contenteditable="false" id="readonly"><span id="inReadonly">x</span></div>
    <button class="region" id="region" data-id="f1">1</button>
    <table><tbody><tr><td id="cell" tabindex="0" role="button">셀</td></tr></tbody></table>`;
});

describe("isTextEditingTarget", () => {
  it.each(["#label", "#transform", "#memo", "#editor", "#bold"])("%s 는 편집 중으로 본다", (sel) => {
    expect(isTextEditingTarget($(sel))).toBe(true);
  });

  it.each(["#pick", "#row", "#region", "#readonly", "#inReadonly"])("%s 는 편집 중이 아니다", (sel) => {
    expect(isTextEditingTarget($(sel))).toBe(false);
  });

  it("body/null/비요소 대상은 편집 중이 아니다", () => {
    expect(isTextEditingTarget(document.body)).toBe(false);
    expect(isTextEditingTarget(null)).toBe(false);
    expect(isTextEditingTarget(window)).toBe(false);
  });
});

describe("fieldToDeleteOnKey", () => {
  const key = (k: string, target: EventTarget | null, extra: Partial<KeyboardEvent> = {}) => ({ key: k, target, ...extra });

  it.each(["Delete", "Backspace"])("%s: 영역 박스·필드 행·버튼·문서 셀에 포커스가 있으면 선택 필드를 삭제", (k) => {
    for (const sel of ["#region", "#row", "#pick", "#cell"]) expect(fieldToDeleteOnKey(key(k, $(sel)), "f1")).toBe("f1");
    expect(fieldToDeleteOnKey(key(k, document.body), "f1")).toBe("f1");
  });

  it.each(["#label", "#transform", "#memo", "#editor", "#bold"])("%s 에서 텍스트 편집 중이면 절대 삭제하지 않는다", (sel) => {
    expect(fieldToDeleteOnKey(key("Backspace", $(sel)), "f1")).toBeNull();
    expect(fieldToDeleteOnKey(key("Delete", $(sel)), "f1")).toBeNull();
  });

  it("선택된 필드가 없거나 다른 키·수식키·IME 조합 중이면 삭제하지 않는다", () => {
    expect(fieldToDeleteOnKey(key("Delete", document.body), null)).toBeNull();
    expect(fieldToDeleteOnKey(key("x", document.body), "f1")).toBeNull();
    expect(fieldToDeleteOnKey(key("Delete", document.body, { ctrlKey: true }), "f1")).toBeNull();
    expect(fieldToDeleteOnKey(key("Backspace", document.body, { metaKey: true }), "f1")).toBeNull();
    expect(fieldToDeleteOnKey(key("Delete", document.body, { altKey: true }), "f1")).toBeNull();
    expect(fieldToDeleteOnKey(key("Backspace", document.body, { isComposing: true }), "f1")).toBeNull();
  });

  it("실제 KeyboardEvent 로도 같은 판정 (document 리스너 시나리오)", () => {
    const decisions: (string | null)[] = [];
    const listener = (e: KeyboardEvent): void => void decisions.push(fieldToDeleteOnKey(e, "f1"));
    document.addEventListener("keydown", listener);
    $("#region").dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true }));
    $("#label").dispatchEvent(new KeyboardEvent("keydown", { key: "Backspace", bubbles: true }));
    $("#bold").dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true }));
    document.removeEventListener("keydown", listener);
    expect(decisions).toEqual(["f1", null, null]);
  });
});

describe("resolveLinkedTransform", () => {
  it("기본값 trim 일 때만 권장 전처리를 적용한다", () => {
    expect(resolveLinkedTransform("trim", "date_iso")).toBe("date_iso");
    expect(resolveLinkedTransform("trim", undefined)).toBe("trim");
    expect(resolveLinkedTransform("no_spaces", "digits_only")).toBe("no_spaces");
  });
});

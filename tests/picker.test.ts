// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ElementPicker, findFillableTarget, type PickerResult } from "../src/content/picker";

const $ = (sel: string): HTMLElement => {
  const el = document.querySelector<HTMLElement>(sel);
  if (!el) throw new Error(`missing ${sel}`);
  return el;
};

const active: ElementPicker[] = [];

function setup(): { picker: ElementPicker; results: PickerResult[] } {
  const results: PickerResult[] = [];
  const picker = new ElementPicker(document, (r) => results.push(r));
  active.push(picker);
  picker.start();
  return { picker, results };
}

afterEach(() => {
  for (const p of active.splice(0)) p.cancel("test cleanup");
});

const banner = (): Element | null => document.getElementById("__pdf_autofill_picker_banner__");

beforeEach(() => {
  document.body.innerHTML = `
    <form id="f">
      <label for="name">이름</label><input id="name" name="name">
      <div contenteditable="true"><b id="inner">편집</b></div>
      <button type="submit" id="submit">제출</button>
      <p id="text">설명</p>
    </form>`;
});

describe("findFillableTarget", () => {
  it("walks up to the nearest fillable ancestor", () => {
    expect(findFillableTarget($("#inner"))).toBe($("[contenteditable]"));
    expect(findFillableTarget($("#text"))).toBeNull();
    expect(findFillableTarget(null)).toBeNull();
  });

  it("resolves <label for=...> to its control", () => {
    expect(findFillableTarget($('label[for="name"]'))).toBe($("#name"));
  });

  it("resolves a wrapping <label><input></label> (including clicks on inner elements)", () => {
    document.body.insertAdjacentHTML(
      "beforeend",
      `<label id="wrap"><span id="wrapText">전화</span><input id="tel" type="tel"></label>
       <label id="orphan" for="nope">고아 라벨</label>
       <label id="btnLabel">버튼<button id="btn">x</button></label>`,
    );
    expect(findFillableTarget($("#wrap"))).toBe($("#tel"));
    expect(findFillableTarget($("#wrapText"))).toBe($("#tel"));
    expect(findFillableTarget($("#orphan"))).toBeNull();
    expect(findFillableTarget($("#btnLabel"))).toBeNull();
  });
});

describe("ElementPicker with labels", () => {
  it("clicking a <label for> picks the linked input", () => {
    const { results } = setup();
    $('label[for="name"]').click();
    expect(results).toEqual([
      { kind: "picked", selector: "#name", selectorHint: '이름 (input[name="name"])', labelAnchor: "이름" },
    ]);
  });
});

describe("ElementPicker", () => {
  it("shows a banner and highlights hovered input fields in blue", () => {
    const { picker } = setup();
    expect(picker.isActive).toBe(true);
    expect(banner()).not.toBeNull();
    $("#name").dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    expect($("#name").style.outline).toBe("2px solid #2563eb");
    $("#text").dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    expect($("#name").style.outline).toBe("");
  });

  it("returns a unique selector and hint on click, then cleans up", () => {
    const { picker, results } = setup();
    $("#name").dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    $("#name").click();
    expect(results).toEqual([
      { kind: "picked", selector: "#name", selectorHint: '이름 (input[name="name"])', labelAnchor: "이름" },
    ]);
    expect(picker.isActive).toBe(false);
    expect(banner()).toBeNull();
    expect($("#name").style.outline).toBe("");
  });

  it("swallows clicks on non-fillable elements so the page does not react (e.g. submit)", () => {
    const { picker, results } = setup();
    const submit = vi.fn((e: Event) => e.preventDefault());
    $("#f").addEventListener("submit", submit);
    $("#submit").click();
    expect(submit).not.toHaveBeenCalled();
    expect(results).toEqual([]);
    expect(picker.isActive).toBe(true);
  });

  it("cancels with ESC", () => {
    const { picker, results } = setup();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(results).toEqual([{ kind: "cancelled", reason: "ESC 로 취소됨" }]);
    expect(picker.isActive).toBe(false);
    expect(banner()).toBeNull();
  });

  it("blocks Enter/Space so a focused field cannot implicitly submit the form while picking", () => {
    setup();
    const pageKeys = vi.fn();
    $("#name").addEventListener("keydown", pageKeys);
    const enter = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    $("#name").dispatchEvent(enter);
    expect(enter.defaultPrevented).toBe(true);
    expect(pageKeys).not.toHaveBeenCalled();
  });

  it("ignores other keys and repeated start/cancel calls", () => {
    const { picker, results } = setup();
    picker.start();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true }));
    expect(picker.isActive).toBe(true);
    picker.cancel();
    picker.cancel();
    expect(results).toEqual([{ kind: "cancelled", reason: "사용자 취소" }]);
  });

  it("is removed from the page after clicking so later clicks behave normally", () => {
    const { results } = setup();
    $("#name").click();
    $("#name").click();
    expect(results).toHaveLength(1);
  });
});

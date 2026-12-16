// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  captureSnapshot,
  fillFields,
  findOptionIndex,
  highlight,
  injectValue,
  isFillableElement,
  parseBoolean,
  setNativeValue,
  undoSnapshot,
} from "../src/content/injector";
import type { FillItem } from "../src/shared/types";

const $ = <T extends Element = HTMLElement>(sel: string): T => {
  const el = document.querySelector<T>(sel);
  if (!el) throw new Error(`missing ${sel}`);
  return el;
};

function recordEvents(el: Element, types = ["input", "change", "blur", "click"]): string[] {
  const seen: string[] = [];
  for (const type of types) el.addEventListener(type, () => seen.push(type));
  return seen;
}

/**
 * React 의 value tracker 를 재현: 인스턴스 setter 로 넣은 값은 "변경 없음"으로 간주되어
 * input 이벤트 후 state 로 되돌아간다. prototype native setter 로 넣어야만 state 가 바뀐다.
 */
function makeReactControlled(input: HTMLInputElement): { state: () => string } {
  const proto = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!;
  let state = proto.get!.call(input) as string;
  let tracked = state;
  Object.defineProperty(input, "value", {
    configurable: true,
    get() {
      return proto.get!.call(this);
    },
    set(v: string) {
      tracked = String(v);
      proto.set!.call(this, v);
    },
  });
  input.addEventListener("input", () => {
    const real = proto.get!.call(input) as string;
    if (real !== tracked) {
      tracked = real;
      state = real;
    }
    if (proto.get!.call(input) !== state) proto.set!.call(input, state); // re-render
  });
  return { state: () => state };
}

const item = (selector: string, value: string, label = selector): FillItem => ({
  fieldId: `id-${selector}`,
  label,
  selector,
  value,
});

beforeEach(() => {
  document.body.innerHTML = "";
});

afterEach(() => {
  vi.useRealTimers();
});

describe("setNativeValue (프레임워크 호환)", () => {
  it("updates a React-controlled input's state, unlike a plain assignment", () => {
    document.body.innerHTML = `<input id="a"><input id="b">`;
    const plain = $<HTMLInputElement>("#a");
    const reactPlain = makeReactControlled(plain);
    plain.value = "lost";
    plain.dispatchEvent(new Event("input", { bubbles: true }));
    expect(reactPlain.state()).toBe(""); // 일반 대입은 React state 에 반영되지 않음

    const native = $<HTMLInputElement>("#b");
    const reactNative = makeReactControlled(native);
    expect(injectValue(native, "스테인리스 볼트 M8")).toEqual({ ok: true });
    expect(reactNative.state()).toBe("스테인리스 볼트 M8");
    expect(native.value).toBe("스테인리스 볼트 M8");
  });

  it("works for textarea and select prototypes", () => {
    document.body.innerHTML = `<textarea></textarea><select><option value="a">A</option><option value="b">B</option></select>`;
    setNativeValue($<HTMLTextAreaElement>("textarea"), "memo");
    setNativeValue($<HTMLSelectElement>("select"), "b");
    expect($<HTMLTextAreaElement>("textarea").value).toBe("memo");
    expect($<HTMLSelectElement>("select").value).toBe("b");
  });
});

describe("injectValue — input / textarea", () => {
  it("dispatches bubbling input, change and blur events", () => {
    document.body.innerHTML = `<form><input name="x"></form>`;
    const formEvents = recordEvents($("form"), ["input", "change"]);
    const events = recordEvents($("input"));
    injectValue($("input"), "KTR-2026-12345");
    expect(events).toEqual(["input", "change", "blur"]);
    expect(formEvents).toEqual(["input", "change"]);
  });

  it.each([
    ["date", "2026-12-14"],
    ["number", "523.4"],
    ["tel", "02-1234-5678"],
    ["email", "a@b.co"],
    ["search", "q"],
    ["url", "https://example.com"],
  ])("fills type=%s", (type, value) => {
    document.body.innerHTML = `<input type="${type}">`;
    expect(injectValue($("input"), value)).toEqual({ ok: true });
    expect($<HTMLInputElement>("input").value).toBe(value);
  });

  it("converts a Korean-style date for type=date (fallback), and still fails instead of leaving an empty date when unparseable", () => {
    document.body.innerHTML = `<input type="date">`;
    expect(injectValue($("input"), "2026. 12. 14")).toEqual({ ok: true });
    expect($<HTMLInputElement>("input").value).toBe("2026-12-14");
    const outcome = injectValue($("input"), "접수 대기");
    expect(outcome.ok).toBe(false);
  });

  it("refuses disabled and readonly inputs", () => {
    document.body.innerHTML = `<input id="d" disabled><textarea id="r" readonly></textarea>`;
    expect(injectValue($("#d"), "x").ok).toBe(false);
    expect(injectValue($("#r"), "x").ok).toBe(false);
  });

  it("rejects unsupported input types such as submit, button, file and password", () => {
    document.body.innerHTML = `<input type="submit"><input type="button"><input type="file"><input type="password">`;
    for (const el of Array.from(document.querySelectorAll("input"))) {
      expect(isFillableElement(el)).toBe(false);
      expect(injectValue(el, "x").ok).toBe(false);
    }
  });

  it("fills contenteditable hosts and rejects plain elements", () => {
    document.body.innerHTML = `<div contenteditable="true"></div><div id="plain"></div>`;
    const events = recordEvents($("[contenteditable]"));
    expect(injectValue($("[contenteditable]"), "편집 가능")).toEqual({ ok: true });
    expect($("[contenteditable]").textContent).toBe("편집 가능");
    expect(events).toContain("input");
    expect(injectValue($("#plain"), "x").ok).toBe(false);
  });
});

describe("injectValue — select", () => {
  const html = `<select><option value="">--</option><option value="PASS">적합</option><option value="FAIL">부적합</option><option value="na">Not Applicable</option></select>`;

  it("matches option value first, then exact text, then case-insensitive contains", () => {
    document.body.innerHTML = html;
    const select = $<HTMLSelectElement>("select");
    expect(findOptionIndex(select, "FAIL")).toBe(2);
    expect(findOptionIndex(select, "적합")).toBe(1); // "부적합" 보다 정확 일치 우선
    expect(findOptionIndex(select, "applicable")).toBe(3);
    expect(findOptionIndex(select, "")).toBe(0);
    expect(findOptionIndex(select, "보류")).toBe(-1);
  });

  it("selects and dispatches change", () => {
    document.body.innerHTML = html;
    const events = recordEvents($("select"));
    expect(injectValue($("select"), " 적합 ")).toEqual({ ok: true });
    expect($<HTMLSelectElement>("select").value).toBe("PASS");
    expect(events).toContain("change");
  });

  it("fails without changing the value when nothing matches", () => {
    document.body.innerHTML = html;
    const outcome = injectValue($("select"), "보류");
    expect(outcome).toEqual({ ok: false, reason: '일치하는 선택지 없음: "보류"' });
    expect($<HTMLSelectElement>("select").selectedIndex).toBe(0);
  });

  it("refuses disabled selects", () => {
    document.body.innerHTML = html.replace("<select>", "<select disabled>");
    expect(injectValue($("select"), "적합").ok).toBe(false);
  });
});

describe("injectValue — checkbox / radio", () => {
  it.each([
    ["예", true],
    ["해당", true],
    ["YES", true],
    ["1", true],
    ["아니오", false],
    ["해당없음", false],
    ["0", false],
    ["모름", null],
  ])("parseBoolean(%s) = %s", (input, expected) => {
    expect(parseBoolean(input)).toBe(expected);
  });

  it("toggles a checkbox via click so frameworks receive onChange", () => {
    document.body.innerHTML = `<input type="checkbox">`;
    const events = recordEvents($("input"));
    expect(injectValue($("input"), "해당")).toEqual({ ok: true });
    expect($<HTMLInputElement>("input").checked).toBe(true);
    expect(events).toContain("click");
    expect(events).toContain("change");
    expect(injectValue($("input"), "예")).toEqual({ ok: true }); // 이미 체크됨 → 그대로
    expect($<HTMLInputElement>("input").checked).toBe(true);
  });

  it("fails for uninterpretable or disabled checkboxes", () => {
    document.body.innerHTML = `<input id="a" type="checkbox"><input id="b" type="checkbox" disabled>`;
    expect(injectValue($("#a"), "모름").ok).toBe(false);
    expect(injectValue($("#b"), "예").ok).toBe(false);
  });

  it("selects the radio in the group matching value or label text", () => {
    document.body.innerHTML = `
      <form>
        <input type="radio" name="v" value="PASS" id="p"><label for="p">적합</label>
        <input type="radio" name="v" value="FAIL" id="f"><label for="f">부적합</label>
      </form>`;
    expect(injectValue($("#p"), "부적합")).toEqual({ ok: true });
    expect($<HTMLInputElement>("#f").checked).toBe(true);
    expect(injectValue($("#p"), "PASS")).toEqual({ ok: true });
    expect($<HTMLInputElement>("#p").checked).toBe(true);
    expect(injectValue($("#p"), "보류").ok).toBe(false);
  });

  it("checks a standalone radio for a truthy value", () => {
    document.body.innerHTML = `<input type="radio" id="solo">`;
    expect(injectValue($("#solo"), "예")).toEqual({ ok: true });
    expect($<HTMLInputElement>("#solo").checked).toBe(true);
  });
});

describe("fillFields (일괄 주입 + 결과 집계)", () => {
  it("fills what it can and reports missing selectors and failures", () => {
    document.body.innerHTML = `<input id="ok"><select id="sel"><option value="a">A</option></select><button id="btn">저장</button>`;
    const { result, snapshot } = fillFields(document, [
      item("#ok", "값", "정상"),
      item("#nope", "x", "없는 칸"),
      item("#sel", "zzz", "선택 실패"),
      item("#btn", "x", "버튼"),
      item("input[", "x", "잘못된 selector"),
    ]);
    expect(result.filledCount).toBe(1);
    expect(result.canUndo).toBe(true);
    expect(snapshot).toHaveLength(1);
    expect(result.missingSelectors.map((m) => m.label)).toEqual(["없는 칸", "잘못된 selector"]);
    expect(result.failedFields.map((f) => f.label)).toEqual(["선택 실패", "버튼"]);
  });

  it("never submits the form or clicks submit buttons (INV-2)", () => {
    document.body.innerHTML = `<form><input id="a"><input type="checkbox" id="c"><button type="submit">제출</button></form>`;
    const submit = vi.fn((e: Event) => e.preventDefault());
    $("form").addEventListener("submit", submit);
    const buttonClick = vi.fn();
    $("button").addEventListener("click", buttonClick);
    fillFields(document, [item("#a", "x"), item("#c", "예"), item("button", "x")]);
    expect(submit).not.toHaveBeenCalled();
    expect(buttonClick).not.toHaveBeenCalled();
  });

  it("reverts a field whose injection failed (no partial change)", () => {
    document.body.innerHTML = `<input id="d" type="date" value="2025-01-01">`;
    const { result } = fillFields(document, [item("#d", "not a date")]);
    expect(result.failedFields).toHaveLength(1);
    expect($<HTMLInputElement>("#d").value).toBe("2025-01-01");
  });

  it("returns canUndo=false when nothing was filled", () => {
    expect(fillFields(document, [item("#none", "x")]).result.canUndo).toBe(false);
  });
});

describe("highlight & dark-mode safety", () => {
  it("by default injects text cleanly without modifying backgroundColor or outline (dark-mode safe)", () => {
    document.body.innerHTML = `<input style="background-color: rgb(18, 18, 18); color: rgb(255, 255, 255); outline: 1px solid gray">`;
    const el = $("input") as HTMLInputElement;
    fillFields(document, [item("input", "어두운 배경 값")]);
    expect(el.value).toBe("어두운 배경 값");
    expect(el.style.backgroundColor).toBe("rgb(18, 18, 18)");
    expect(el.style.outline).toBe("1px solid gray");
  });

  it("optional highlight applies only outline (never backgroundColor) and restores after timeout", () => {
    vi.useFakeTimers();
    document.body.innerHTML = `<input style="background-color: rgb(20, 20, 20); outline: 1px dashed red">`;
    const el = $("input");
    fillFields(document, [item("input", "x")], 3000);
    expect(el.style.outline).toBe("2px solid #22c55e");
    expect(el.style.backgroundColor).toBe("rgb(20, 20, 20)");
    vi.advanceTimersByTime(3000);
    expect(el.style.outline).toBe("1px dashed red");
    expect(el.style.backgroundColor).toBe("rgb(20, 20, 20)");
  });

  it("does not record an active highlight as the original style when filling again within 3s (undo regression)", () => {
    vi.useFakeTimers();
    document.body.innerHTML = `<input id="a" style="outline: 1px dashed red">`;
    fillFields(document, [item("#a", "first")], 3000);
    vi.advanceTimersByTime(1000);
    const second = fillFields(document, [item("#a", "second")], 3000);
    expect(second.snapshot[0]?.outline).toBe("1px dashed red");
    vi.advanceTimersByTime(5000);
    expect($("#a").style.outline).toBe("1px dashed red");
    undoSnapshot(second.snapshot);
    expect($<HTMLInputElement>("#a").value).toBe("first");
    expect($("#a").style.outline).toBe("1px dashed red");
    expect($("#a").style.backgroundColor).toBe("");
  });

  it("undo during an active highlight cancels it so the timer cannot re-apply styles", () => {
    vi.useFakeTimers();
    document.body.innerHTML = `<input id="a">`;
    const { snapshot } = fillFields(document, [item("#a", "x")], 3000);
    undoSnapshot(snapshot);
    expect($("#a").style.outline).toBe("");
    vi.advanceTimersByTime(3000);
    expect($("#a").style.outline).toBe("");
  });

  it("clears immediately when the user clicks or types into the field", () => {
    vi.useFakeTimers();
    document.body.innerHTML = `<input id="a"><input id="b">`;
    const a = captureSnapshot($("#a"));
    const b = captureSnapshot($("#b"));
    highlight(a);
    highlight(b);
    $("#a").dispatchEvent(new Event("mousedown"));
    $("#b").dispatchEvent(new Event("keydown"));
    expect($("#a").style.outline).toBe("");
    expect($("#b").style.outline).toBe("");
  });
});

describe("undoSnapshot (INV-3)", () => {
  it("restores every element type to its previous value and fires events", () => {
    vi.useFakeTimers();
    document.body.innerHTML = `
      <form>
        <input id="t" value="원래값">
        <input id="react">
        <textarea id="ta">메모</textarea>
        <select id="s"><option value="">--</option><option value="PASS">적합</option></select>
        <input id="c" type="checkbox">
        <input type="radio" name="r" value="A" id="ra" checked><input type="radio" name="r" value="B" id="rb">
        <div id="ce" contenteditable="true">편집</div>
      </form>`;
    const react = makeReactControlled($<HTMLInputElement>("#react"));
    const { snapshot } = fillFields(document, [
      item("#t", "새값"),
      item("#react", "리액트"),
      item("#ta", "새 메모"),
      item("#s", "적합"),
      item("#c", "예"),
      item("#ra", "B"),
      item("#ce", "바뀜"),
    ]);
    expect(snapshot).toHaveLength(7);
    expect(react.state()).toBe("리액트");
    expect($<HTMLInputElement>("#rb").checked).toBe(true);

    const events = recordEvents($("#t"), ["input", "change"]);
    expect(undoSnapshot(snapshot)).toBe(7);

    expect($<HTMLInputElement>("#t").value).toBe("원래값");
    expect(react.state()).toBe("");
    expect($<HTMLTextAreaElement>("#ta").value).toBe("메모");
    expect($<HTMLSelectElement>("#s").selectedIndex).toBe(0);
    expect($<HTMLInputElement>("#c").checked).toBe(false);
    expect($<HTMLInputElement>("#ra").checked).toBe(true);
    expect($<HTMLInputElement>("#rb").checked).toBe(false);
    expect($("#ce").textContent).toBe("편집");
    expect(events).toEqual(["input", "change"]);
    expect($("#t").style.outline).toBe("");
  });

  it("unchecks a radio group that originally had no selection", () => {
    document.body.innerHTML = `<input type="radio" name="g" value="A" id="a"><input type="radio" name="g" value="B" id="b">`;
    const { snapshot } = fillFields(document, [item("#a", "B")]);
    expect($<HTMLInputElement>("#b").checked).toBe(true);
    undoSnapshot(snapshot);
    expect($<HTMLInputElement>("#a").checked).toBe(false);
    expect($<HTMLInputElement>("#b").checked).toBe(false);
  });

  it("skips elements removed from the DOM", () => {
    document.body.innerHTML = `<input id="gone">`;
    const { snapshot } = fillFields(document, [item("#gone", "x")]);
    $("#gone").remove();
    expect(undoSnapshot(snapshot)).toBe(0);
  });
});

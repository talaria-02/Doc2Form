// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { fillFields, injectValue, undoSnapshot } from "../src/content/injector";
import { ElementPicker, type PickerResult } from "../src/content/picker";
import { extractLabelAnchor, findByLabelAnchor, querySelectorAllDeep, querySelectorDeep } from "../src/core/selector";
import { isFillItem, isPanelEvent } from "../src/shared/messages";
import { importTemplatesJson, exportTemplatesJson } from "../src/shared/storage";
import type { AutofillTemplate, FillItem } from "../src/shared/types";
import { fillAcrossFrames, resolveFrameIdsWithTimeout } from "../src/sidepanel/tab_bridge";

beforeEach(() => {
  document.body.innerHTML = "";
});

describe("Slice A — Open Shadow DOM 피커 & 주입", () => {
  it("Open Shadow DOM 내부 input 을 composedPath 로 픽하고 labelAnchor 와 함께 주입·Undo 한다", () => {
    const host = document.createElement("div");
    host.id = "widget";
    document.body.appendChild(host);
    const shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = `<label for="sReport">성적서 번호 *</label><input id="sReport" name="sReport" type="text" />`;
    const innerInput = shadow.getElementById("sReport") as HTMLInputElement;

    const results: PickerResult[] = [];
    const picker = new ElementPicker(document, (r) => results.push(r));
    picker.start();

    innerInput.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true, cancelable: true }));
    expect(results).toEqual([
      {
        kind: "picked",
        selector: "#sReport",
        selectorHint: '성적서 번호 * (input[name="sReport"])',
        labelAnchor: "성적서 번호",
      },
    ]);

    expect(querySelectorDeep(document, "#sReport")).toBe(innerInput);
    expect(querySelectorAllDeep(document, "input")).toContain(innerInput);

    const { result, snapshot } = fillFields(document, [
      { fieldId: "f1", label: "성적서 번호", selector: "#sReport", labelAnchor: "성적서 번호", value: "KTR-2026-99999" },
    ]);
    expect(result.filledCount).toBe(1);
    expect(innerInput.value).toBe("KTR-2026-99999");

    expect(undoSnapshot(snapshot)).toBe(1);
    expect(innerInput.value).toBe("");
  });

  it("중첩 Shadow DOM 내부 요소도 탐색해 주입한다", () => {
    const outer = document.createElement("div");
    document.body.appendChild(outer);
    const outerShadow = outer.attachShadow({ mode: "open" });
    const innerHost = document.createElement("div");
    outerShadow.appendChild(innerHost);
    const innerShadow = innerHost.attachShadow({ mode: "open" });
    innerShadow.innerHTML = `<input id="deepField" />`;
    const deep = innerShadow.getElementById("deepField") as HTMLInputElement;

    const { result } = fillFields(document, [
      { fieldId: "f1", label: "깊은칸", selector: "#deepField", value: "중첩성공" },
    ]);
    expect(result.filledCount).toBe(1);
    expect(deep.value).toBe("중첩성공");
  });
});

describe("Slice A — labelAnchor 자동 복구 (selector 깨짐 방어)", () => {
  it("기존 CSS selector 가 깨졌어도 labelAnchor 가 유일하게 일치하면 자동 복구해 주입한다", () => {
    document.body.innerHTML = `
      <form>
        <label for="new_generated_id">접수일자 :</label>
        <input id="new_generated_id" type="date" />
      </form>`;

    const { result } = fillFields(document, [
      {
        fieldId: "f-date",
        label: "접수일자",
        selector: "#old_removed_id",
        labelAnchor: "접수일자",
        value: "2026년 12월 14일",
      },
    ]);
    expect(result.filledCount).toBe(1);
    expect(result.missingSelectors).toHaveLength(0);
    expect((document.getElementById("new_generated_id") as HTMLInputElement).value).toBe("2026-12-14");
  });

  it("동일한 라벨을 가진 칸이 2개 이상이면 오입력 방지를 위해 복구하지 않고 missing 으로 보고한다", () => {
    document.body.innerHTML = `
      <form>
        <label for="note1">비고</label><input id="note1" />
        <label for="note2">비고</label><input id="note2" />
      </form>`;

    expect(findByLabelAnchor(document, "비고", () => true)).toBeNull();
    const { result } = fillFields(document, [
      { fieldId: "f-note", label: "비고", selector: "#missing", labelAnchor: "비고", value: "메모" },
    ]);
    expect(result.filledCount).toBe(0);
    expect(result.missingSelectors).toHaveLength(1);
    expect((document.getElementById("note1") as HTMLInputElement).value).toBe("");
    expect((document.getElementById("note2") as HTMLInputElement).value).toBe("");
  });

  it("wrapping <label> 안의 <select> 옵션 텍스트는 제외하고 순수 라벨만 추출한다", () => {
    document.body.innerHTML = `<label>판정 * <select id="v"><option value="PASS">적합</option><option value="FAIL">부적합</option></select></label>`;
    expect(extractLabelAnchor(document.getElementById("v")!)).toBe("판정");
  });

  it("aria-label 과 placeholder 도 labelAnchor 후보로 추출한다", () => {
    document.body.innerHTML = `
      <input id="a" aria-label="의뢰인명" />
      <input id="b" placeholder="연락처 입력" />`;
    expect(extractLabelAnchor(document.getElementById("a")!)).toBe("의뢰인명");
    expect(extractLabelAnchor(document.getElementById("b")!)).toBe("연락처 입력");
  });
});

describe("Slice A — focus/blur 이벤트 순서 & SPA Undo 가드", () => {
  it("텍스트 입력 시 focus → focusin → input(InputEvent) → change → blur → focusout 순으로 발송한다", () => {
    document.body.innerHTML = `<form><input id="t" type="text" /></form>`;
    const input = document.getElementById("t") as HTMLInputElement;
    const seen: string[] = [];
    for (const type of ["focus", "focusin", "input", "change", "blur", "focusout"]) {
      input.addEventListener(type, () => seen.push(type));
    }
    expect(injectValue(input, "테스트")).toEqual({ ok: true });
    expect(seen).toEqual(["focus", "focusin", "input", "change", "blur", "focusout"]);
  });

  it("SPA 화면 전환으로 일부 요소가 DOM 에서 분리되어도 Undo 가 예외 없이 남은 요소만 복원한다", () => {
    document.body.innerHTML = `<input id="keep" value="원본1" /><input id="detach" value="원본2" />`;
    const keep = document.getElementById("keep") as HTMLInputElement;
    const detach = document.getElementById("detach") as HTMLInputElement;

    const { snapshot } = fillFields(document, [
      { fieldId: "f1", label: "유지", selector: "#keep", value: "변경1" },
      { fieldId: "f2", label: "제거", selector: "#detach", value: "변경2" },
    ]);
    detach.remove();

    expect(undoSnapshot(snapshot)).toBe(1);
    expect(keep.value).toBe("원본1");
  });
});

describe("Slice A — 다중 프레임(iframe) 집계 & 직렬화", () => {
  it("fillAcrossFrames 는 앞 프레임에서 못 찾은 항목만 하위 iframe 으로 전달하고 결과를 합산한다", async () => {
    const items: FillItem[] = [
      { fieldId: "f1", label: "상단필드", selector: "#topField", value: "A" },
      { fieldId: "f2", label: "iframe필드", selector: "#iframeField", value: "B" },
      { fieldId: "f3", label: "없는필드", selector: "#nowhere", value: "C" },
    ];
    const calls: { frameId: number; fieldIds: string[] }[] = [];

    const merged = await fillAcrossFrames(items, [0, 101, 202], async (frameId, remaining) => {
      calls.push({ frameId, fieldIds: remaining.map((r) => r.fieldId) });
      if (frameId === 0) {
        return {
          filledCount: 1,
          missingSelectors: remaining.slice(1).map((r) => ({ fieldId: r.fieldId, label: r.label, selector: r.selector })),
          failedFields: [],
          canUndo: true,
        };
      }
      if (frameId === 101) {
        throw new Error("cross-origin frame unreachable");
      }
      return {
        filledCount: 1,
        missingSelectors: [{ fieldId: "f3", label: "없는필드", selector: "#nowhere" }],
        failedFields: [],
        canUndo: true,
      };
    });

    expect(calls).toEqual([
      { frameId: 0, fieldIds: ["f1", "f2", "f3"] },
      { frameId: 101, fieldIds: ["f2", "f3"] },
      { frameId: 202, fieldIds: ["f2", "f3"] },
    ]);
    expect(merged.filledCount).toBe(2);
    expect(merged.canUndo).toBe(true);
    expect(merged.missingSelectors.map((m) => m.fieldId)).toEqual(["f3"]);
  });

  it("labelAnchor 가 메시지 타입 가드와 템플릿 JSON 저장/불러오기에서 유실되지 않는다", () => {
    expect(isFillItem({ fieldId: "1", label: "L", selector: "#x", labelAnchor: "성적서 번호", value: "V" })).toBe(true);
    expect(
      isPanelEvent({
        type: "PICKER_RESULT",
        fieldId: "1",
        selector: "#x",
        selectorHint: "성적서 번호 (input)",
        labelAnchor: "성적서 번호",
      }),
    ).toBe(true);

    const tpl: AutofillTemplate = {
      id: "t1",
      name: "테스트",
      urlPattern: "test-form.html",
      createdAt: "2026-12-14T00:00:00Z",
      updatedAt: "2026-12-14T00:00:00Z",
      fields: [
        {
          id: "f1",
          label: "성적서 번호",
          page: 1,
          rect: { x: 0, y: 0, w: 1, h: 1 },
          selector: "#reportNo",
          labelAnchor: "성적서 번호",
          transform: "trim",
        },
      ],
    };
    const { templates } = importTemplatesJson(exportTemplatesJson([tpl]));
    expect(templates[0]?.fields[0]?.labelAnchor).toBe("성적서 번호");
  });

  it("lazy iframe 때문에 allFrames 주입이 무한 대기해도 타임아웃 후 메인 프레임(0)으로 즉시 복귀한다", async () => {
    let topInjected = false;
    const neverResolvingAllFrames = (): Promise<number[]> => new Promise<number[]>(() => undefined);
    const frameIds = await resolveFrameIdsWithTimeout(
      async () => {
        topInjected = true;
      },
      neverResolvingAllFrames,
      20,
    );
    expect(topInjected).toBe(true);
    expect(frameIds).toEqual([0]);
  });
});

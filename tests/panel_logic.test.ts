import { describe, expect, it } from "vitest";
import { computeSteps, resolvePickerEvent } from "../src/sidepanel/panel_logic";
import type { FieldMapping } from "../src/shared/types";

const f = (id: string, selector?: string): FieldMapping => ({
  id,
  label: id,
  page: 1,
  rect: { x: 0, y: 0, w: 0.1, h: 0.1 },
  transform: "trim",
  selector: selector ?? null,
});

describe("computeSteps", () => {
  it("처음에는 1단계(PDF 올리기)가 현재 단계", () => {
    const steps = computeSteps({ pdfLoaded: false, fields: [], filled: false });
    expect(steps.map((s) => s.state)).toEqual(["current", "todo", "todo"]);
    expect(steps.map((s) => s.key)).toEqual(["pdf", "crop", "link"]);
  });

  it("2단계 흐름: 문서 → 영역 선택 → 웹 칸 클릭(=즉시 입력)", () => {
    expect(computeSteps({ pdfLoaded: true, fields: [], filled: false }).map((s) => s.state)).toEqual(["done", "current", "todo"]);
    const partial = computeSteps({ pdfLoaded: true, fields: [f("a", "#a"), f("b")], filled: true });
    expect(partial.map((s) => s.state)).toEqual(["done", "done", "current"]);
    expect(partial[2]!.hint).toContain("한 번 클릭하면 연결과 동시에 값이 입력");
    expect(computeSteps({ pdfLoaded: true, fields: [f("a", "#a")], filled: true }).every((s) => s.state === "done")).toBe(true);
  });

  it("모두 연결된 템플릿에 새 문서를 올리면 원클릭 일괄 입력을 안내", () => {
    const steps = computeSteps({ pdfLoaded: true, fields: [f("a", "#a")], filled: false });
    expect(steps.map((s) => s.state)).toEqual(["done", "done", "current"]);
    expect(steps[2]!.hint).toContain("원클릭 자동 입력(Alt+Shift+F)");
  });

  it("템플릿만 불러오고 PDF가 없으면 1단계로 안내", () => {
    const steps = computeSteps({ pdfLoaded: false, fields: [f("a", "#a")], filled: false });
    expect(steps[0]!.state).toBe("current");
  });
});

describe("resolvePickerEvent", () => {
  const ctx = { pickingFieldId: "a", pickerTabId: 7 };

  it("같은 탭·같은 필드의 결과를 연결로 해석", () => {
    expect(resolvePickerEvent({ type: "PICKER_RESULT", fieldId: "a", selector: "#x", selectorHint: "X" }, 7, ctx)).toEqual({
      kind: "linked",
      fieldId: "a",
      selector: "#x",
      selectorHint: "X",
    });
  });

  it("취소 이벤트를 해석", () => {
    expect(resolvePickerEvent({ type: "PICKER_CANCELLED", fieldId: "a", reason: "ESC" }, 7, ctx)).toEqual({ kind: "cancelled", reason: "ESC" });
  });

  it("다른 탭이나 다른 필드의 늦은 결과는 무시", () => {
    expect(resolvePickerEvent({ type: "PICKER_RESULT", fieldId: "a", selector: "#x", selectorHint: "X" }, 8, ctx).kind).toBe("ignore");
    expect(resolvePickerEvent({ type: "PICKER_RESULT", fieldId: "b", selector: "#x", selectorHint: "X" }, 7, ctx).kind).toBe("ignore");
    expect(resolvePickerEvent({ type: "PICKER_RESULT", fieldId: "a", selector: "#x", selectorHint: "X" }, 7, { pickingFieldId: null, pickerTabId: null }).kind).toBe("ignore");
  });
});

// @vitest-environment jsdom
/**
 * 구조화 문서 필드(docTarget)와 기존 PDF 필드의 공존:
 * 미리보기 출처 분기, 템플릿 저장/불러오기 하위 호환, 문서 뷰 클릭·배지·줌, 필드 목록 위치 배지.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildDocx } from "../scripts/doc_fixtures.mjs";
import { parseDocx } from "../src/core/xml_doc";
import { docSource, fillPlanFrom, pdfSource, previewFrom } from "../src/core/preview";
import {
  createDocField,
  createField,
  exportTemplatesJson,
  importTemplatesJson,
  isDocTarget,
  isFieldMapping,
  loadTemplates,
  saveTemplates,
} from "../src/shared/storage";
import type { DocTarget, FieldMapping } from "../src/shared/types";
import { DocView } from "../src/sidepanel/doc_view";
import { FieldListView } from "../src/sidepanel/field_list";

const doc = parseDocx(buildDocx());
const cell = (rowIndex: number): DocTarget => ({ kind: "cell", tableIndex: 0, rowIndex, colIndex: 1 });
const docField = (id: string, target: DocTarget, extra: Partial<FieldMapping> = {}): FieldMapping => ({
  ...createDocField({ id, label: id, docTarget: target }),
  ...extra,
});
const pdfField = createField({ id: "pdf", label: "PDF", page: 1, rect: { x: 0.1, y: 0.1, w: 0.2, h: 0.05 } });

describe("preview: 출처별 분기", () => {
  it("문서 출처: 셀 값 + 전처리, 범위 밖 위치, PDF 필드는 형식 불일치", () => {
    const source = docSource(doc);
    expect(previewFrom(docField("date", cell(1), { transform: "date_iso", selector: "#d" }), source)).toMatchObject({
      extractedText: "2026-12-14",
      status: "ready",
    });
    expect(previewFrom(docField("far", cell(40)), source).status).toBe("page_out_of_range");
    expect(previewFrom(pdfField, source).status).toBe("source_mismatch");
    expect(previewFrom(docField("title", { kind: "block", blockIndex: 0 }), source)).toMatchObject({ status: "no_selector" });
  });

  it("PDF 출처에서는 문서 필드가 형식 불일치로 건너뛰어진다", () => {
    const plan = fillPlanFrom([docField("d", cell(0), { selector: "#a" })], pdfSource(1, () => []));
    expect(plan.items).toEqual([]);
    expect(plan.skipped[0]?.status).toBe("source_mismatch");
  });

  it("여러 줄 셀은 trim 으로 한 줄 값이 된다", () => {
    expect(previewFrom(docField("r", cell(8), { selector: "#r" }), docSource(doc)).extractedText).toBe(
      "KS B 0802 시험방법에 따름. 시료는 의뢰인 제공품임.",
    );
  });
});

describe("storage: docTarget 저장 + 기존 PDF 템플릿 100% 하위 호환", () => {
  it("createDocField 는 유효한 자리표시 page/rect 와 docTarget 을 가진다", () => {
    const field = docField("a", cell(2));
    expect(isFieldMapping(field)).toBe(true);
    expect(field).toMatchObject({ page: 1, rect: { x: 0, y: 0, w: 1, h: 1 }, transform: "trim", selector: null });
  });

  it("isDocTarget 검증", () => {
    expect(isDocTarget(cell(0))).toBe(true);
    expect(isDocTarget({ kind: "block", blockIndex: 3 })).toBe(true);
    expect(isDocTarget({ kind: "cell", tableIndex: -1, rowIndex: 0, colIndex: 0 })).toBe(false);
    expect(isDocTarget({ kind: "cell", tableIndex: 0, rowIndex: 0.5, colIndex: 0 })).toBe(false);
    expect(isDocTarget({ kind: "block" })).toBe(false);
    expect(isDocTarget({ kind: "page" })).toBe(false);
    expect(isDocTarget(null)).toBe(false);
    expect(isFieldMapping({ ...pdfField, docTarget: { kind: "nope" } })).toBe(false);
  });

  it("내보내기→불러오기 왕복에서 docTarget 을 보존하고 잡다한 속성은 버린다", () => {
    const json = exportTemplatesJson([
      {
        id: "t",
        name: "t",
        urlPattern: "",
        createdAt: "c",
        updatedAt: "u",
        fields: [pdfField, { ...docField("d", cell(3)), docTarget: { ...cell(3), extra: 1 } as unknown as DocTarget }],
      },
    ]);
    const { templates, rejected } = importTemplatesJson(json);
    expect(rejected).toBe(0);
    expect(templates[0]!.fields[0]).not.toHaveProperty("docTarget");
    expect(templates[0]!.fields[1]!.docTarget).toEqual(cell(3));
  });

  it("기존 PDF 데모 템플릿(docTarget 없음)은 그대로 불러와진다", async () => {
    const json = readFileSync(join(import.meta.dirname, "..", "demo", "sample-template.json"), "utf8");
    const { templates, rejected } = importTemplatesJson(json);
    expect(rejected).toBe(0);
    expect(templates[0]!.fields).toHaveLength(9);
    expect(templates[0]!.fields.every((f) => f.docTarget === undefined)).toBe(true);
    const store: Record<string, unknown> = {};
    const area = { get: async (k: string) => ({ [k]: store[k] }), set: async (items: Record<string, unknown>) => void Object.assign(store, items) };
    await saveTemplates(area, templates);
    expect(await loadTemplates(area)).toEqual(templates);
  });
});

describe("DocView", () => {
  let host: HTMLElement;
  let clicks: DocTarget[];
  let zoom: number;
  let view: DocView;

  beforeEach(() => {
    document.body.innerHTML = `<div id="host"></div>`;
    host = document.getElementById("host")!;
    clicks = [];
    zoom = 1;
    view = new DocView(host, (t) => clicks.push(t), { getZoom: () => zoom, setZoom: (z) => (zoom = z) });
    view.render(doc);
  });

  const td = (row: number, col: number): HTMLElement => host.querySelector<HTMLElement>(`[data-key="c:0:${row}:${col}"]`)!;

  it("문단과 표(행·열 셀)를 텍스트로 렌더링한다 (HTML 해석 없음)", () => {
    expect(host.querySelectorAll("table.doc-table")).toHaveLength(1);
    expect(host.querySelectorAll("table.doc-table tr")).toHaveLength(9);
    expect(td(0, 1).textContent).toBe("KTR-2026-12345");
    expect(host.querySelector('[data-key="b:0"]')?.textContent).toContain("시험성적서");
    const evil = parseDocx(buildDocx([["<img src=x onerror=alert(1)>", "<b>x</b>"]]));
    view.render(evil);
    expect(host.querySelector("img")).toBeNull();
    expect(host.querySelector("b")).toBeNull();
  });

  it("셀·문단 클릭과 Enter 키로 DocTarget 을 알린다", () => {
    td(1, 1).click();
    host.querySelector<HTMLElement>('[data-key="b:0"]')!.click();
    td(2, 1).dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(clicks).toEqual([cell(1), { kind: "block", blockIndex: 0 }, cell(2)]);
  });

  it("매핑 배지와 선택 강조를 갱신·제거한다", () => {
    view.setMarks([
      { id: "a", index: 1, label: "접수일자", target: cell(1), highlighted: true },
      { id: "b", index: 2, label: "missing", target: cell(50), highlighted: false },
    ]);
    expect(td(1, 1).classList.contains("doc-active")).toBe(true);
    expect(td(1, 1).querySelector(".doc-badge")?.textContent).toBe("1");
    view.setMarks([]);
    expect(td(1, 1).classList.contains("doc-mapped")).toBe(false);
    expect(td(1, 1).querySelector(".doc-badge")).toBeNull();
  });

  it("Ctrl+휠·Ctrl+드래그 줌, 줌 제스처 중 클릭은 필드를 추가하지 않는다", () => {
    const wheel = new WheelEvent("wheel", { deltaY: -100, ctrlKey: true, cancelable: true, bubbles: true });
    td(0, 0).dispatchEvent(wheel);
    expect(wheel.defaultPrevented).toBe(true);
    expect(zoom).toBeGreaterThan(1);
    view.setZoom(2);
    expect(host.querySelector<HTMLElement>(".doc-page")!.style.fontSize).toBe("25px");
    const before = zoom;
    const Ctor = (globalThis.PointerEvent ?? MouseEvent) as typeof MouseEvent;
    const pe = (type: string, x: number, y: number): MouseEvent => {
      const e = new Ctor(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, ctrlKey: true });
      Object.defineProperty(e, "pointerId", { value: 1 });
      return e;
    };
    td(0, 0).dispatchEvent(pe("pointerdown", 10, 10));
    host.dispatchEvent(pe("pointermove", 80, 10));
    host.dispatchEvent(pe("pointerup", 80, 10));
    td(0, 0).dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true }));
    expect(zoom).toBeGreaterThan(before);
    expect(clicks).toEqual([]);
  });

  it("reveal 은 해당 셀로 스크롤, clear 는 비운다", () => {
    const spy = vi.fn();
    td(3, 1).scrollIntoView = spy;
    view.reveal(cell(3));
    expect(spy).toHaveBeenCalled();
    view.clear();
    expect(host.querySelector("[data-key]")).toBeNull();
  });
});

describe("FieldListView: 문서 위치 배지", () => {
  it("docTarget 필드는 '표1 2행 2열', PDF 필드는 'p.1' 배지", () => {
    document.body.innerHTML = `<ol id="list"></ol>`;
    const noop = (): void => undefined;
    const list = new FieldListView(document.getElementById("list")!, {
      onLabelChange: noop,
      onTransformChange: noop,
      onPick: noop,
      onDelete: noop,
      onFocus: noop,
    });
    const field = docField("d", cell(1));
    list.render({
      fields: [field, pdfField],
      previews: new Map([[field.id, previewFrom(field, docSource(doc))]]),
      pdfLoaded: true,
      pickingFieldId: null,
      focusedFieldId: null,
    });
    const badges = [...document.querySelectorAll(".page-badge")].map((b) => b.textContent);
    expect(badges).toEqual(["표1 2행 2열", "p.1"]);
  });
});

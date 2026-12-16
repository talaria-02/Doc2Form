/**
 * E2E (자동): 데모 템플릿 없이 "수동으로" 추가한 필드(전처리 기본값 'trim')를
 * 접수일자(date) · 시험결과(number) · 연락처(tel) 칸에 연결해 sample.pdf 값으로 자동 입력한다.
 *
 *  (a) 피커 경로: PICKER_RESULT 의 suggestedTransform 이 연결 시 자동 적용된다 (date_iso / digits_only)
 *  (b) 안전망 경로: 전처리를 'trim' 그대로 두어도 주입기의 date/number fallback 이 형식에 맞춰 채운다
 * 실제 PDF.js 추출 + 실제 demo/test-form.html (스크립트 실행) 사용.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { JSDOM } from "jsdom";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fillFields, undoSnapshot } from "../src/content/injector";
import { suggestTransform } from "../src/content/picker";
import type { PositionedTextItem } from "../src/core/pdf_extract";
import { readPageTextLayer } from "../src/core/pdf_page";
import { buildFillPlan } from "../src/core/preview";
import { buildSelector, describeElement } from "../src/core/selector";
import { isPanelEvent, type PickerEvent } from "../src/shared/messages";
import { addField, createField, createTemplate, updateField } from "../src/shared/storage";
import type { AutofillTemplate, NormalizedRect } from "../src/shared/types";
import { resolveLinkedTransform, resolvePickerEvent } from "../src/sidepanel/panel_logic";

const demoDir = join(import.meta.dirname, "..", "demo");
const layout = JSON.parse(readFileSync(join(demoDir, "sample_layout.json"), "utf8")) as {
  fields: { key: string; page: number; rect: NormalizedRect }[];
};

/** 수동 매핑 대상: PDF 레이아웃 키 → 웹 폼 칸 */
const TARGETS = [
  { key: "receivedDate", selector: "#receivedDate" },
  { key: "resultValue", selector: "#resultValue" },
  { key: "phone", selector: 'input[name="phone"]' },
] as const;

let pages: Map<number, PositionedTextItem[]>;
let pageCount = 0;

beforeAll(async () => {
  const task = getDocument({ data: new Uint8Array(readFileSync(join(demoDir, "sample.pdf"))), verbosity: 0 });
  const doc = await task.promise;
  pageCount = doc.numPages;
  pages = new Map();
  for (let p = 1; p <= doc.numPages; p++) pages.set(p, (await readPageTextLayer(await doc.getPage(p))).items);
  await task.destroy();
});

const forms: JSDOM[] = [];
afterAll(() => forms.forEach((dom) => dom.window.close()));

function openForm(): Document {
  const dom = new JSDOM(readFileSync(join(demoDir, "test-form.html"), "utf8"), { runScripts: "dangerously" });
  forms.push(dom);
  return dom.window.document;
}

/** 사용자가 PDF 영역을 드래그해 만든 필드 (전처리 기본값 trim, 웹 칸 미연결) */
function manualTemplate(): AutofillTemplate {
  return TARGETS.reduce((template, { key }, i) => {
    const spec = layout.fields.find((f) => f.key === key);
    if (!spec) throw new Error(`layout key 없음: ${key}`);
    return addField(template, createField({ id: key, label: `필드 ${i + 1}`, page: spec.page, rect: spec.rect }), "t");
  }, createTemplate("수동", "t", "manual"));
}

/** 피커 클릭 → content script 가 보내는 PICKER_RESULT → Side Panel 연결 처리 (실제 함수 경로) */
function linkViaPicker(template: AutofillTemplate, form: Document, applySuggestion: boolean): AutofillTemplate {
  return TARGETS.reduce((current, { key, selector }) => {
    const el = form.querySelector(selector)!;
    const suggested = suggestTransform(el);
    const event: PickerEvent = {
      type: "PICKER_RESULT",
      fieldId: key,
      selector: buildSelector(el, form)!,
      selectorHint: describeElement(el),
      ...(applySuggestion && suggested ? { suggestedTransform: suggested } : {}),
    };
    expect(isPanelEvent(JSON.parse(JSON.stringify(event)))).toBe(true); // 메시지 직렬화 경계 통과
    const resolution = resolvePickerEvent(event, 7, { pickingFieldId: key, pickerTabId: 7 });
    if (resolution.kind !== "linked") throw new Error("연결 실패");
    const field = current.fields.find((f) => f.id === key)!;
    return updateField(
      current,
      key,
      { selector: resolution.selector, transform: resolveLinkedTransform(field.transform, resolution.suggestedTransform) },
      "t",
    );
  }, template);
}

function fillAndRead(template: AutofillTemplate, form: Document): { values: string[]; undo: () => number } {
  const plan = buildFillPlan(template.fields, pageCount, (p) => pages.get(p));
  expect(plan.skipped).toEqual([]);
  const { result, snapshot } = fillFields(form, plan.items, 10);
  expect(result.failedFields).toEqual([]);
  expect(result.filledCount).toBe(TARGETS.length);
  return {
    values: TARGETS.map(({ selector }) => (form.querySelector(selector) as HTMLInputElement).value),
    undo: () => undoSnapshot(snapshot),
  };
}

describe("date/number/tel 수동 매핑 → 자동 입력", () => {
  it("(a) 피커가 input type 기반 권장 전처리를 전달하고 연결 시 자동 적용된다", () => {
    const form = openForm();
    const linked = linkViaPicker(manualTemplate(), form, true);
    expect(linked.fields.map((f) => f.transform)).toEqual(["date_iso", "digits_only", "digits_only"]);
    const run = fillAndRead(linked, form);
    expect(run.values).toEqual(["2026-12-14", "523.4", "02-1234-5678"]);
    expect(form.getElementById("submitCount")!.textContent).toBe("제출 횟수: 0"); // INV-2
    expect(run.undo()).toBe(3); // INV-3
    expect(TARGETS.map(({ selector }) => (form.querySelector(selector) as HTMLInputElement).value)).toEqual(["", "", ""]);
  });

  it("(b) 전처리를 기본값 trim 그대로 두어도 주입기 fallback 으로 date/number 칸이 채워진다", () => {
    const form = openForm();
    const linked = linkViaPicker(manualTemplate(), form, false);
    expect(linked.fields.map((f) => f.transform)).toEqual(["trim", "trim", "trim"]);
    const run = fillAndRead(linked, form);
    // tel 은 자유 텍스트 칸이라 원문 그대로 들어간다 (형식 불일치 없음)
    expect(run.values).toEqual(["2026-12-14", "523.4", "Tel. 02-1234-5678"]);
  });

  it("사용자가 이미 바꾼 전처리는 권장값으로 덮어쓰지 않는다", () => {
    const form = openForm();
    const custom = updateField(manualTemplate(), "phone", { transform: "no_spaces" }, "t");
    const linked = linkViaPicker(custom, form, true);
    expect(linked.fields.find((f) => f.id === "phone")?.transform).toBe("no_spaces");
  });
});

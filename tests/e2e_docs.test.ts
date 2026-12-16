// @vitest-environment jsdom
/**
 * 데모 E2E (자동): demo/sample.docx · sample.hwpx · sample.hwp → demo/sample-docs-template.json → demo/test-form.html
 * 실제 파일 바이트를 로컬 파서로 읽어 템플릿의 셀 위치(docTarget)에서 값을 추출하고,
 * 실제 데모 폼(React value-tracker 시뮬레이션 스크립트 실행)에 주입한 뒤 제출 미발생(INV-2)·Undo(INV-3)를 확인한다.
 * 접수일자(date)·시험결과(number)는 템플릿 전처리가 'trim' 이어도 주입기 fallback 으로 안전하게 채워져야 한다.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { SAMPLE_ROWS_ALT, buildDocx, buildHwp, buildHwpx } from "../scripts/doc_fixtures.mjs";
import { fillFields, undoSnapshot } from "../src/content/injector";
import type { DocFormat } from "../src/core/doc_model";
import { detectSourceFormat, parseStructuredDoc } from "../src/core/doc_open";
import { docSource, fillPlanFrom } from "../src/core/preview";
import { importTemplatesJson } from "../src/shared/storage";

const demoDir = join(import.meta.dirname, "..", "demo");
const SELECTORS = ["#reportNo", "#receivedDate", 'input[name="clientName"]', 'input[name="sampleName"]', "#testItem", "#resultValue", 'input[name="phone"]', "#verdict", "#remarks"];

function loadTemplate(): ReturnType<typeof importTemplatesJson>["templates"][number] {
  const [template] = importTemplatesJson(readFileSync(join(demoDir, "sample-docs-template.json"), "utf8")).templates;
  if (!template) throw new Error("sample-docs-template.json 이 비었습니다");
  return template;
}

function fillDemoForm(fileName: string, bytes: Uint8Array): { values: Record<string, string>; dom: JSDOM; undo: () => number; submits: string; filled: number } {
  const format = detectSourceFormat(fileName, bytes);
  expect(format).not.toBeNull();
  expect(format).not.toBe("pdf");
  const doc = parseStructuredDoc(bytes, format as DocFormat);
  const plan = fillPlanFrom(loadTemplate().fields, docSource(doc));
  expect(plan.skipped).toEqual([]);

  const dom = new JSDOM(readFileSync(join(demoDir, "test-form.html"), "utf8"), { runScripts: "dangerously" });
  const form = dom.window.document;
  const { result, snapshot } = fillFields(form, plan.items, 10);
  expect(result.failedFields).toEqual([]);
  expect(result.missingSelectors).toEqual([]);
  const values = Object.fromEntries(SELECTORS.map((sel) => [sel, (form.querySelector(sel) as HTMLInputElement).value]));
  return {
    values,
    dom,
    undo: () => undoSnapshot(snapshot),
    submits: form.getElementById("submitCount")!.textContent ?? "",
    filled: result.filledCount,
  };
}

const EXPECTED = {
  "#reportNo": "KTR-2026-12345",
  "#receivedDate": "2026-12-14", // "2026년 12월 14일" + trim → 주입기 date fallback
  'input[name="clientName"]': "(주)한국테크 Hankook Tech Co.",
  'input[name="sampleName"]': "스테인리스 볼트 M8",
  "#testItem": "인장강도 (Tensile Strength)",
  "#resultValue": "1523.4", // "1,523.4 MPa" + trim → 주입기 number fallback
  'input[name="phone"]': "02-1234-5678",
  "#verdict": "PASS", // option 텍스트 "적합"
  "#remarks": "KS B 0802 시험방법에 따름. 시료는 의뢰인 제공품임.",
};

describe.each(["sample.docx", "sample.hwpx", "sample.hwp"])("demo E2E: %s → test-form.html", (fileName) => {
  it("템플릿 셀 위치에서 추출해 모든 칸을 채우고, 제출하지 않으며, Undo 로 원복한다", async () => {
    const run = fillDemoForm(fileName, new Uint8Array(readFileSync(join(demoDir, fileName))));
    expect(run.filled).toBe(9);
    expect(run.values).toEqual(EXPECTED);

    await new Promise((r) => setTimeout(r, 0));
    const doc = run.dom.window.document;
    expect(JSON.parse(doc.getElementById("state")!.textContent ?? "{}")).toEqual({
      clientName: "(주)한국테크 Hankook Tech Co.",
      sampleName: "스테인리스 볼트 M8",
    });
    expect(run.submits).toBe("제출 횟수: 0"); // INV-2
    expect(run.undo()).toBe(9); // INV-3
    expect((doc.querySelector("#receivedDate") as HTMLInputElement).value).toBe("");
    expect((doc.querySelector("#resultValue") as HTMLInputElement).value).toBe("");
    run.dom.window.close();
  });
});

describe("같은 양식의 다른 파일 재사용", () => {
  it.each([
    ["other.docx", buildDocx(SAMPLE_ROWS_ALT)],
    ["other.hwpx", buildHwpx(SAMPLE_ROWS_ALT)],
    ["other.hwp", buildHwp({ rows: SAMPLE_ROWS_ALT })],
  ])("%s: 동일 템플릿 셀 위치에서 새 값을 추출해 입력한다", (fileName, bytes) => {
    const run = fillDemoForm(fileName, bytes);
    expect(run.values).toEqual({
      "#reportNo": "KTR-2027-00077",
      "#receivedDate": "2027-01-05",
      'input[name="clientName"]': "대한정밀(주)",
      'input[name="sampleName"]': "탄소강 너트 M10",
      "#testItem": "경도 (Hardness)",
      "#resultValue": "-12.5",
      'input[name="phone"]': "031-987-6543",
      "#verdict": "FAIL",
      "#remarks": "재시험 필요",
    });
    run.dom.window.close();
  });

  it("데모 파일은 생성 스크립트 결과와 바이트 단위로 같다 (픽스처 최신 상태)", () => {
    expect(new Uint8Array(readFileSync(join(demoDir, "sample.docx")))).toEqual(buildDocx());
    expect(new Uint8Array(readFileSync(join(demoDir, "sample.hwpx")))).toEqual(buildHwpx());
    expect(new Uint8Array(readFileSync(join(demoDir, "sample.hwp")))).toEqual(buildHwp());
  });
});

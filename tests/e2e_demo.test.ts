/**
 * 데모 E2E (자동): demo/sample.pdf → demo/sample-template.json → demo/test-form.html
 * 실제 PDF.js 추출 결과를 실제 데모 폼(인라인 React value-tracker 시뮬레이션 스크립트 실행)에 주입하고,
 * 제출 미발생(INV-2)과 Undo 복원(INV-3)을 확인한다.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { JSDOM } from "jsdom";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { describe, expect, it } from "vitest";
import { fillFields, undoSnapshot } from "../src/content/injector";
import type { PositionedTextItem } from "../src/core/pdf_extract";
import { readPageTextLayer } from "../src/core/pdf_page";
import { buildFillPlan } from "../src/core/preview";
import { importTemplatesJson } from "../src/shared/storage";

const demoDir = join(import.meta.dirname, "..", "demo");

async function extractPages(): Promise<{ pageCount: number; pages: Map<number, PositionedTextItem[]> }> {
  const task = getDocument({ data: new Uint8Array(readFileSync(join(demoDir, "sample.pdf"))), verbosity: 0 });
  const doc = await task.promise;
  const pages = new Map<number, PositionedTextItem[]>();
  for (let p = 1; p <= doc.numPages; p++) pages.set(p, (await readPageTextLayer(await doc.getPage(p))).items);
  const pageCount = doc.numPages;
  await task.destroy();
  return { pageCount, pages };
}

function loadDemoForm(): JSDOM {
  return new JSDOM(readFileSync(join(demoDir, "test-form.html"), "utf8"), { runScripts: "dangerously" });
}

describe("demo E2E: sample.pdf → test-form.html", () => {
  it("fills every mapped field, keeps React state in sync, never submits, and undoes", async () => {
    const { pageCount, pages } = await extractPages();
    const [template] = importTemplatesJson(readFileSync(join(demoDir, "sample-template.json"), "utf8")).templates;
    expect(template).toBeDefined();
    const plan = buildFillPlan(template!.fields, pageCount, (p) => pages.get(p));
    expect(plan.skipped).toEqual([]);

    const dom = loadDemoForm();
    const doc = dom.window.document;
    const value = (sel: string): string => (doc.querySelector(sel) as HTMLInputElement).value;

    const { result, snapshot } = fillFields(doc, plan.items, 10);
    expect(result).toEqual({ filledCount: 9, missingSelectors: [], failedFields: [], canUndo: true });

    expect(value("#reportNo")).toBe("KTR-2026-12345");
    expect(value("#receivedDate")).toBe("2026-12-14");
    expect(value('input[name="clientName"]')).toBe("(주)한국테크 Hankook Tech Co.");
    expect(value('input[name="sampleName"]')).toBe("스테인리스 볼트 M8");
    expect(value("#testItem")).toBe("인장강도 (Tensile Strength)");
    expect(value("#resultValue")).toBe("523.4");
    expect(value('input[name="phone"]')).toBe("02-1234-5678");
    expect(value("#verdict")).toBe("PASS"); // option 텍스트 "적합" 매칭
    expect(value("#remarks")).toBe("KS B 0802 시험방법에 따름. 시료는 의뢰인 제공품임.");

    // React 제어 입력 시뮬레이션의 state 가 갱신되었고, 리렌더 후에도 값이 유지된다
    await new Promise((r) => setTimeout(r, 0));
    const state = JSON.parse(doc.getElementById("state")!.textContent ?? "{}") as Record<string, string>;
    expect(state).toEqual({ clientName: "(주)한국테크 Hankook Tech Co.", sampleName: "스테인리스 볼트 M8" });
    expect(value('input[name="sampleName"]')).toBe("스테인리스 볼트 M8");

    // INV-2: 제출 0회
    expect(doc.getElementById("submitCount")!.textContent).toBe("제출 횟수: 0");

    // INV-3: Undo → 모든 칸 원복, React state 도 원복
    expect(undoSnapshot(snapshot)).toBe(9);
    for (const sel of ["#reportNo", "#receivedDate", "#testItem", "#resultValue", "#remarks", "#verdict"]) {
      expect(value(sel)).toBe("");
    }
    const after = JSON.parse(doc.getElementById("state")!.textContent ?? "{}") as Record<string, string>;
    expect(after).toEqual({ clientName: "", sampleName: "" });
    dom.window.close();
  });
});

/**
 * Slice 2 실전 테스트: demo/generate_sample_pdf.mjs 로 만든 실제 PDF 를 PDF.js(legacy, Node)로 파싱해
 * 좌표 변환 부호 방향·영역 추출·전처리를 끝까지 검증한다.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PDFDocument } from "pdf-lib";
import { getDocument, type PDFDocumentLoadingTask, type PDFDocumentProxy } from "pdfjs-dist/legacy/build/pdf.mjs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { extractTextInRect } from "../src/core/pdf_extract";
import { readPageTextLayer, type PageTextLayer } from "../src/core/pdf_page";
import { applyTransform } from "../src/core/postprocess";
import type { NormalizedRect, TransformKind } from "../src/shared/types";

interface LayoutField {
  key: string;
  label: string;
  page: number;
  rect: NormalizedRect;
  expected: string;
  transform: TransformKind;
  transformed: string;
}

const demoDir = join(import.meta.dirname, "..", "demo");
const layout = JSON.parse(readFileSync(join(demoDir, "sample_layout.json"), "utf8")) as {
  fields: LayoutField[];
};

function openPdf(data: Uint8Array): PDFDocumentLoadingTask {
  return getDocument({ data, useSystemFonts: false, verbosity: 0 });
}

let task: PDFDocumentLoadingTask;
let doc: PDFDocumentProxy;
let page1: PageTextLayer;

beforeAll(async () => {
  task = openPdf(new Uint8Array(readFileSync(join(demoDir, "sample.pdf"))));
  doc = await task.promise;
  page1 = await readPageTextLayer(await doc.getPage(1));
});

afterAll(async () => {
  await task?.destroy();
});

describe("demo/sample.pdf 실전 추출", () => {
  it("has two pages with a text layer", async () => {
    expect(doc.numPages).toBe(2);
    expect(page1.scanned).toBe(false);
    expect(page1.items.length).toBeGreaterThan(10);
  });

  it("maps the title (near the top of the PDF) to a small normalized y (top-left origin)", () => {
    const title = page1.items.find((i) => i.str.includes("시험성적서"));
    expect(title).toBeDefined();
    expect(title!.y1).toBeGreaterThan(0);
    expect(title!.y2).toBeLessThan(0.12);
    const footer = page1.items.find((i) => i.str.includes("데모용"));
    expect(footer!.y1).toBeGreaterThan(0.9);
  });

  it("keeps every item inside the [0,1] normalized range", () => {
    for (const item of page1.items) {
      expect(item.x1).toBeGreaterThanOrEqual(0);
      expect(item.x2).toBeLessThanOrEqual(1);
      expect(item.y1).toBeGreaterThanOrEqual(0);
      expect(item.y2).toBeLessThanOrEqual(1);
    }
  });

  it.each(layout.fields.map((f) => [f.label, f] as const))(
    "extracts the value cell of %s exactly and applies its transform",
    (_label, field) => {
      const text = extractTextInRect(page1.items, field.rect);
      expect(text).toBe(field.expected);
      expect(applyTransform(text, field.transform)).toBe(field.transformed);
    },
  );

  it("does not leak the neighbouring label cell when the crop slightly overlaps it", () => {
    const field = layout.fields.find((f) => f.key === "sampleName")!;
    const sloppy = { ...field.rect, x: field.rect.x - 0.02, w: field.rect.w + 0.02 };
    expect(extractTextInRect(page1.items, sloppy)).toBe("스테인리스 볼트 M8");
  });

  it("keeps multi-line order with a newline separator", () => {
    const field = layout.fields.find((f) => f.key === "remarks")!;
    expect(extractTextInRect(page1.items, field.rect, { lineSeparator: "\n" })).toBe(
      "KS B 0802 시험방법에 따름.\n시료는 의뢰인 제공품임.",
    );
  });

  it("reads page 2 independently", async () => {
    const page2 = await readPageTextLayer(await doc.getPage(2));
    expect(extractTextInRect(page2.items, { x: 0, y: 0, w: 1, h: 0.2 })).toContain("시험 조건");
  });
});

describe("INV-5 스캔 PDF 감지", () => {
  it("flags a PDF page without any text items as scanned", async () => {
    const blank = await PDFDocument.create();
    const page = blank.addPage([595, 842]);
    page.drawRectangle({ x: 50, y: 50, width: 200, height: 100 });
    const scannedTask = openPdf(await blank.save());
    const scannedDoc = await scannedTask.promise;
    const layer = await readPageTextLayer(await scannedDoc.getPage(1));
    expect(layer.scanned).toBe(true);
    expect(layer.items).toEqual([]);
    await scannedTask.destroy();
  });
});

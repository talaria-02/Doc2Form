import { describe, expect, it } from "vitest";
import { toPositionedItems, type PositionedTextItem } from "../src/core/pdf_extract";
import { buildFillPlan, buildPreview, describeStatus } from "../src/core/preview";
import type { FieldMapping } from "../src/shared/types";

const viewport = { width: 600, height: 800, transform: [1, 0, 0, -1, 0, 800] };
const page1 = toPositionedItems(
  [
    { str: "2026. 12. 14", transform: [10, 0, 0, 10, 100, 700], width: 60, height: 10 },
    { str: "Tel. 02-1234-5678", transform: [10, 0, 0, 10, 100, 600], width: 100, height: 10 },
  ],
  viewport,
);
const pages = new Map<number, PositionedTextItem[]>([[1, page1], [2, []]]);
const lookup = (p: number): PositionedTextItem[] | undefined => pages.get(p);

const field = (patch: Partial<FieldMapping>): FieldMapping => ({
  id: "f",
  label: "필드",
  page: 1,
  rect: { x: 0.15, y: 0.11, w: 0.2, h: 0.03 }, // "2026. 12. 14" 셀
  selector: "#date",
  transform: "date_iso",
  ...patch,
});

describe("buildPreview", () => {
  it("extracts, transforms and marks ready", () => {
    expect(buildPreview(field({}), 2, lookup)).toEqual({
      fieldId: "f",
      label: "필드",
      selector: "#date",
      extractedText: "2026-12-14",
      status: "ready",
    });
  });

  it("reports no_selector but still shows the preview text", () => {
    const p = buildPreview(field({ selector: null }), 2, lookup);
    expect(p.status).toBe("no_selector");
    expect(p.extractedText).toBe("2026-12-14");
  });

  it("reports empty_text for an empty region", () => {
    expect(buildPreview(field({ page: 2 }), 2, lookup).status).toBe("empty_text");
  });

  it("reports page_out_of_range when the PDF has fewer pages or the page is not loaded", () => {
    expect(buildPreview(field({ page: 3 }), 2, lookup).status).toBe("page_out_of_range");
    expect(buildPreview(field({}), 0, lookup).status).toBe("page_out_of_range");
  });
});

describe("buildFillPlan", () => {
  it("includes only ready fields and lists the rest as skipped", () => {
    const fields = [
      field({ id: "a", label: "날짜" }),
      field({ id: "b", label: "연락처", rect: { x: 0.15, y: 0.235, w: 0.3, h: 0.03 }, selector: "#tel", transform: "digits_only" }),
      field({ id: "c", label: "미연결", selector: null }),
      field({ id: "d", label: "범위밖", page: 9 }),
    ];
    const plan = buildFillPlan(fields, 2, lookup);
    expect(plan.items).toEqual([
      { fieldId: "a", label: "날짜", selector: "#date", value: "2026-12-14" },
      { fieldId: "b", label: "연락처", selector: "#tel", value: "02-1234-5678" },
    ]);
    expect(plan.skipped.map((s) => [s.label, s.status])).toEqual([
      ["미연결", "no_selector"],
      ["범위밖", "page_out_of_range"],
    ]);
  });

  it("describes every status in Korean", () => {
    expect(describeStatus("ready")).toBe("준비됨");
    expect(describeStatus("empty_text")).toBe("추출 텍스트 없음");
    expect(describeStatus("no_selector")).toBe("웹 칸 미연결");
    expect(describeStatus("page_out_of_range")).toBe("페이지 범위 밖");
  });
});

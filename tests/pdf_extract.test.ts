import { describe, expect, it } from "vitest";
import {
  assembleText,
  extractTextInRect,
  groupIntoLines,
  isScannedPage,
  isValidRect,
  multiplyTransform,
  positionItem,
  rectFromPoints,
  selectItemsInRect,
  toPositionedItems,
  type PageViewportLike,
  type PositionedTextItem,
  type RawTextItem,
} from "../src/core/pdf_extract";

// 600x800pt 페이지, scale 1, 회전 0 일 때 PDF.js 가 만드는 viewport.transform
const VIEWPORT: PageViewportLike = { width: 600, height: 800, transform: [1, 0, 0, -1, 0, 800] };

/** 좌하단 원점 기준 baseline (x, y) 에 fontSize 글자를 놓은 TextItem */
function rawItem(str: string, x: number, y: number, fontSize = 10, charWidth = 6): RawTextItem {
  return {
    str,
    transform: [fontSize, 0, 0, fontSize, x, y],
    width: str.length * charWidth,
    height: fontSize,
  };
}

const pos = (items: RawTextItem[]): PositionedTextItem[] => toPositionedItems(items, VIEWPORT);

describe("multiplyTransform", () => {
  it("matches PDF.js Util.transform semantics", () => {
    expect(multiplyTransform([1, 0, 0, -1, 0, 800], [12, 0, 0, 12, 100, 700])).toEqual([
      12, 0, 0, -12, 100, 100,
    ]);
  });

  it("treats missing entries as zero", () => {
    expect(multiplyTransform([], [])).toEqual([0, 0, 0, 0, 0, 0]);
  });
});

describe("positionItem (좌하단 → 좌상단 정규화, INV-4)", () => {
  it("flips the y axis so a baseline near the PDF top maps near normalized 0", () => {
    const p = positionItem(rawItem("ABC", 60, 700, 20, 10), VIEWPORT);
    expect(p.x1).toBeCloseTo(60 / 600);
    expect(p.x2).toBeCloseTo(90 / 600);
    expect(p.y2).toBeCloseTo(100 / 800); // baseline: 800 - 700
    expect(p.y1).toBeCloseTo(80 / 800); // baseline - fontHeight
    expect(p.y1).toBeLessThan(p.y2);
    expect(p.cx).toBeCloseTo((p.x1 + p.x2) / 2);
    expect(p.cy).toBeCloseTo((p.y1 + p.y2) / 2);
  });

  it("keeps normalized coordinates independent of viewport scale", () => {
    const zoomed: PageViewportLike = { width: 1200, height: 1600, transform: [2, 0, 0, -2, 0, 1600] };
    const a = positionItem(rawItem("Hi", 300, 400), VIEWPORT);
    const b = positionItem(rawItem("Hi", 300, 400), zoomed);
    for (const key of ["x1", "y1", "x2", "y2"] as const) expect(b[key]).toBeCloseTo(a[key]);
  });

  it("handles a page rotated 90° (/Rotate 90) by using the rotated text direction", () => {
    // PDF.js 가 600x800 페이지 /Rotate 90 에 대해 만드는 viewport: 폭 800, 높이 600
    const rotated: PageViewportLike = { width: 800, height: 600, transform: [0, 1, 1, 0, 0, 0] };
    // PDF 좌표 (100, 700) baseline, 폭 30, 크기 10 인 가로 텍스트
    const p = positionItem(rawItem("ABC", 100, 700, 10, 10), rotated);
    // 회전 후: 텍스트 진행 방향은 화면 아래쪽(+y), 글자 높이 방향은 +x
    expect(p.x1).toBeCloseTo(700 / 800);
    expect(p.x2).toBeCloseTo(710 / 800);
    expect(p.y1).toBeCloseTo(100 / 600);
    expect(p.y2).toBeCloseTo(130 / 600);
    expect(p.x2 - p.x1).toBeGreaterThan(0);
    expect(p.y2 - p.y1).toBeGreaterThan(p.x2 - p.x1); // 세로로 긴 박스
  });

  it("falls back to item.height when the transform carries no vertical scale", () => {
    const item: RawTextItem = { str: "x", transform: [10, 0, 0, 0, 0, 400], width: 5, height: 10 };
    const p = positionItem(item, VIEWPORT);
    expect(p.y2 - p.y1).toBeCloseTo(10 / 800);
  });
});

describe("toPositionedItems / isScannedPage (INV-5)", () => {
  it("drops empty and whitespace-only items", () => {
    expect(pos([rawItem("", 0, 0), rawItem("   ", 0, 0), rawItem("A", 10, 10)])).toHaveLength(1);
  });

  it("reports a page with zero text items as scanned", () => {
    expect(isScannedPage([])).toBe(true);
    expect(isScannedPage([{ str: " " }, { str: "" }])).toBe(true);
    expect(isScannedPage([{ str: "텍스트" }])).toBe(false);
  });
});

describe("isValidRect / rectFromPoints", () => {
  it("accepts in-range rects and rejects out-of-range ones", () => {
    expect(isValidRect({ x: 0, y: 0, w: 1, h: 1 })).toBe(true);
    expect(isValidRect({ x: 0.5, y: 0.5, w: 0.6, h: 0.1 })).toBe(false);
    expect(isValidRect({ x: -0.1, y: 0, w: 0.1, h: 0.1 })).toBe(false);
    expect(isValidRect({ x: 0, y: 0, w: 0, h: 0.1 })).toBe(false);
    expect(isValidRect({ x: 1, y: 0, w: 0.1, h: 0.1 })).toBe(false);
    expect(isValidRect({ x: Number.NaN, y: 0, w: 0.1, h: 0.1 })).toBe(false);
  });

  it("builds a rect from points dragged in any direction and clamps to [0,1]", () => {
    const r = rectFromPoints({ x: 0.6, y: 0.4 }, { x: 0.2, y: 0.1 });
    expect(r?.x).toBeCloseTo(0.2);
    expect(r?.y).toBeCloseTo(0.1);
    expect(r?.w).toBeCloseTo(0.4);
    expect(r?.h).toBeCloseTo(0.3);
    expect(rectFromPoints({ x: -0.5, y: -0.2 }, { x: 1.4, y: 1.3 })).toEqual({ x: 0, y: 0, w: 1, h: 1 });
  });

  it("returns null for clicks (too-small drags)", () => {
    expect(rectFromPoints({ x: 0.3, y: 0.3 }, { x: 0.301, y: 0.5 })).toBeNull();
  });
});

describe("selectItemsInRect (경계값)", () => {
  // "LEFT" x:100~124, "RIGHT" x:200~230, baseline y=700
  const items = pos([rawItem("LEFT", 100, 700), rawItem("RIGHT", 200, 700)]);

  it("includes items whose center lies inside the rect", () => {
    const rect = { x: 190 / 600, y: 0.1, w: 60 / 600, h: 0.05 };
    expect(selectItemsInRect(items, rect).map((i) => i.str)).toEqual(["RIGHT"]);
  });

  it("excludes a neighbouring item that only slightly overlaps the rect edge", () => {
    // LEFT 의 오른쪽 끝 4pt(약 17%)만 걸치는 영역
    const rect = { x: 120 / 600, y: 0.1, w: 120 / 600, h: 0.05 };
    expect(selectItemsInRect(items, rect).map((i) => i.str)).toEqual(["RIGHT"]);
  });

  it("excludes an item covered by less than 50% and includes one whose center touches the edge", () => {
    const [t] = pos([rawItem("TALL", 100, 400, 40, 6)]);
    if (!t) throw new Error("no item");
    const height = t.y2 - t.y1;
    // 위쪽 49%만 덮음 → 중심 밖 + 겹침 49% → 제외
    expect(selectItemsInRect([t], { x: 0, y: t.y1, w: 1, h: height * 0.49 })).toHaveLength(0);
    // 영역 하단 경계가 정확히 중심선 → 포함(경계 포함 규칙)
    expect(selectItemsInRect([t], { x: 0, y: t.y1, w: 1, h: t.cy - t.y1 })).toHaveLength(1);
  });

  it("returns nothing when the rect covers empty space", () => {
    expect(selectItemsInRect(items, { x: 0.8, y: 0.8, w: 0.1, h: 0.1 })).toEqual([]);
  });
});

describe("assembleText (다중 줄 정렬)", () => {
  it("orders lines top-to-bottom and items left-to-right regardless of input order", () => {
    const items = pos([
      rawItem("world", 160, 680),
      rawItem("second", 100, 660),
      rawItem("hello", 100, 680),
    ]);
    expect(assembleText(items)).toBe("hello world second");
    expect(assembleText(items, { lineSeparator: "\n" })).toBe("hello world\nsecond");
  });

  it("groups items with slightly different baselines into one line", () => {
    const items = pos([rawItem("B", 130, 701), rawItem("A", 100, 700)]);
    expect(groupIntoLines(items)).toHaveLength(1);
    expect(assembleText(items)).toBe("A B");
  });

  it("concatenates adjacent fragments without a gap (Korean syllable split)", () => {
    const items = pos([rawItem("시험", 100, 700, 10, 6), rawItem("성적서", 112, 700, 10, 6)]);
    expect(assembleText(items)).toBe("시험성적서");
  });

  it("inserts a single space when the horizontal gap is >= 0.25 char width", () => {
    const items = pos([rawItem("KTR", 100, 700), rawItem("2026", 120, 700)]); // gap 2pt ≥ 1.5pt
    expect(assembleText(items)).toBe("KTR 2026");
  });

  it("does not double spaces when the fragment already contains one", () => {
    const items = pos([rawItem("ab ", 100, 700), rawItem("cd", 130, 700)]);
    expect(assembleText(items)).toBe("ab cd");
  });

  it("returns an empty string for no items", () => {
    expect(assembleText([])).toBe("");
    expect(groupIntoLines([])).toEqual([]);
  });
});

describe("extractTextInRect", () => {
  it("returns only text inside the region", () => {
    const items = pos([
      rawItem("시료명", 50, 600),
      rawItem("스테인리스", 200, 600),
      rawItem("볼트", 262, 600),
    ]);
    const rect = { x: 190 / 600, y: 180 / 800, w: 150 / 600, h: 40 / 800 };
    expect(extractTextInRect(items, rect)).toBe("스테인리스 볼트");
  });

  it("returns an empty string for invalid rects", () => {
    const items = pos([rawItem("A", 10, 10)]);
    expect(extractTextInRect(items, { x: 0.9, y: 0.9, w: 0.5, h: 0.5 })).toBe("");
  });
});

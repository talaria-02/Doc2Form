// @vitest-environment jsdom
/**
 * 크롭 자동 스냅(snapToTextBounds + 드래그 미리보기)과 Ctrl+드래그 / Ctrl+휠 줌.
 */
import type { PDFPageProxy } from "pdfjs-dist";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SNAP_PADDING, snapToTextBounds, type PositionedTextItem } from "../src/core/pdf_extract";
import type { NormalizedRect } from "../src/shared/types";
import { PdfCanvasView, type ZoomHandlers } from "../src/sidepanel/pdf_canvas";
import { DEFAULT_ZOOM, MAX_ZOOM, MIN_ZOOM, clampZoom, formatZoom, stepZoom, zoomFromDrag, zoomFromWheel } from "../src/sidepanel/zoom";

function item(str: string, x1: number, y1: number, x2: number, y2: number): PositionedTextItem {
  return { str, x1, y1, x2, y2, cx: (x1 + x2) / 2, cy: (y1 + y2) / 2 };
}

const P = SNAP_PADDING;
const DATE = item("2026. 12. 14", 0.3, 0.22, 0.42, 0.24);
const LINE1 = item("KS B 0802 시험방법에 따름.", 0.3, 0.5, 0.7, 0.52);
const LINE2 = item("시료는 의뢰인 제공품임.", 0.3, 0.53, 0.62, 0.55);
const LABEL = item("접수일자", 0.08, 0.22, 0.2, 0.24);

function expectRect(actual: NormalizedRect, expected: NormalizedRect): void {
  expect(actual.x).toBeCloseTo(expected.x, 6);
  expect(actual.y).toBeCloseTo(expected.y, 6);
  expect(actual.w).toBeCloseTo(expected.w, 6);
  expect(actual.h).toBeCloseTo(expected.h, 6);
}

describe("snapToTextBounds", () => {
  it("대충 크게 그린 사각형을 텍스트 union 박스 + 여백으로 줄인다", () => {
    const loose = { x: 0.25, y: 0.2, w: 0.35, h: 0.06 };
    expectRect(snapToTextBounds([DATE, LABEL], loose), { x: 0.3 - P, y: 0.22 - P, w: 0.12 + 2 * P, h: 0.02 + 2 * P });
  });

  it("다중 줄 텍스트는 모든 줄을 감싸는 하나의 박스가 된다", () => {
    const loose = { x: 0.28, y: 0.48, w: 0.5, h: 0.1 };
    expectRect(snapToTextBounds([LINE1, LINE2, DATE], loose), { x: 0.3 - P, y: 0.5 - P, w: 0.4 + 2 * P, h: 0.05 + 2 * P });
  });

  it("영역 안 텍스트가 0개면 사용자가 그린 원래 rect 를 그대로 유지한다", () => {
    const empty = { x: 0.6, y: 0.8, w: 0.2, h: 0.1 };
    expect(snapToTextBounds([DATE, LINE1], empty)).toBe(empty);
    expect(snapToTextBounds([], empty)).toBe(empty);
  });

  it("경계: 중심이 안에 있으면 바깥으로 삐져나온 글자까지 키워서 감싸고, 조금만 걸친(<50%) 글자는 제외한다", () => {
    // DATE 의 중심(0.36, 0.23)은 안, 오른쪽 끝(0.42)은 밖 → 박스가 오른쪽으로 커진다
    const tight = { x: 0.29, y: 0.21, w: 0.09, h: 0.04 };
    expectRect(snapToTextBounds([DATE], tight), { x: 0.3 - P, y: 0.22 - P, w: 0.12 + 2 * P, h: 0.02 + 2 * P });
    // LABEL 은 오른쪽 끝 일부(0.18~0.2)만 걸침 → 제외, DATE 만 스냅
    const grazing = { x: 0.18, y: 0.21, w: 0.26, h: 0.04 };
    expectRect(snapToTextBounds([LABEL, DATE], grazing), { x: 0.3 - P, y: 0.22 - P, w: 0.12 + 2 * P, h: 0.02 + 2 * P });
  });

  it("페이지 가장자리 텍스트는 [0,1] 로 잘린 유효 rect (INV-4)", () => {
    const edge = item("머리말", 0.001, 0.0005, 0.2, 0.02);
    const snapped = snapToTextBounds([edge], { x: 0, y: 0, w: 0.3, h: 0.05 });
    expect(snapped.x).toBe(0);
    expect(snapped.y).toBe(0);
    expect(snapped.x + snapped.w).toBeLessThanOrEqual(1);
  });

  it("유효하지 않은 rect 는 그대로 돌려준다", () => {
    const bad = { x: 0.5, y: 0.5, w: 0, h: 0.1 };
    expect(snapToTextBounds([DATE], bad)).toBe(bad);
  });
});

describe("zoom 계산", () => {
  it("범위 50%~350% 로 제한, 비정상 값은 기본값", () => {
    expect(clampZoom(0.1)).toBe(MIN_ZOOM);
    expect(clampZoom(9)).toBe(MAX_ZOOM);
    expect(clampZoom(Number.NaN)).toBe(DEFAULT_ZOOM);
    expect([MIN_ZOOM, MAX_ZOOM]).toEqual([0.5, 3.5]);
  });

  it("Ctrl+드래그: 위·오른쪽 확대, 아래·왼쪽 축소, 이동량에 비례해 부드럽게", () => {
    expect(zoomFromDrag(1, 50, 0)).toBeGreaterThan(1);
    expect(zoomFromDrag(1, 0, -50)).toBeGreaterThan(1);
    expect(zoomFromDrag(1, -50, 0)).toBeLessThan(1);
    expect(zoomFromDrag(1, 0, 50)).toBeLessThan(1);
    expect(zoomFromDrag(1, 10, 0)).toBeLessThan(zoomFromDrag(1, 40, 0));
    expect(zoomFromDrag(1, 0, 0)).toBe(1);
    expect(zoomFromDrag(1, 10_000, 0)).toBe(MAX_ZOOM);
  });

  it("Ctrl+휠: 위로(deltaY<0) 확대, 아래로 축소, 큰 delta 는 제한", () => {
    expect(zoomFromWheel(1, -100)).toBeGreaterThan(1);
    expect(zoomFromWheel(1, 100)).toBeLessThan(1);
    expect(zoomFromWheel(1, 100_000)).toBeCloseTo(zoomFromWheel(1, 240));
  });

  it("버튼 단계 줌은 연속 값 사이에서도 다음/이전 단계로", () => {
    expect(stepZoom(1, 1)).toBe(1.25);
    expect(stepZoom(1.1, 1)).toBe(1.25);
    expect(stepZoom(1.1, -1)).toBe(1);
    expect(stepZoom(MAX_ZOOM, 1)).toBe(MAX_ZOOM);
    expect(stepZoom(MIN_ZOOM, -1)).toBe(MIN_ZOOM);
    expect(formatZoom(1.234)).toBe("123%");
  });
});

// ---------------------------------------------------------------- PdfCanvasView 연동

const SIZE = 200;

function pointer(type: string, x: number, y: number, init: MouseEventInit = {}): PointerEvent {
  const Ctor = (globalThis.PointerEvent ?? MouseEvent) as typeof MouseEvent;
  const event = new Ctor(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, ...init });
  Object.defineProperty(event, "pointerId", { value: 1 });
  return event as PointerEvent;
}

let host: HTMLElement;
let onCrop: ReturnType<typeof vi.fn<(rect: NormalizedRect) => void>>;
let onRegionClick: ReturnType<typeof vi.fn<(id: string) => void>>;
let zoomValue: number;
let setZoom: ReturnType<typeof vi.fn<ZoomHandlers["setZoom"]>>;
let view: PdfCanvasView;

const overlay = (): HTMLElement => host.querySelector<HTMLElement>(".pdf-overlay")!;
const draft = (): HTMLElement => host.querySelector<HTMLElement>(".region-draft")!;
const lasso = (): HTMLElement => host.querySelector<HTMLElement>(".region-lasso")!;

beforeEach(() => {
  document.body.innerHTML = `<div id="host"></div>`;
  host = document.getElementById("host")!;
  onCrop = vi.fn<(rect: NormalizedRect) => void>();
  onRegionClick = vi.fn<(id: string) => void>();
  zoomValue = 1;
  setZoom = vi.fn<ZoomHandlers["setZoom"]>((z) => {
    zoomValue = z;
  });
  view = new PdfCanvasView(host, onCrop, onRegionClick, { getZoom: () => zoomValue, setZoom });
  overlay().getBoundingClientRect = () => ({ left: 0, top: 0, width: SIZE, height: SIZE, right: SIZE, bottom: SIZE, x: 0, y: 0, toJSON: () => ({}) });
  view.setRegions([{ id: "r1", index: 1, label: "이름", rect: { x: 0.7, y: 0.7, w: 0.2, h: 0.2 }, highlighted: false }]);
});

describe("PdfCanvasView 크롭 자동 스냅", () => {
  it("드래그 중 미리보기가 텍스트에 맞춰 보정되고(점선 원본 + 실선 스냅), 놓으면 스냅된 rect 로 크롭", () => {
    view.setSnapItems([DATE, LABEL]);
    overlay().dispatchEvent(pointer("pointerdown", 50, 40)); // (0.25, 0.2)
    overlay().dispatchEvent(pointer("pointermove", 120, 52)); // (0.6, 0.26)
    expect(lasso().hidden).toBe(false);
    expect(draft().hidden).toBe(false);
    expect(draft().classList.contains("snapped")).toBe(true);
    expect(parseFloat(draft().style.left)).toBeCloseTo((0.3 - P) * 100, 3);
    expect(parseFloat(lasso().style.left)).toBeCloseTo(25, 3);
    overlay().dispatchEvent(pointer("pointerup", 120, 52));
    expect(lasso().hidden).toBe(true);
    expect(onCrop).toHaveBeenCalledTimes(1);
    expectRect(onCrop.mock.calls[0]![0], { x: 0.3 - P, y: 0.22 - P, w: 0.12 + 2 * P, h: 0.02 + 2 * P });
  });

  it("텍스트가 없는 곳은 그린 그대로 크롭 (snapped 표시 없음)", () => {
    view.setSnapItems([DATE]);
    overlay().dispatchEvent(pointer("pointerdown", 20, 160));
    overlay().dispatchEvent(pointer("pointermove", 60, 190));
    expect(draft().classList.contains("snapped")).toBe(false);
    overlay().dispatchEvent(pointer("pointerup", 60, 190));
    expectRect(onCrop.mock.calls[0]![0], { x: 0.1, y: 0.8, w: 0.2, h: 0.15 });
  });

  it("clear() 후에는 스냅 아이템이 비워져 원본 rect 그대로", () => {
    view.setSnapItems([DATE]);
    view.clear();
    overlay().getBoundingClientRect = () => ({ left: 0, top: 0, width: SIZE, height: SIZE, right: SIZE, bottom: SIZE, x: 0, y: 0, toJSON: () => ({}) });
    overlay().dispatchEvent(pointer("pointerdown", 50, 40));
    overlay().dispatchEvent(pointer("pointerup", 120, 52));
    expectRect(onCrop.mock.calls[0]![0], { x: 0.25, y: 0.2, w: 0.35, h: 0.06 });
  });
});

describe("PdfCanvasView Ctrl 줌", () => {
  it("Ctrl+드래그는 크롭 대신 줌: 오른쪽·위로 끌면 확대, 커서 표시, 크롭/영역 선택 없음", () => {
    overlay().dispatchEvent(pointer("pointerdown", 100, 100, { ctrlKey: true }));
    expect(overlay().classList.contains("zooming")).toBe(true);
    overlay().dispatchEvent(pointer("pointermove", 160, 60, { ctrlKey: true }));
    expect(setZoom).toHaveBeenCalled();
    expect(zoomValue).toBeGreaterThan(1);
    expect(setZoom.mock.calls.at(-1)![1]).toEqual({ x: 100, y: 100 }); // 시작점 기준 줌
    overlay().dispatchEvent(pointer("pointerup", 160, 60, { ctrlKey: true }));
    expect(overlay().classList.contains("zooming")).toBe(false);
    expect(onCrop).not.toHaveBeenCalled();
    expect(onRegionClick).not.toHaveBeenCalled();
  });

  it("Ctrl+드래그 아래·왼쪽은 축소, 기존 영역 위에서 시작해도 선택하지 않는다", () => {
    const region = overlay().querySelector<HTMLElement>('[data-id="r1"]')!;
    region.dispatchEvent(pointer("pointerdown", 160, 160, { ctrlKey: true }));
    overlay().dispatchEvent(pointer("pointermove", 120, 199, { ctrlKey: true }));
    overlay().dispatchEvent(pointer("pointerup", 161, 160, { ctrlKey: true }));
    expect(zoomValue).toBeLessThan(1);
    expect(onRegionClick).not.toHaveBeenCalled();
  });

  it("Ctrl 을 누른 채 올려 두면 줌 커서(zoom-ready)를 보여준다", () => {
    overlay().dispatchEvent(pointer("pointermove", 10, 10, { ctrlKey: true }));
    expect(overlay().classList.contains("zoom-ready")).toBe(true);
    overlay().dispatchEvent(pointer("pointermove", 10, 10));
    expect(overlay().classList.contains("zoom-ready")).toBe(false);
  });

  it("Ctrl+휠은 preventDefault 후 줌, Ctrl 없는 휠은 스크롤에 맡긴다", () => {
    const zoomIn = new WheelEvent("wheel", { deltaY: -100, ctrlKey: true, cancelable: true, bubbles: true });
    host.dispatchEvent(zoomIn);
    expect(zoomIn.defaultPrevented).toBe(true);
    expect(zoomValue).toBeGreaterThan(1);
    const before = zoomValue;
    const plain = new WheelEvent("wheel", { deltaY: -100, cancelable: true, bubbles: true });
    host.dispatchEvent(plain);
    expect(plain.defaultPrevented).toBe(false);
    expect(zoomValue).toBe(before);
    host.dispatchEvent(new WheelEvent("wheel", { deltaY: 3, deltaMode: 1, ctrlKey: true, cancelable: true }));
    expect(zoomValue).toBeLessThan(before); // 줄 단위 delta 도 px 로 환산
  });

  it("setDisplayWidth 는 렌더 후 페이지 비율대로 즉시 크기를 바꾼다", async () => {
    const page = {
      getViewport: ({ scale }: { scale: number }) => ({ width: 100 * scale, height: 200 * scale }),
      render: () => ({ promise: Promise.resolve(), cancel: () => undefined }),
    } as unknown as PDFPageProxy;
    const stage = host.querySelector<HTMLElement>(".pdf-stage")!;
    view.setDisplayWidth(300); // 렌더 전에는 비율을 모르므로 무시
    expect(stage.style.width).toBe("");
    await view.render(page, 100);
    view.setDisplayWidth(300, { x: 10, y: 10 });
    expect(stage.style.width).toBe("300px");
    expect(stage.style.height).toBe("600px");
  });
});

// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DRAG_THRESHOLD_PX, PdfCanvasView, classifyGesture } from "../src/sidepanel/pdf_canvas";
import type { NormalizedRect } from "../src/shared/types";

const SIZE = 200;

function pointer(type: string, x: number, y: number): PointerEvent {
  // jsdom 버전에 따라 PointerEvent 가 없을 수 있어 MouseEvent 로 대체한다
  const Ctor = (globalThis.PointerEvent ?? MouseEvent) as typeof MouseEvent;
  const event = new Ctor(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 });
  Object.defineProperty(event, "pointerId", { value: 1 });
  return event as PointerEvent;
}

let host: HTMLElement;
let onCrop: ReturnType<typeof vi.fn<(rect: NormalizedRect) => void>>;
let onRegionClick: ReturnType<typeof vi.fn<(id: string) => void>>;
let view: PdfCanvasView;

function overlay(): HTMLElement {
  return host.querySelector<HTMLElement>(".pdf-overlay")!;
}

beforeEach(() => {
  document.body.innerHTML = `<div id="host"></div>`;
  host = document.getElementById("host")!;
  onCrop = vi.fn<(rect: NormalizedRect) => void>();
  onRegionClick = vi.fn<(id: string) => void>();
  view = new PdfCanvasView(host, onCrop, onRegionClick);
  overlay().getBoundingClientRect = () => ({ left: 0, top: 0, width: SIZE, height: SIZE, right: SIZE, bottom: SIZE, x: 0, y: 0, toJSON: () => ({}) });
  view.setRegions([{ id: "r1", index: 1, label: "이름", rect: { x: 0.25, y: 0.25, w: 0.5, h: 0.25 }, highlighted: false }]);
});

describe("classifyGesture", () => {
  it(`${DRAG_THRESHOLD_PX}px 미만 이동은 클릭, 이상은 드래그`, () => {
    expect(classifyGesture({ x: 0, y: 0 }, { x: 3, y: 4 })).toBe("click");
    expect(classifyGesture({ x: 0, y: 0 }, { x: DRAG_THRESHOLD_PX, y: 0 })).toBe("drag");
  });
});

describe("PdfCanvasView 포인터 제스처", () => {
  const region = (): HTMLElement => overlay().querySelector<HTMLElement>('[data-id="r1"]')!;

  it("기존 영역 위 짧은 클릭은 영역 선택", () => {
    region().dispatchEvent(pointer("pointerdown", 100, 70));
    overlay().dispatchEvent(pointer("pointerup", 102, 71));
    expect(onRegionClick).toHaveBeenCalledWith("r1");
    expect(onCrop).not.toHaveBeenCalled();
  });

  it("기존 영역 위에서 시작한 6px 이상 드래그는 새 영역 크롭", () => {
    region().dispatchEvent(pointer("pointerdown", 60, 60));
    overlay().dispatchEvent(pointer("pointermove", 120, 90));
    overlay().dispatchEvent(pointer("pointerup", 160, 120));
    expect(onRegionClick).not.toHaveBeenCalled();
    expect(onCrop).toHaveBeenCalledTimes(1);
    const rect = onCrop.mock.calls[0]![0] as { x: number; y: number; w: number; h: number };
    expect(rect.x).toBeCloseTo(0.3);
    expect(rect.y).toBeCloseTo(0.3);
    expect(rect.w).toBeCloseTo(0.5);
    expect(rect.h).toBeCloseTo(0.3);
  });

  it("빈 곳 짧은 클릭은 아무 것도 하지 않고, 드래그는 크롭", () => {
    overlay().dispatchEvent(pointer("pointerdown", 10, 10));
    overlay().dispatchEvent(pointer("pointerup", 12, 12));
    expect(onCrop).not.toHaveBeenCalled();
    overlay().dispatchEvent(pointer("pointerdown", 10, 10));
    overlay().dispatchEvent(pointer("pointerup", 50, 40));
    expect(onCrop).toHaveBeenCalledTimes(1);
  });

  it("pointercancel 은 크롭하지 않는다", () => {
    overlay().dispatchEvent(pointer("pointerdown", 10, 10));
    overlay().dispatchEvent(pointer("pointercancel", 80, 80));
    expect(onCrop).not.toHaveBeenCalled();
  });

  it("영역 재렌더링 후에도 키보드 포커스가 같은 영역 버튼에 남는다", () => {
    region().focus();
    view.setRegions([{ id: "r1", index: 1, label: "이름", rect: { x: 0.25, y: 0.25, w: 0.5, h: 0.25 }, highlighted: true }]);
    expect(document.activeElement).toBe(region());
  });

  it("키보드(Enter)로 영역 버튼을 누르면 선택된다", () => {
    region().dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 0 }));
    expect(onRegionClick).toHaveBeenCalledWith("r1");
  });
});

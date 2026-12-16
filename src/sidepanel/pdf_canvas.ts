/**
 * PDF 페이지 캔버스 렌더링 + 드래그 크롭 오버레이 + Ctrl 줌 제스처.
 * 크롭 결과와 기존 영역 표시는 모두 정규화 좌표(INV-4)로 주고받는다.
 *
 * 제스처:
 *  - 드래그           → 새 영역 크롭 (텍스트가 있으면 텍스트 union 박스로 자동 스냅)
 *  - 짧은 클릭        → 기존 영역 선택
 *  - Ctrl+드래그      → 확대/축소 (위·오른쪽 확대, 아래·왼쪽 축소) — 크롭 생성 안 함
 *  - Ctrl+휠          → 확대/축소 (브라우저 페이지 줌은 preventDefault 로 차단)
 */
import type { PDFPageProxy, RenderTask } from "pdfjs-dist";
import { rectFromPoints, snapToTextBounds, type PositionedTextItem } from "../core/pdf_extract";
import type { NormalizedRect } from "../shared/types";
import { zoomFromDrag, zoomFromWheel } from "./zoom";

export interface RegionOverlay {
  id: string;
  index: number;
  label: string;
  rect: NormalizedRect;
  highlighted: boolean;
}

export interface Point {
  x: number;
  y: number;
}

/** Ctrl 줌 제스처 연결부. anchor 는 줌 중심(화면 좌표) */
export interface ZoomHandlers {
  getZoom(): number;
  setZoom(zoom: number, anchor: Point): void;
}

/** 이 거리(CSS px) 미만의 이동은 클릭, 이상은 드래그(새 영역 크롭)로 본다 */
export const DRAG_THRESHOLD_PX = 6;
/** WheelEvent.deltaMode === DOM_DELTA_LINE 일 때 한 줄을 px 로 환산 */
const WHEEL_LINE_PX = 40;

export function classifyGesture(start: Point, end: Point): "click" | "drag" {
  return Math.hypot(end.x - start.x, end.y - start.y) >= DRAG_THRESHOLD_PX ? "drag" : "click";
}

const pct = (v: number): string => `${(v * 100).toFixed(4)}%`;

function placeBox(el: HTMLElement, rect: NormalizedRect): void {
  el.style.left = pct(rect.x);
  el.style.top = pct(rect.y);
  el.style.width = pct(rect.w);
  el.style.height = pct(rect.h);
}

const sameRect = (a: NormalizedRect, b: NormalizedRect): boolean =>
  a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;

const isZoomModifier = (event: { ctrlKey: boolean; metaKey: boolean }): boolean => event.ctrlKey || event.metaKey;

type Gesture =
  | { mode: "crop"; start: Point; regionId: string | null; dragging: boolean }
  | { mode: "zoom"; start: Point; startZoom: number };

export class PdfCanvasView {
  private readonly stage: HTMLDivElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly overlay: HTMLDivElement;
  /** 사용자가 실제로 그리는 사각형(점선) */
  private readonly lasso: HTMLDivElement;
  /** 스냅 결과 미리보기 */
  private readonly draft: HTMLDivElement;
  private renderTask: RenderTask | null = null;
  private gesture: Gesture | null = null;
  private snapItems: readonly PositionedTextItem[] | null = null;
  /** 페이지 높이/폭 비율 (마지막 render 기준) */
  private aspect = 0;

  constructor(
    private readonly host: HTMLElement,
    private readonly onCrop: (rect: NormalizedRect) => void,
    private readonly onRegionClick: (id: string) => void,
    private readonly zoom: ZoomHandlers | null = null,
  ) {
    this.stage = document.createElement("div");
    this.stage.className = "pdf-stage";
    this.canvas = document.createElement("canvas");
    this.overlay = document.createElement("div");
    this.overlay.className = "pdf-overlay";
    this.lasso = document.createElement("div");
    this.lasso.className = "region region-lasso";
    this.lasso.hidden = true;
    this.draft = document.createElement("div");
    this.draft.className = "region region-draft";
    this.draft.hidden = true;
    this.overlay.append(this.lasso, this.draft);
    this.stage.append(this.canvas, this.overlay);
    host.replaceChildren(this.stage);
    this.bindPointer();
    this.bindZoom();
  }

  async render(page: PDFPageProxy, cssWidth: number): Promise<void> {
    const previous = this.renderTask;
    if (previous) {
      // 취소가 끝날 때까지 기다린 뒤 같은 캔버스를 재사용한다 (pdf.js 다중 render 충돌 방지)
      previous.cancel();
      await previous.promise.catch(() => undefined);
    }
    const base = page.getViewport({ scale: 1 });
    const scale = cssWidth / base.width;
    const outputScale = window.devicePixelRatio || 1;
    // M-3: 극단적 종횡비 PDF 의 거대 캔버스 메모리 할당(OOM)을 막기 위해 한 변 최대 8192px 로 제한
    const MAX_CANVAS_DIM = 8192;
    const rawScale = scale * outputScale;
    const maxDim = Math.max(base.width * rawScale, base.height * rawScale, 1);
    const clampedScale = maxDim > MAX_CANVAS_DIM ? rawScale * (MAX_CANVAS_DIM / maxDim) : rawScale;
    const viewport = page.getViewport({ scale: clampedScale });

    this.aspect = base.height / base.width;
    this.canvas.width = Math.max(1, Math.floor(viewport.width));
    this.canvas.height = Math.max(1, Math.floor(viewport.height));
    this.stage.style.width = `${Math.floor(base.width * scale)}px`;
    this.stage.style.height = `${Math.floor(base.height * scale)}px`;

    const task = page.render({ canvas: this.canvas, viewport });
    this.renderTask = task;
    try {
      await task.promise;
    } catch (error) {
      if (error instanceof Error && error.name === "RenderingCancelledException") return;
      throw error;
    } finally {
      if (this.renderTask === task) this.renderTask = null;
    }
  }

  /**
   * 다시 그리기 전, 화면 크기만 즉시 바꿔 줌을 부드럽게 미리 보여준다 (캔버스는 CSS 로 늘어남).
   * anchor 가 있으면 그 화면 지점 아래의 PDF 위치가 제자리에 머물도록 스크롤을 보정한다.
   */
  setDisplayWidth(cssWidth: number, anchor?: Point): void {
    if (this.aspect <= 0 || cssWidth <= 0) return;
    const before = this.stage.getBoundingClientRect();
    const fx = anchor && before.width > 0 ? (anchor.x - before.left) / before.width : 0;
    const fy = anchor && before.height > 0 ? (anchor.y - before.top) / before.height : 0;
    this.stage.style.width = `${Math.floor(cssWidth)}px`;
    this.stage.style.height = `${Math.floor(cssWidth * this.aspect)}px`;
    if (!anchor) return;
    const after = this.stage.getBoundingClientRect();
    this.host.scrollLeft += after.left + fx * after.width - anchor.x;
    this.host.scrollTop += after.top + fy * after.height - anchor.y;
  }

  /** 현재 페이지의 텍스트 아이템 — 크롭 자동 스냅에 사용. null 이면 스냅 안 함 */
  setSnapItems(items: readonly PositionedTextItem[] | null): void {
    this.snapItems = items;
  }

  setRegions(regions: readonly RegionOverlay[]): void {
    const boxes = regions.map((region) => {
      const box = document.createElement("button");
      box.type = "button";
      box.className = region.highlighted ? "region region-active" : "region";
      box.title = region.label;
      box.dataset.id = region.id;
      const badge = document.createElement("span");
      badge.className = "region-badge";
      badge.textContent = String(region.index);
      box.appendChild(badge);
      placeBox(box, region.rect);
      return box;
    });
    const active = document.activeElement;
    const focusedId = active instanceof HTMLElement && this.overlay.contains(active) ? active.dataset.id : undefined;
    this.overlay.replaceChildren(this.lasso, this.draft, ...boxes);
    // 키보드 사용자가 영역 버튼을 선택한 경우 같은 영역으로 포커스를 복원한다
    if (focusedId) boxes.find((b) => b.dataset.id === focusedId)?.focus();
  }

  clear(): void {
    this.renderTask?.cancel();
    this.canvas.width = 0;
    this.canvas.height = 0;
    this.aspect = 0;
    this.stage.style.width = "0";
    this.stage.style.height = "0";
    this.snapItems = null;
    this.setRegions([]);
  }

  /** 해당 영역 박스를 PDF 스크롤 영역 안으로 가져온다 */
  revealRegion(id: string): void {
    const box = [...this.overlay.querySelectorAll<HTMLElement>(".region[data-id]")].find((b) => b.dataset.id === id);
    box?.scrollIntoView?.({ block: "nearest", inline: "nearest", behavior: "smooth" });
  }

  private toNormalized(point: Point): Point {
    const box = this.overlay.getBoundingClientRect();
    return {
      x: box.width > 0 ? (point.x - box.left) / box.width : 0,
      y: box.height > 0 ? (point.y - box.top) / box.height : 0,
    };
  }

  private snap(rect: NormalizedRect): NormalizedRect {
    return this.snapItems ? snapToTextBounds(this.snapItems, rect) : rect;
  }

  private hideDraft(): void {
    this.lasso.hidden = true;
    this.draft.hidden = true;
    this.overlay.classList.remove("cropping", "zooming");
  }

  private showDraft(start: Point, point: Point): void {
    const raw = rectFromPoints(this.toNormalized(start), this.toNormalized(point), 0);
    this.lasso.hidden = !raw;
    this.draft.hidden = !raw;
    if (!raw) return;
    const snapped = this.snap(raw);
    placeBox(this.lasso, raw);
    placeBox(this.draft, snapped);
    this.draft.classList.toggle("snapped", !sameRect(raw, snapped));
  }

  /**
   * 제스처: 어디서 시작하든(기존 영역 박스 위 포함) DRAG_THRESHOLD_PX 이상 움직이면 새 영역 크롭,
   * 그보다 짧으면 클릭 — 시작점이 기존 영역이면 그 영역을 선택한다. Ctrl 을 누른 채 시작하면 줌.
   */
  private bindPointer(): void {
    this.overlay.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      event.preventDefault(); // 텍스트 선택·버튼 포커스 이동 방지
      const start = { x: event.clientX, y: event.clientY };
      this.hideDraft();
      this.overlay.setPointerCapture?.(event.pointerId);
      if (this.zoom && isZoomModifier(event)) {
        this.gesture = { mode: "zoom", start, startZoom: this.zoom.getZoom() };
        this.overlay.classList.add("zooming");
        return;
      }
      const region = (event.target as HTMLElement).closest<HTMLElement>(".region[data-id]");
      this.gesture = { mode: "crop", start, regionId: region?.dataset.id ?? null, dragging: false };
    });

    this.overlay.addEventListener("pointermove", (event) => {
      const gesture = this.gesture;
      if (!gesture) {
        this.overlay.classList.toggle("zoom-ready", this.zoom !== null && isZoomModifier(event));
        return;
      }
      const point = { x: event.clientX, y: event.clientY };
      if (gesture.mode === "zoom") {
        this.zoom?.setZoom(zoomFromDrag(gesture.startZoom, point.x - gesture.start.x, point.y - gesture.start.y), gesture.start);
        return;
      }
      if (!gesture.dragging && classifyGesture(gesture.start, point) === "drag") {
        gesture.dragging = true;
        this.overlay.classList.add("cropping");
      }
      if (gesture.dragging) this.showDraft(gesture.start, point);
    });

    const finish = (event: PointerEvent): void => {
      const gesture = this.gesture;
      if (!gesture) return;
      this.gesture = null;
      this.hideDraft();
      if (this.overlay.hasPointerCapture?.(event.pointerId)) this.overlay.releasePointerCapture(event.pointerId);
      if (event.type !== "pointerup" || gesture.mode === "zoom") return;
      const end = { x: event.clientX, y: event.clientY };
      if (classifyGesture(gesture.start, end) === "click") {
        if (gesture.regionId) this.onRegionClick(gesture.regionId);
        return;
      }
      const rect = rectFromPoints(this.toNormalized(gesture.start), this.toNormalized(end));
      if (rect) this.onCrop(this.snap(rect));
    };
    this.overlay.addEventListener("pointerup", finish);
    this.overlay.addEventListener("pointercancel", finish);
    this.overlay.addEventListener("pointerleave", () => {
      if (!this.gesture) this.overlay.classList.remove("zoom-ready");
    });

    // 키보드(Enter/Space)로 영역 버튼을 누른 경우 — 마우스 클릭(detail>0)은 위 제스처가 처리
    this.overlay.addEventListener("click", (event) => {
      if (event.detail !== 0) return;
      const region = (event.target as HTMLElement).closest<HTMLElement>(".region[data-id]");
      if (region?.dataset.id) this.onRegionClick(region.dataset.id);
    });
  }

  private bindZoom(): void {
    const zoom = this.zoom;
    if (!zoom) return;
    // passive:false — Ctrl+휠의 브라우저 기본 페이지 줌을 막아야 한다
    this.host.addEventListener(
      "wheel",
      (event) => {
        if (!isZoomModifier(event)) return;
        event.preventDefault();
        const deltaY = event.deltaMode === 1 ? event.deltaY * WHEEL_LINE_PX : event.deltaY;
        zoom.setZoom(zoomFromWheel(zoom.getZoom(), deltaY), { x: event.clientX, y: event.clientY });
      },
      { passive: false },
    );
  }
}

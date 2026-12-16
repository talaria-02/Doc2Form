/**
 * 구조화 문서(Word/한글) 인터랙티브 뷰: 본문 문단과 표를 HTML 로 렌더링하고,
 * 표 셀/문단 클릭(또는 Enter·Space)으로 DocTarget 을 알린다. 매핑된 위치에는 필드 번호 배지를 단다.
 * 문서 텍스트는 textContent 로만 넣는다 (HTML 해석 없음 — 파일 내용으로 인한 XSS 차단).
 */
import { describeDocTarget, docTargetKey, type StructuredDoc } from "../core/doc_model";
import type { DocTarget } from "../shared/types";
import type { Point, ZoomHandlers } from "./pdf_canvas";
import { zoomFromDrag, zoomFromWheel } from "./zoom";

export interface DocMark {
  id: string;
  index: number;
  label: string;
  target: DocTarget;
  highlighted: boolean;
}

const BASE_FONT_PX = 12.5;
const WHEEL_LINE_PX = 40;

export class DocView {
  private readonly page: HTMLDivElement;
  private readonly targets = new Map<string, { el: HTMLElement; target: DocTarget }>();
  private markedKeys: string[] = [];
  private zoomGesture: { start: Point; startZoom: number } | null = null;

  constructor(
    private readonly host: HTMLElement,
    private readonly onTargetClick: (target: DocTarget) => void,
    private readonly zoom: ZoomHandlers | null = null,
  ) {
    this.page = document.createElement("div");
    this.page.className = "doc-page";
    host.replaceChildren(this.page);
    this.bindEvents();
  }

  render(doc: StructuredDoc): void {
    this.targets.clear();
    this.markedKeys = [];
    this.page.replaceChildren(
      ...doc.blocks.map((block, blockIndex) =>
        block.kind === "paragraph" ? this.renderParagraph(block.text, blockIndex) : this.renderTable(block.table.tableIndex, block.table.rows),
      ),
    );
  }

  clear(): void {
    this.targets.clear();
    this.markedKeys = [];
    this.page.replaceChildren();
  }

  /** 매핑 배지·선택 강조만 갱신 (문서 DOM 은 유지) */
  setMarks(marks: readonly DocMark[]): void {
    for (const key of this.markedKeys) {
      const el = this.targets.get(key)?.el;
      if (!el) continue;
      el.classList.remove("doc-mapped", "doc-active");
      el.querySelector(":scope > .doc-badge")?.remove();
    }
    this.markedKeys = [];
    for (const mark of marks) {
      const key = docTargetKey(mark.target);
      const el = this.targets.get(key)?.el;
      if (!el) continue;
      el.classList.add("doc-mapped");
      el.classList.toggle("doc-active", mark.highlighted);
      const badge = Object.assign(document.createElement("span"), { className: "doc-badge", textContent: String(mark.index), title: mark.label });
      badge.setAttribute("aria-hidden", "true");
      el.prepend(badge);
      this.markedKeys.push(key);
    }
  }

  reveal(target: DocTarget): void {
    this.targets.get(docTargetKey(target))?.el.scrollIntoView?.({ block: "nearest", inline: "nearest", behavior: "smooth" });
  }

  setZoom(zoom: number): void {
    this.page.style.fontSize = `${(BASE_FONT_PX * zoom).toFixed(2)}px`;
  }

  private register(el: HTMLElement, target: DocTarget, text: string): void {
    const key = docTargetKey(target);
    el.dataset.key = key;
    el.tabIndex = 0;
    el.setAttribute("role", "button");
    el.setAttribute("aria-label", `${describeDocTarget(target)}: ${text.trim() || "빈 칸"} — 눌러서 필드로 추가`);
    el.title = `${describeDocTarget(target)} — 클릭하면 필드로 추가/선택`;
    this.targets.set(key, { el, target });
  }

  private renderParagraph(text: string, blockIndex: number): HTMLElement {
    const p = document.createElement("p");
    p.className = text.trim() ? "doc-para" : "doc-para empty";
    const span = Object.assign(document.createElement("span"), { className: "doc-text", textContent: text });
    p.append(span);
    this.register(p, { kind: "block", blockIndex }, text);
    return p;
  }

  private renderTable(tableIndex: number, rows: StructuredDoc["tables"][number]["rows"]): HTMLElement {
    const table = document.createElement("table");
    table.className = "doc-table";
    const caption = Object.assign(document.createElement("caption"), { textContent: `표 ${tableIndex + 1}` });
    const body = document.createElement("tbody");
    rows.forEach((row, rowIndex) => {
      const tr = document.createElement("tr");
      row.forEach((cell, colIndex) => {
        const td = document.createElement("td");
        if (cell.colSpan > 1) td.colSpan = cell.colSpan;
        if (cell.rowSpan > 1) td.rowSpan = cell.rowSpan;
        td.append(Object.assign(document.createElement("span"), { className: "doc-text", textContent: cell.text }));
        this.register(td, { kind: "cell", tableIndex, rowIndex, colIndex }, cell.text);
        tr.append(td);
      });
      body.append(tr);
    });
    table.append(caption, body);
    const wrap = document.createElement("div");
    wrap.className = "doc-table-wrap";
    wrap.append(table);
    return wrap;
  }

  private targetOf(node: EventTarget | null): DocTarget | null {
    const el = node instanceof Element ? node.closest<HTMLElement>("[data-key]") : null;
    return el?.dataset.key ? (this.targets.get(el.dataset.key)?.target ?? null) : null;
  }

  private bindEvents(): void {
    this.page.addEventListener("click", (event) => {
      if (this.zoomGesture || event.ctrlKey || event.metaKey) return;
      const target = this.targetOf(event.target);
      if (target) this.onTargetClick(target);
    });
    this.page.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      const target = this.targetOf(event.target);
      if (!target) return;
      event.preventDefault();
      this.onTargetClick(target);
    });
    const zoom = this.zoom;
    if (!zoom) return;
    this.host.addEventListener(
      "wheel",
      (event) => {
        if (!event.ctrlKey && !event.metaKey) return;
        event.preventDefault();
        const deltaY = event.deltaMode === 1 ? event.deltaY * WHEEL_LINE_PX : event.deltaY;
        zoom.setZoom(zoomFromWheel(zoom.getZoom(), deltaY), { x: event.clientX, y: event.clientY });
      },
      { passive: false },
    );
    this.host.addEventListener("pointerdown", (event) => {
      if (!event.ctrlKey && !event.metaKey) {
        // 이전 줌 제스처가 host 밖에서 끝나 pointerup 을 못 받았어도 다음 클릭은 정상 동작
        this.zoomGesture = null;
        this.host.classList.remove("zooming");
        return;
      }
      if (event.button !== 0) return;
      event.preventDefault();
      this.zoomGesture = { start: { x: event.clientX, y: event.clientY }, startZoom: zoom.getZoom() };
      this.host.classList.add("zooming");
      this.host.setPointerCapture?.(event.pointerId);
    });
    this.host.addEventListener("pointermove", (event) => {
      const g = this.zoomGesture;
      if (g) zoom.setZoom(zoomFromDrag(g.startZoom, event.clientX - g.start.x, event.clientY - g.start.y), g.start);
    });
    const end = (event: PointerEvent): void => {
      if (!this.zoomGesture) return;
      if (this.host.hasPointerCapture?.(event.pointerId)) this.host.releasePointerCapture(event.pointerId);
      this.host.classList.remove("zooming");
      // click 이벤트가 pointerup 직후 발생하므로 한 틱 뒤에 해제해 셀 추가를 막는다
      window.setTimeout(() => (this.zoomGesture = null), 0);
    };
    this.host.addEventListener("pointerup", end);
    this.host.addEventListener("pointercancel", end);
  }
}

/**
 * PDF.js 문서 세션: 로컬 번들 worker 로 PDF 를 열고 페이지별 텍스트 레이어를 캐시한다.
 * INV-1: worker 는 Vite 가 dist/assets 로 복사한 로컬 파일만 사용하며 외부 CDN 을 쓰지 않는다.
 */
import { GlobalWorkerOptions, getDocument, type PDFDocumentLoadingTask, type PDFDocumentProxy, type PDFPageProxy } from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { readPageTextLayer, type PageTextLayer } from "../core/pdf_page";
import type { PositionedTextItem } from "../core/pdf_extract";

GlobalWorkerOptions.workerSrc = workerUrl;

export class PdfSession {
  private readonly layers = new Map<number, PageTextLayer>();

  private constructor(
    private readonly task: PDFDocumentLoadingTask,
    private readonly doc: PDFDocumentProxy,
    readonly fileName: string,
  ) {}

  static async open(data: ArrayBuffer, fileName: string): Promise<PdfSession> {
    // CJK 비내장 CMap·표준 폰트·wasm 디코더는 dist/pdfjs/ 에 로컬 번들된 확장 내부 리소스만 사용 (INV-1)
    const local = (dir: string): string => chrome.runtime.getURL(`pdfjs/${dir}/`);
    const task = getDocument({
      data: new Uint8Array(data),
      enableXfa: false,
      verbosity: 0,
      cMapUrl: local("cmaps"),
      cMapPacked: true,
      standardFontDataUrl: local("standard_fonts"),
      wasmUrl: local("wasm"),
      iccUrl: local("iccs"),
    });
    const doc = await task.promise;
    return new PdfSession(task, doc, fileName);
  }

  get pageCount(): number {
    return this.doc.numPages;
  }

  getPage(pageNumber: number): Promise<PDFPageProxy> {
    return this.doc.getPage(pageNumber);
  }

  async getTextLayer(pageNumber: number): Promise<PageTextLayer> {
    const cached = this.layers.get(pageNumber);
    if (cached) return cached;
    const layer = await readPageTextLayer(await this.getPage(pageNumber));
    this.layers.set(pageNumber, layer);
    return layer;
  }

  /** 주어진 페이지들의 텍스트 레이어를 미리 읽어둔다 (범위 밖 페이지는 무시) */
  async preload(pages: Iterable<number>): Promise<void> {
    const valid = [...new Set(pages)].filter((p) => Number.isInteger(p) && p >= 1 && p <= this.pageCount);
    await Promise.all(valid.map((p) => this.getTextLayer(p)));
  }

  /** 캐시된 페이지 아이템 조회 (preview.ts 의 PageItemsLookup) */
  readonly lookup = (pageNumber: number): readonly PositionedTextItem[] | undefined =>
    this.layers.get(pageNumber)?.items;

  async destroy(): Promise<void> {
    this.layers.clear();
    await this.task.destroy();
  }
}

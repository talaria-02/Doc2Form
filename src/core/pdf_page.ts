/**
 * PDF.js PDFPageProxy → 정규화 텍스트 아이템 어댑터.
 * PDF.js 를 import 하지 않고 구조적 타입만 사용하므로 Side Panel(브라우저)과 Node 테스트에서 공용으로 쓴다.
 */
import { isScannedPage, toPositionedItems, type PageViewportLike, type PositionedTextItem, type RawTextItem } from "./pdf_extract";

export interface PdfPageLike {
  getViewport(params: { scale: number }): PageViewportLike;
  getTextContent(): Promise<{ items: readonly unknown[] }>;
}

export interface PageTextLayer {
  items: PositionedTextItem[];
  /** INV-5: 의미 있는 텍스트 아이템이 0개 */
  scanned: boolean;
}

function isRawTextItem(value: unknown): value is RawTextItem {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Partial<RawTextItem>;
  return (
    typeof v.str === "string" &&
    Array.isArray(v.transform) &&
    typeof v.width === "number" &&
    typeof v.height === "number"
  );
}

/** scale 1.0 뷰포트 기준으로 페이지 텍스트를 정규화 좌표로 수집 */
export async function readPageTextLayer(page: PdfPageLike): Promise<PageTextLayer> {
  const viewport = page.getViewport({ scale: 1.0 });
  const content = await page.getTextContent();
  const raw = content.items.filter(isRawTextItem);
  return { items: toPositionedItems(raw, viewport), scanned: isScannedPage(raw) };
}

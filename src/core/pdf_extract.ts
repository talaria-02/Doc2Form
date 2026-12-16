/**
 * PDF.js 텍스트 아이템 → 정규화 좌표 변환, 영역 필터링, 읽기 순서 조립.
 * Chrome/PDF.js 런타임에 의존하지 않는 순수 로직이다.
 *
 * 좌표계: PDF 내부(item.transform)는 좌하단 원점이므로 viewport.transform 과 곱해
 * 좌상단 원점 뷰포트 좌표로 바꾼 뒤 viewport 크기로 나눠 [0, 1] 로 정규화한다.
 */
import type { NormalizedRect } from "../shared/types";

/** PDF.js TextItem 의 필요한 부분집합 */
export interface RawTextItem {
  str: string;
  transform: number[]; // [a, b, c, d, e, f]
  width: number;
  height: number;
}

/** PDF.js PageViewport 의 필요한 부분집합 */
export interface PageViewportLike {
  width: number;
  height: number;
  transform: number[];
}

/** 정규화(좌상단 원점) 박스를 가진 텍스트 아이템 */
export interface PositionedTextItem {
  str: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  cx: number;
  cy: number;
}

export interface AssembleOptions {
  /** 줄 사이 구분자. 기본 " " (단일 input 용), textarea 용은 "\n" */
  lineSeparator?: string;
}

const LINE_TOLERANCE_RATIO = 0.5; // 평균 글자 높이 대비 같은 줄 판정
const SPACE_GAP_RATIO = 0.25; // 평균 글자 폭 대비 공백 삽입 판정
const MIN_OVERLAP_RATIO = 0.5; // 아이템 면적 대비 겹침 비율
const MIN_RECT_SIZE = 1e-4;

/** PDF.js Util.transform 과 동일한 2D 아핀 행렬 곱 */
export function multiplyTransform(m1: readonly number[], m2: readonly number[]): number[] {
  const [a1 = 0, b1 = 0, c1 = 0, d1 = 0, e1 = 0, f1 = 0] = m1;
  const [a2 = 0, b2 = 0, c2 = 0, d2 = 0, e2 = 0, f2 = 0] = m2;
  return [
    a1 * a2 + c1 * b2,
    b1 * a2 + d1 * b2,
    a1 * c2 + c1 * d2,
    b1 * c2 + d1 * d2,
    a1 * e2 + c1 * f2 + e1,
    b1 * e2 + d1 * f2 + f1,
  ];
}

function isNonEmpty(item: RawTextItem): boolean {
  return typeof item.str === "string" && item.str.trim().length > 0;
}

/**
 * 단일 아이템을 정규화 박스로 변환.
 * 텍스트 진행 방향 (a,b) 와 글자 높이 방향 (c,d) 로 네 꼭짓점을 구해 축 정렬 박스를 만든다
 * → 페이지 /Rotate 90·180·270 이나 회전된 텍스트에서도 박스가 올바른 위치를 덮는다.
 */
export function positionItem(item: RawTextItem, viewport: PageViewportLike): PositionedTextItem {
  const tx = multiplyTransform(viewport.transform, item.transform);
  const [a = 0, b = 0, c = 0, d = 0, x = 0, y = 0] = tx;
  const [va = 1, vb = 0] = viewport.transform;
  const scale = Math.hypot(va, vb) || 1;

  const runLength = Math.hypot(a, b);
  const [ux, uy] = runLength > 0 ? [a / runLength, b / runLength] : [1, 0];
  const width = item.width * scale;
  const along = [ux * width, uy * width] as const;
  // (c,d) 는 baseline 에서 글자 위쪽을 향하는 벡터. 0이면 진행 방향의 수직(위쪽)으로 item.height 를 사용
  const up = Math.hypot(c, d) > 0 ? ([c, d] as const) : ([uy * item.height * scale, -ux * item.height * scale] as const);

  const xs = [x, x + along[0], x + up[0], x + along[0] + up[0]];
  const ys = [y, y + along[1], y + up[1], y + along[1] + up[1]];
  const x1 = Math.min(...xs) / viewport.width;
  const x2 = Math.max(...xs) / viewport.width;
  const y1 = Math.min(...ys) / viewport.height;
  const y2 = Math.max(...ys) / viewport.height;
  return { str: item.str, x1, y1, x2, y2, cx: (x1 + x2) / 2, cy: (y1 + y2) / 2 };
}

/** 빈 문자열/공백 아이템을 제외하고 정규화 좌표로 변환 */
export function toPositionedItems(
  items: readonly RawTextItem[],
  viewport: PageViewportLike,
): PositionedTextItem[] {
  return items.filter(isNonEmpty).map((item) => positionItem(item, viewport));
}

/** INV-5: 의미 있는 텍스트 아이템이 0개이면 스캔 PDF 로 판정 */
export function isScannedPage(items: readonly { str: string }[]): boolean {
  return !items.some((item) => typeof item.str === "string" && item.str.trim().length > 0);
}

/** INV-4: 정규화 사각형 유효성 검사 */
export function isValidRect(rect: NormalizedRect): boolean {
  const values = [rect.x, rect.y, rect.w, rect.h];
  if (!values.every((v) => typeof v === "number" && Number.isFinite(v))) return false;
  const eps = 1e-9;
  return (
    rect.x >= 0 &&
    rect.y >= 0 &&
    rect.x < 1 &&
    rect.y < 1 &&
    rect.w > 0 &&
    rect.h > 0 &&
    rect.x + rect.w <= 1 + eps &&
    rect.y + rect.h <= 1 + eps
  );
}

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));

/** 드래그 두 점(정규화 좌표, 순서 무관)을 [0,1] 범위로 잘라 사각형 생성. 너무 작으면 null */
export function rectFromPoints(
  a: { x: number; y: number },
  b: { x: number; y: number },
  minSize = 0.005,
): NormalizedRect | null {
  const left = clamp01(Math.min(a.x, b.x));
  const top = clamp01(Math.min(a.y, b.y));
  const right = clamp01(Math.max(a.x, b.x));
  const bottom = clamp01(Math.max(a.y, b.y));
  const w = right - left;
  const h = bottom - top;
  if (w < Math.max(minSize, MIN_RECT_SIZE) || h < Math.max(minSize, MIN_RECT_SIZE)) return null;
  return { x: left, y: top, w, h };
}

function overlapRatio(item: PositionedTextItem, rect: NormalizedRect): number {
  const area = (item.x2 - item.x1) * (item.y2 - item.y1);
  if (area <= 0) return 0;
  const ix = Math.max(0, Math.min(item.x2, rect.x + rect.w) - Math.max(item.x1, rect.x));
  const iy = Math.max(0, Math.min(item.y2, rect.y + rect.h) - Math.max(item.y1, rect.y));
  return (ix * iy) / area;
}

function centerInside(item: PositionedTextItem, rect: NormalizedRect): boolean {
  return (
    item.cx >= rect.x && item.cx <= rect.x + rect.w && item.cy >= rect.y && item.cy <= rect.y + rect.h
  );
}

/** 중심점 포함 또는 면적 50% 이상 겹침인 아이템만 채택 */
export function selectItemsInRect(
  items: readonly PositionedTextItem[],
  rect: NormalizedRect,
): PositionedTextItem[] {
  return items.filter(
    (item) => centerInside(item, rect) || overlapRatio(item, rect) >= MIN_OVERLAP_RATIO,
  );
}

function average(values: readonly number[]): number {
  return values.length === 0 ? 0 : values.reduce((s, v) => s + v, 0) / values.length;
}

/** cy 기준으로 같은 줄을 묶고 각 줄을 x 오름차순 정렬 */
export function groupIntoLines(items: readonly PositionedTextItem[]): PositionedTextItem[][] {
  if (items.length === 0) return [];
  const tolerance = average(items.map((i) => i.y2 - i.y1)) * LINE_TOLERANCE_RATIO;
  const sorted = [...items].sort((a, b) => a.cy - b.cy);

  const lines: { cy: number; items: PositionedTextItem[] }[] = [];
  for (const item of sorted) {
    const last = lines[lines.length - 1];
    if (last && Math.abs(item.cy - last.cy) <= tolerance) {
      const merged = [...last.items, item];
      lines[lines.length - 1] = { cy: average(merged.map((i) => i.cy)), items: merged };
    } else {
      lines.push({ cy: item.cy, items: [item] });
    }
  }
  return lines.map((line) => [...line.items].sort((a, b) => a.x1 - b.x1));
}

function averageCharWidth(items: readonly PositionedTextItem[]): number {
  const widths = items
    .filter((i) => i.str.length > 0)
    .map((i) => (i.x2 - i.x1) / i.str.length);
  return average(widths);
}

function joinLine(line: readonly PositionedTextItem[], charWidth: number): string {
  let text = "";
  line.forEach((item, index) => {
    const prev = index > 0 ? line[index - 1] : undefined;
    if (prev) {
      const gap = item.x1 - prev.x2;
      const alreadySpaced = /\s$/.test(text) || /^\s/.test(item.str);
      if (!alreadySpaced && gap >= charWidth * SPACE_GAP_RATIO) text += " ";
    }
    text += item.str;
  });
  return text.trim();
}

/** 선택된 아이템을 읽기 순서대로 문자열로 조립 */
export function assembleText(
  items: readonly PositionedTextItem[],
  options: AssembleOptions = {},
): string {
  const separator = options.lineSeparator ?? " ";
  const charWidth = averageCharWidth(items);
  return groupIntoLines(items)
    .map((line) => joinLine(line, charWidth))
    .filter((line) => line.length > 0)
    .join(separator);
}

/** 스냅 시 텍스트 union 박스 바깥으로 두는 여백 (정규화 좌표, A4 기준 약 2.4pt) */
export const SNAP_PADDING = 0.004;

/**
 * 대충 그린 사각형을 그 안의 텍스트(추출 대상과 동일 기준: 중심 포함 또는 면적 50% 이상 겹침)의
 * union bounding box + padding 으로 보정한다. 대상 텍스트가 0개면 원래 rect 를 그대로 돌려준다.
 * 결과는 항상 [0,1] 안으로 잘린 유효한 NormalizedRect 이다 (INV-4).
 */
export function snapToTextBounds(
  items: readonly PositionedTextItem[],
  rect: NormalizedRect,
  padding = SNAP_PADDING,
): NormalizedRect {
  if (!isValidRect(rect)) return rect;
  const picked = selectItemsInRect(items, rect);
  if (picked.length === 0) return rect;
  const left = clamp01(Math.min(...picked.map((i) => i.x1)) - padding);
  const top = clamp01(Math.min(...picked.map((i) => i.y1)) - padding);
  const right = clamp01(Math.max(...picked.map((i) => i.x2)) + padding);
  const bottom = clamp01(Math.max(...picked.map((i) => i.y2)) + padding);
  const snapped = { x: left, y: top, w: right - left, h: bottom - top };
  return isValidRect(snapped) ? snapped : rect;
}

/** 영역 필터링 + 조립을 한 번에 수행 */
export function extractTextInRect(
  items: readonly PositionedTextItem[],
  rect: NormalizedRect,
  options: AssembleOptions = {},
): string {
  if (!isValidRect(rect)) return "";
  return assembleText(selectItemsInRect(items, rect), options);
}

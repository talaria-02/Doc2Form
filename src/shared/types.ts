/** 좌상단 원점 기준 [0.0, 1.0] 정규화 사각형 (INV-4) */
export interface NormalizedRect {
  x: number; // left   (0 <= x < 1)
  y: number; // top    (0 <= y < 1)
  w: number; // width  (0 < w <= 1 - x)
  h: number; // height (0 < h <= 1 - y)
}

export type TransformKind =
  | "trim" // 앞뒤 공백 제거 + 연속 공백 1칸 (기본값)
  | "digits_only" // 숫자와 소수점/하이픈만 유지
  | "no_spaces" // 모든 공백 제거
  | "date_iso" // "2026. 12. 14" / "2026년 12월 14일" -> "2026-12-14"
  | "split_1" // 구분자(-, @, /, .) 기준 1번째 조각 (예: 전화 앞자리 / 이메일 ID)
  | "split_2" // 구분자 기준 2번째 조각 (예: 전화 가운데 / 이메일 도메인)
  | "split_3"; // 구분자 기준 3번째 조각 (예: 전화 뒷자리 / 사업자 뒷자리)

export const TRANSFORM_KINDS: readonly TransformKind[] = [
  "trim",
  "digits_only",
  "no_spaces",
  "date_iso",
  "split_1",
  "split_2",
  "split_3",
];

/**
 * 구조화 문서(Word .docx / 한글 .hwpx·.hwp)의 값 위치.
 *  - cell : 문서 순서상 tableIndex 번째 표의 rowIndex 행, colIndex 번째 셀(행 안의 물리 셀 순서, 0-based)
 *  - block: 본문 최상위 블록(문단·표) 순서 blockIndex (0-based) 의 문단
 */
export type DocTarget =
  | { kind: "cell"; tableIndex: number; rowIndex: number; colIndex: number }
  | { kind: "block"; blockIndex: number };

export interface FieldMapping {
  id: string;
  label: string;
  page: number; // 1-based
  rect: NormalizedRect;
  selector: string | null;
  selectorHint?: string;
  /** CSS selector 가 깨졌을 때 라벨/aria-label/placeholder 기반 자동 복구용 앵커 */
  labelAnchor?: string;
  transform: TransformKind;
  /** 있으면 구조화 문서 필드 (page/rect 는 호환용 자리표시값). 없으면 기존 PDF 영역 필드 */
  docTarget?: DocTarget;
}

/** 구조화 문서 필드의 page/rect 자리표시값 (INV-4 유효 범위 유지) */
export const DOC_PLACEHOLDER_RECT: NormalizedRect = { x: 0, y: 0, w: 1, h: 1 };

export interface AutofillTemplate {
  id: string;
  name: string;
  urlPattern: string;
  fields: FieldMapping[];
  createdAt: string;
  updatedAt: string;
}

export type FieldPreviewStatus = "ready" | "empty_text" | "no_selector" | "page_out_of_range" | "source_mismatch";

export interface FieldFillPreview {
  fieldId: string;
  label: string;
  selector: string | null;
  extractedText: string;
  status: FieldPreviewStatus;
}

export interface FillExecutionResult {
  filledCount: number;
  missingSelectors: { fieldId: string; label: string; selector: string }[];
  failedFields: { fieldId: string; label: string; reason: string }[];
  canUndo: boolean;
}

/** Side Panel → Content Script 로 전달되는 주입 단위 */
export interface FillItem {
  fieldId: string;
  label: string;
  selector: string;
  labelAnchor?: string;
  value: string;
}

/** INV-5 안내 문구 (단일 정의) */
export const SCANNED_PDF_WARNING = "텍스트 레이어가 없는 스캔 PDF입니다 (v1은 디지털 PDF만 지원)";

export function isTransformKind(v: unknown): v is TransformKind {
  return typeof v === "string" && (TRANSFORM_KINDS as readonly string[]).includes(v);
}

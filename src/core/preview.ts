/**
 * 필드 미리보기/상태 계산과 주입 계획 수립 (Chrome 비의존 순수 로직).
 * 값의 출처는 FieldTextSource 로 추상화한다: PDF(페이지+정규화 영역) 또는 구조화 문서(docTarget).
 */
import { t, type I18nKey } from "../shared/i18n";
import type { FieldFillPreview, FieldMapping, FillItem } from "../shared/types";
import { extractDocText, type StructuredDoc } from "./doc_model";
import { extractTextInRect, type PositionedTextItem } from "./pdf_extract";
import { applyTransform } from "./postprocess";

export type PageItemsLookup = (page: number) => readonly PositionedTextItem[] | undefined;

export type SourceResult = { ok: true; text: string } | { ok: false; status: "page_out_of_range" | "source_mismatch" };

/** 필드 → 원문 텍스트 (전처리 전) */
export type FieldTextSource = (field: FieldMapping) => SourceResult;

/** PDF 출처: 구조화 문서 필드(docTarget)는 형식 불일치 */
export function pdfSource(pageCount: number, lookup: PageItemsLookup): FieldTextSource {
  return (field) => {
    if (field.docTarget) return { ok: false, status: "source_mismatch" };
    const items = field.page >= 1 && field.page <= pageCount ? lookup(field.page) : undefined;
    return items ? { ok: true, text: extractTextInRect(items, field.rect) } : { ok: false, status: "page_out_of_range" };
  };
}

/** 구조화 문서 출처: PDF 영역 필드는 형식 불일치, 문서에 없는 위치는 범위 밖 */
export function docSource(doc: StructuredDoc): FieldTextSource {
  return (field) => {
    if (!field.docTarget) return { ok: false, status: "source_mismatch" };
    const text = extractDocText(doc, field.docTarget);
    return text === null ? { ok: false, status: "page_out_of_range" } : { ok: true, text };
  };
}

/** 상태 우선순위: source_mismatch/page_out_of_range → empty_text → no_selector → ready */
export function previewFrom(field: FieldMapping, source: FieldTextSource): FieldFillPreview {
  const base = { fieldId: field.id, label: field.label, selector: field.selector };
  const result = source(field);
  if (!result.ok) return { ...base, extractedText: "", status: result.status };
  const extractedText = applyTransform(result.text, field.transform);
  if (extractedText === "") return { ...base, extractedText, status: "empty_text" };
  if (!field.selector) return { ...base, extractedText, status: "no_selector" };
  return { ...base, extractedText, status: "ready" };
}

export function buildPreview(field: FieldMapping, pageCount: number, lookup: PageItemsLookup): FieldFillPreview {
  return previewFrom(field, pdfSource(pageCount, lookup));
}

export interface FillPlan {
  items: FillItem[];
  skipped: FieldFillPreview[];
}

export function fillPlanFrom(fields: readonly FieldMapping[], source: FieldTextSource): FillPlan {
  const items: FillItem[] = [];
  const skipped: FieldFillPreview[] = [];
  for (const field of fields) {
    const p = previewFrom(field, source);
    if (p.status === "ready" && p.selector) {
      items.push({
        fieldId: p.fieldId,
        label: p.label,
        selector: p.selector,
        ...(field.labelAnchor ? { labelAnchor: field.labelAnchor } : {}),
        value: p.extractedText,
      });
    } else {
      skipped.push(p);
    }
  }
  return { items, skipped };
}

export function buildFillPlan(fields: readonly FieldMapping[], pageCount: number, lookup: PageItemsLookup): FillPlan {
  return fillPlanFrom(fields, pdfSource(pageCount, lookup));
}

const STATUS_KEY: Record<FieldFillPreview["status"], I18nKey> = {
  ready: "status_ready",
  empty_text: "status_empty_text",
  no_selector: "status_no_selector",
  page_out_of_range: "status_page_out_of_range",
  source_mismatch: "status_source_mismatch",
};

export function describeStatus(status: FieldFillPreview["status"]): string {
  return t(STATUS_KEY[status]);
}

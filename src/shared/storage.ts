/**
 * 템플릿 저장소: chrome.storage.local CRUD + JSON 내보내기/불러오기.
 * 모든 변경 함수는 새 배열/객체를 반환한다(불변). 저장소 접근은 StorageAreaLike 로 주입받아 테스트 가능하게 한다.
 */
import { isValidRect } from "../core/pdf_extract";
import { isLocalePref, type LocalePref } from "./i18n";
import {
  DOC_PLACEHOLDER_RECT,
  isTransformKind,
  type AutofillTemplate,
  type DocTarget,
  type FieldMapping,
  type NormalizedRect,
} from "./types";

export const STORAGE_KEY = "autofillTemplates";
export const EXPORT_FORMAT_VERSION = 1;
export const MAX_IMPORT_TEXT_BYTES = 2 * 1024 * 1024;
export const MAX_TEMPLATES = 200;
export const MAX_FIELDS_PER_TEMPLATE = 200;
export const MAX_URL_PATTERN_LENGTH = 256;
export const MAX_SELECTOR_LENGTH = 512;
export const MAX_LABEL_LENGTH = 120;

export interface StorageAreaLike {
  get(key: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
}

// ---------------------------------------------------------------- validation

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isString = (v: unknown): v is string => typeof v === "string";

export { isTransformKind };

function isRect(v: unknown): v is NormalizedRect {
  return isObject(v) && isValidRect(v as unknown as NormalizedRect);
}

const isIndex = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0;

export function isDocTarget(v: unknown): v is DocTarget {
  if (!isObject(v)) return false;
  if (v.kind === "cell") return isIndex(v.tableIndex) && isIndex(v.rowIndex) && isIndex(v.colIndex);
  if (v.kind === "block") return isIndex(v.blockIndex);
  return false;
}

function pickDocTarget(t: DocTarget): DocTarget {
  return t.kind === "cell"
    ? { kind: "cell", tableIndex: t.tableIndex, rowIndex: t.rowIndex, colIndex: t.colIndex }
    : { kind: "block", blockIndex: t.blockIndex };
}

export function isFieldMapping(v: unknown): v is FieldMapping {
  return (
    isObject(v) &&
    isString(v.id) &&
    v.id.length > 0 &&
    v.id.length <= MAX_LABEL_LENGTH &&
    isString(v.label) &&
    v.label.length <= MAX_LABEL_LENGTH &&
    Number.isInteger(v.page) &&
    (v.page as number) >= 1 &&
    isRect(v.rect) &&
    (v.selector === null || (isString(v.selector) && v.selector.length <= MAX_SELECTOR_LENGTH)) &&
    (v.selectorHint === undefined || (isString(v.selectorHint) && v.selectorHint.length <= MAX_SELECTOR_LENGTH)) &&
    (v.labelAnchor === undefined || (isString(v.labelAnchor) && v.labelAnchor.length <= MAX_LABEL_LENGTH)) &&
    isTransformKind(v.transform) &&
    (v.docTarget === undefined || isDocTarget(v.docTarget))
  );
}

export function isAutofillTemplate(v: unknown): v is AutofillTemplate {
  return (
    isObject(v) &&
    isString(v.id) &&
    v.id.length > 0 &&
    v.id.length <= MAX_LABEL_LENGTH &&
    isString(v.name) &&
    v.name.length <= MAX_LABEL_LENGTH &&
    isString(v.urlPattern) &&
    v.urlPattern.length <= MAX_URL_PATTERN_LENGTH &&
    isString(v.createdAt) &&
    isString(v.updatedAt) &&
    Array.isArray(v.fields) &&
    v.fields.length <= MAX_FIELDS_PER_TEMPLATE &&
    v.fields.every(isFieldMapping)
  );
}

function pickRect(rect: NormalizedRect): NormalizedRect {
  return { x: rect.x, y: rect.y, w: rect.w, h: rect.h };
}

/** 알려진 키만 남긴 깨끗한 복사본 (불러온 JSON 의 잡다한 속성 제거) */
function sanitizeTemplate(t: AutofillTemplate): AutofillTemplate {
  return {
    id: t.id,
    name: t.name,
    urlPattern: t.urlPattern,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
    fields: t.fields.map((f) => ({
      id: f.id,
      label: f.label,
      page: f.page,
      rect: pickRect(f.rect),
      selector: f.selector,
      ...(f.selectorHint !== undefined ? { selectorHint: f.selectorHint } : {}),
      ...(f.labelAnchor !== undefined ? { labelAnchor: f.labelAnchor } : {}),
      transform: f.transform,
      ...(f.docTarget !== undefined ? { docTarget: pickDocTarget(f.docTarget) } : {}),
    })),
  };
}

// ---------------------------------------------------------------- pure operations

export function createTemplate(name: string, now: string, id: string): AutofillTemplate {
  return { id, name, urlPattern: "", fields: [], createdAt: now, updatedAt: now };
}

export function createField(params: {
  id: string;
  label: string;
  page: number;
  rect: NormalizedRect;
}): FieldMapping {
  return { ...params, rect: pickRect(params.rect), selector: null, transform: "trim" };
}

/** 구조화 문서(Word/한글) 위치 필드. page/rect 는 PDF 템플릿 스키마 호환용 자리표시값 */
export function createDocField(params: { id: string; label: string; docTarget: DocTarget }): FieldMapping {
  return {
    id: params.id,
    label: params.label,
    page: 1,
    rect: pickRect(DOC_PLACEHOLDER_RECT),
    selector: null,
    transform: "trim",
    docTarget: pickDocTarget(params.docTarget),
  };
}

export function upsertTemplate(list: readonly AutofillTemplate[], template: AutofillTemplate): AutofillTemplate[] {
  const exists = list.some((t) => t.id === template.id);
  return exists ? list.map((t) => (t.id === template.id ? template : t)) : [...list, template];
}

export function removeTemplate(list: readonly AutofillTemplate[], id: string): AutofillTemplate[] {
  return list.filter((t) => t.id !== id);
}

export function updateField(
  template: AutofillTemplate,
  fieldId: string,
  patch: Partial<Omit<FieldMapping, "id">>,
  now: string,
): AutofillTemplate {
  return {
    ...template,
    updatedAt: now,
    fields: template.fields.map((f) => (f.id === fieldId ? { ...f, ...patch } : f)),
  };
}

export function addField(template: AutofillTemplate, field: FieldMapping, now: string): AutofillTemplate {
  return { ...template, updatedAt: now, fields: [...template.fields, field] };
}

export function removeField(template: AutofillTemplate, fieldId: string, now: string): AutofillTemplate {
  return { ...template, updatedAt: now, fields: template.fields.filter((f) => f.id !== fieldId) };
}

/** 같은 id 는 불러온 쪽으로 교체, 새 id 는 추가 (Map 기반 O(N+M), 총 개수 상한 적용) */
export function mergeTemplates(
  existing: readonly AutofillTemplate[],
  incoming: readonly AutofillTemplate[],
): AutofillTemplate[] {
  const byId = new Map<string, AutofillTemplate>();
  for (const t of existing) byId.set(t.id, t);
  for (const t of incoming) {
    if (!byId.has(t.id) && byId.size >= MAX_TEMPLATES) break;
    byId.set(t.id, t);
  }
  return Array.from(byId.values());
}

// ---------------------------------------------------------------- JSON import/export

export function exportTemplatesJson(templates: readonly AutofillTemplate[]): string {
  return `${JSON.stringify({ format: "local-pdf-form-autofill", version: EXPORT_FORMAT_VERSION, templates }, null, 2)}\n`;
}

export interface ImportResult {
  templates: AutofillTemplate[];
  rejected: number;
}

/** 내보낸 JSON(래퍼 객체) 또는 템플릿 배열/단일 템플릿을 받아 검증한다. JSON 문법·크기 오류는 throw */
export function importTemplatesJson(text: string): ImportResult {
  if (text.length > MAX_IMPORT_TEXT_BYTES) {
    throw new Error("템플릿 JSON 이 너무 큽니다 (최대 2MB)");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("JSON 형식이 올바르지 않습니다");
  }
  const candidates: unknown[] = Array.isArray(parsed)
    ? parsed
    : isObject(parsed) && Array.isArray(parsed.templates)
      ? parsed.templates
      : [parsed];
  const bounded = candidates.slice(0, MAX_TEMPLATES);
  const templates = bounded.filter(isAutofillTemplate).map(sanitizeTemplate);
  return { templates, rejected: candidates.length - templates.length };
}

// ---------------------------------------------------------------- chrome.storage.local

export async function loadTemplates(area: StorageAreaLike): Promise<AutofillTemplate[]> {
  const stored = (await area.get(STORAGE_KEY))[STORAGE_KEY];
  if (!Array.isArray(stored)) return [];
  return stored.filter(isAutofillTemplate).map(sanitizeTemplate);
}

export async function saveTemplates(area: StorageAreaLike, templates: readonly AutofillTemplate[]): Promise<void> {
  await area.set({ [STORAGE_KEY]: templates.map(sanitizeTemplate) });
}

// ---------------------------------------------------------------- panel preferences

export const PREFS_KEY = "panelPrefs";

export interface PanelPrefs {
  /** 문서에서 필드를 추가하면 곧바로 웹 칸 찍기(피커)를 켠다 */
  autoPick: boolean;
  /** 다른 문서를 올리거나 화살표로 전환하면 연결된 필드를 즉시 웹폼에 자동 입력한다 */
  autoFillOnLoad: boolean;
  /** UI 표시 언어 ("auto" | "ko" | "en" | "ja" | "zh_CN") */
  locale: LocalePref;
}

export const DEFAULT_PANEL_PREFS: PanelPrefs = { autoPick: true, autoFillOnLoad: true, locale: "auto" };

export async function loadPanelPrefs(area: StorageAreaLike): Promise<PanelPrefs> {
  const stored = (await area.get(PREFS_KEY))[PREFS_KEY];
  if (!isObject(stored)) return DEFAULT_PANEL_PREFS;
  return {
    autoPick: typeof stored.autoPick === "boolean" ? stored.autoPick : DEFAULT_PANEL_PREFS.autoPick,
    autoFillOnLoad:
      typeof stored.autoFillOnLoad === "boolean" ? stored.autoFillOnLoad : DEFAULT_PANEL_PREFS.autoFillOnLoad,
    locale: isLocalePref(stored.locale) ? stored.locale : DEFAULT_PANEL_PREFS.locale,
  };
}

export async function savePanelPrefs(area: StorageAreaLike, prefs: PanelPrefs): Promise<void> {
  await area.set({
    [PREFS_KEY]: { autoPick: prefs.autoPick, autoFillOnLoad: prefs.autoFillOnLoad, locale: prefs.locale },
  });
}

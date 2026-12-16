/**
 * Side Panel 컨트롤러: 템플릿 관리 → 문서(PDF/Word/한글) 보기 → 필드 매핑 → 원클릭 자동 입력 & Undo.
 * 문서 바이트와 추출 텍스트는 패널 메모리와 활성 탭 content script 사이에서만 오간다 (INV-1).
 *
 * 렌더링 규칙 (클릭 증발 회귀 방지):
 *  - 포커스/선택 변경 → FieldListView.setFocused(클래스 토글) + 뷰어 하이라이트만 갱신
 *  - 페이지 렌더 → 캔버스와 영역 오버레이만 갱신 (필드 목록 DOM 은 건드리지 않음)
 *  - 필드 목록은 keyed reconcile 이라 재렌더링해도 기존 행/버튼 노드가 유지된다
 */
import { buildSafeDiagnosticReport } from "../core/diagnostics";
import { FORMAT_LABEL, sameDocTarget, suggestLabel, type StructuredDoc } from "../core/doc_model";
import { detectSourceFormat, parseStructuredDoc, unsupportedFileMessage } from "../core/doc_open";
import {
  createQueue,
  currentQueueItem,
  enqueueFiles,
  markQueueItem,
  queueProgress,
  removeQueueItem,
  selectQueueIndex,
  stepQueue,
  type DocQueueState,
} from "../core/doc_queue";
import { docSource, fillPlanFrom, pdfSource, previewFrom, type FieldTextSource } from "../core/preview";
import {
  LOCALE_NAMES,
  getLocale,
  isLocalePref,
  setLocalePref,
  t,
  type I18nKey,
  type LocalePref,
} from "../shared/i18n";
import { isPanelEvent, type FillResponse, type PanelEvent, type UndoResponse } from "../shared/messages";
import {
  DEFAULT_PANEL_PREFS,
  addField,
  createDocField,
  createField,
  createTemplate,
  exportTemplatesJson,
  importTemplatesJson,
  loadPanelPrefs,
  loadTemplates,
  mergeTemplates,
  removeField,
  removeTemplate,
  savePanelPrefs,
  saveTemplates,
  updateField,
  upsertTemplate,
  type StorageAreaLike,
} from "../shared/storage";
import {
  SCANNED_PDF_WARNING,
  type AutofillTemplate,
  type DocTarget,
  type FieldFillPreview,
  type FieldMapping,
  type NormalizedRect,
} from "../shared/types";
import { DocView } from "./doc_view";
import { FieldListView, type FieldListHandlers } from "./field_list";
import { AUTO_PICK_BLOCKED_HINT, PickerSession, describeLinkOutcome, instantFill, type TabTransport } from "./link_flow";
import {
  canAutoFillOnUrl,
  chooseTemplateForSource,
  chooseTemplateForUrl,
  computeSteps,
  extractOriginPattern,
  fieldToDeleteOnKey,
  isTextEditingTarget,
  isUrlMismatch,
  resolveLinkedTransform,
  templateKindPrefix,
  templateSourceKind,
  type LoadedSourceKind,
} from "./panel_logic";
import { PdfCanvasView, type Point, type ZoomHandlers } from "./pdf_canvas";
import { PdfSession } from "./pdf_session";
import { TabAccessError, getActiveTabId, getActiveTabInfo, requestSiteAccess, sendToTab } from "./tab_bridge";
import { DEFAULT_ZOOM, clampZoom, formatZoom, stepZoom } from "./zoom";

const CANVAS_PADDING = 16;
const MIN_CANVAS_WIDTH = 120;
const RESIZE_DEBOUNCE_MS = 150;
/** 연속 줌(휠/드래그) 중에는 CSS 크기만 바꾸고, 멈춘 뒤 이 시간 후 선명하게 다시 그린다 */
const ZOOM_RENDER_DEBOUNCE_MS = 140;
/** 업로드 파일 상한 — 메모리 보호 */
const MAX_FILE_BYTES = 200 * 1024 * 1024;
/** 템플릿 JSON 불러오기 상한 (M-2) */
const MAX_IMPORT_BYTES = 2 * 1024 * 1024;

type StatusKind = "info" | "ok" | "warn" | "error";

interface LoadedDoc {
  name: string;
  doc: StructuredDoc;
}

interface PanelState {
  templates: AutofillTemplate[];
  currentId: string | null;
  pdf: PdfSession | null;
  /** Word/한글 구조화 문서 (pdf 와 동시에 열리지 않음) */
  doc: LoadedDoc | null;
  /** 여러 문서를 올려두고 화살표로 순차 이동하는 큐 */
  queue: DocQueueState<File>;
  /** 형식별(PDF / Word·한글) 마지막 사용 템플릿 ID — 형식 전환 시 자동 복귀 */
  lastTemplateByKind: Partial<Record<LoadedSourceKind, string>>;
  pageNumber: number;
  zoom: number;
  previews: Map<string, FieldFillPreview>;
  focusedFieldId: string | null;
  /** 문서에서 영역을 선택하면 곧바로 웹 칸 찍기를 켤지 여부 */
  autoPick: boolean;
  /** 다른 문서를 열거나 전환할 때 연결된 웹 칸에 자동 입력할지 여부 */
  autoFillOnLoad: boolean;
  /** 현재 템플릿+문서로 자동 입력을 한 번 이상 성공했는지 */
  filled: boolean;
  /** 현재 활성 탭의 URL (템플릿 자동 선택·오입력 방지·최소 권한 Origin 계산용) */
  activeTabUrl: string | undefined;
  /** UI 언어 설정 ("auto" | "ko" | "en" | "ja" | "zh_CN") */
  localePref: LocalePref;
  /** 익명 진단 리포트용 마지막 실행 결과·오류 (문서 원문 미포함) */
  lastFillResult: FillResponse | null;
  lastError: string | null;
}

const state: PanelState = {
  templates: [],
  currentId: null,
  pdf: null,
  doc: null,
  queue: createQueue<File>(),
  lastTemplateByKind: {},
  pageNumber: 1,
  zoom: DEFAULT_ZOOM,
  previews: new Map(),
  focusedFieldId: null,
  autoPick: DEFAULT_PANEL_PREFS.autoPick,
  autoFillOnLoad: DEFAULT_PANEL_PREFS.autoFillOnLoad,
  filled: false,
  activeTabUrl: undefined,
  localePref: DEFAULT_PANEL_PREFS.locale,
  lastFillResult: null,
  lastError: null,
};

const tabTransport: TabTransport = {
  activeTabId: getActiveTabId,
  send: sendToTab,
};
const pickerSession = new PickerSession(tabTransport);

const storageArea: StorageAreaLike = {
  get: (key) => chrome.storage.local.get(key),
  set: (items) => chrome.storage.local.set(items),
};

function byId<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`#${id} 요소가 없습니다`);
  return node as T;
}

const ui = {
  templateSelect: byId<HTMLSelectElement>("templateSelect"),
  templateName: byId<HTMLInputElement>("templateName"),
  urlPattern: byId<HTMLInputElement>("urlPattern"),
  localeSelect: byId<HTMLSelectElement>("localeSelect"),
  moreMenuButton: byId<HTMLButtonElement>("moreMenuButton"),
  moreMenu: byId<HTMLElement>("moreMenu"),
  pdfInput: byId<HTMLInputElement>("pdfInput"),
  importInput: byId<HTMLInputElement>("importInput"),
  steps: byId<HTMLOListElement>("steps"),
  stepHint: byId<HTMLElement>("stepHint"),
  viewer: byId<HTMLElement>("viewer"),
  toggleViewer: byId<HTMLButtonElement>("toggleViewer"),
  queueBar: byId<HTMLElement>("queueBar"),
  prevDoc: byId<HTMLButtonElement>("prevDoc"),
  docSelect: byId<HTMLSelectElement>("docSelect"),
  nextDoc: byId<HTMLButtonElement>("nextDoc"),
  addDocs: byId<HTMLButtonElement>("addDocs"),
  removeDoc: byId<HTMLButtonElement>("removeDoc"),
  dropZone: byId<HTMLElement>("dropZone"),
  fileName: byId<HTMLElement>("fileName"),
  pageNav: byId<HTMLElement>("pageNav"),
  pageInfo: byId<HTMLElement>("pageInfo"),
  zoomInfo: byId<HTMLElement>("zoomInfo"),
  scanWarning: byId<HTMLElement>("scanWarning"),
  canvasHost: byId<HTMLElement>("canvasHost"),
  docHost: byId<HTMLElement>("docHost"),
  fieldList: byId<HTMLOListElement>("fieldList"),
  fieldCount: byId<HTMLElement>("fieldCount"),
  autoPickToggle: byId<HTMLInputElement>("autoPickToggle"),
  autoFillToggle: byId<HTMLInputElement>("autoFillToggle"),
  queueProgressText: byId<HTMLElement>("queueProgressText"),
  linkedCount: byId<HTMLElement>("linkedCount"),
  status: byId<HTMLElement>("status"),
  grantAccess: byId<HTMLButtonElement>("grantAccess"),
};

// ---------------------------------------------------------------- helpers

const nowIso = (): string => new Date().toISOString();

function setStatus(message: string, kind: StatusKind = "info"): void {
  ui.status.textContent = message;
  ui.status.title = message;
  ui.status.className = `status ${kind}`;
}

function currentTemplate(): AutofillTemplate | null {
  return state.templates.find((t) => t.id === state.currentId) ?? null;
}

const currentFields = (): readonly FieldMapping[] => currentTemplate()?.fields ?? [];

async function commitTemplate(template: AutofillTemplate): Promise<void> {
  state.templates = upsertTemplate(state.templates, template);
  state.currentId = template.id;
  await saveTemplates(storageArea, state.templates);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function showGrantAccessIfOriginKnown(): void {
  // H-4: 단일 Origin 이 확인될 때만 권한 요청 버튼을 노출한다 (전체 *://*/* 요청 절대 금지)
  const origin = extractOriginPattern(state.activeTabUrl);
  updateGrantAccessLabel();
  ui.grantAccess.hidden = origin === null;
}

function reportError(error: unknown): void {
  const msg = errorMessage(error);
  state.lastError = msg;
  setStatus(msg, "error");
  if (error instanceof TabAccessError) showGrantAccessIfOriginKnown();
  else ui.grantAccess.hidden = true;
}

const isViewerCollapsed = (): boolean => ui.viewer.classList.contains("collapsed");
const sourceLoaded = (): boolean => state.pdf !== null || state.doc !== null;
const currentLoadedKind = (): LoadedSourceKind | null => (state.doc ? "doc" : state.pdf ? "pdf" : null);

function applyStaticI18n(): void {
  const loc = getLocale();
  document.documentElement.lang = loc === "zh_CN" ? "zh-CN" : loc;
  for (const el of Array.from(document.querySelectorAll<HTMLElement>("[data-i18n]"))) {
    const key = el.dataset.i18n as I18nKey | undefined;
    if (key) el.textContent = t(key);
  }
  for (const el of Array.from(document.querySelectorAll<HTMLInputElement>("[data-i18n-placeholder]"))) {
    const key = el.dataset.i18nPlaceholder as I18nKey | undefined;
    if (key) el.placeholder = t(key);
  }
  for (const el of Array.from(document.querySelectorAll<HTMLElement>("[data-i18n-title]"))) {
    const key = el.dataset.i18nTitle as I18nKey | undefined;
    if (key) el.title = t(key);
  }
  if (!sourceLoaded()) ui.fileName.textContent = t("noDocument");
}

function updateGrantAccessLabel(): void {
  const origin = extractOriginPattern(state.activeTabUrl);
  if (!origin) {
    ui.grantAccess.textContent = t("grantAccessDefault");
    ui.grantAccess.title = t("grantAccessDefault");
    return;
  }
  const host = origin.replace(/^https?:\/\//, "").replace(/\/\*$/, "");
  ui.grantAccess.textContent =
    origin === "file:///*" ? t("grantAccessFile") : t("grantAccessHost", { host });
  ui.grantAccess.title = origin;
}

function applyTabUrl(url: string | undefined, autoSwitch: boolean): void {
  state.activeTabUrl = url;
  updateGrantAccessLabel();
  if (!autoSwitch || !url) return;
  const decision = chooseTemplateForUrl(state.templates, state.currentId, url, currentLoadedKind());
  if (!decision.switched || !decision.nextId) return;
  const matched = state.templates.find((t) => t.id === decision.nextId);
  selectTemplate(decision.nextId);
  if (matched) {
    setStatus(t("statusUrlSwitched", { name: matched.name }), "info");
  }
}

async function refreshActiveTabUrl(autoSwitch: boolean): Promise<void> {
  try {
    const info = await getActiveTabInfo();
    applyTabUrl(info.url, autoSwitch);
  } catch {
    applyTabUrl(undefined, false);
  }
}

/** 현재 열린 문서의 값 출처 (없으면 null) */
function fieldSource(): FieldTextSource | null {
  if (state.doc) return docSource(state.doc.doc);
  const pdf = state.pdf;
  return pdf ? pdfSource(pdf.pageCount, pdf.lookup) : null;
}

// ---------------------------------------------------------------- rendering

function renderTemplateBar(): void {
  const current = currentTemplate();
  const options = state.templates.map(
    (t) => new Option(`${templateKindPrefix(t)}${t.name || "(이름 없음)"}`, t.id, false, t.id === state.currentId),
  );
  if (state.currentId === null) {
    const emptyLabel = state.doc
      ? "(문서 새 템플릿 — 셀 클릭 시 생성)"
      : state.pdf
        ? "(PDF 새 템플릿 — 영역 드래그 시 생성)"
        : "템플릿 없음 — 영역을 지정하면 생성";
    options.unshift(new Option(emptyLabel, "", true, true));
  }
  ui.templateSelect.replaceChildren(...options);
  ui.templateName.value = current?.name ?? "";
  ui.urlPattern.value = current?.urlPattern ?? "";
}

function renderQueueBar(): void {
  const { items, currentIndex } = state.queue;
  const showBar = items.length > 0;
  ui.queueBar.hidden = !showBar;
  if (!showBar) {
    ui.queueProgressText.textContent = "";
    return;
  }
  ui.prevDoc.disabled = currentIndex <= 0;
  ui.nextDoc.disabled = currentIndex >= items.length - 1;
  ui.docSelect.replaceChildren(
    ...items.map((item, idx) => {
      const mark = item.status === "filled" ? "✓ " : item.status === "error" ? "! " : "";
      return new Option(`${mark}${idx + 1}/${items.length} · ${item.name}`, String(idx), false, idx === currentIndex);
    }),
  );
  const progress = queueProgress(state.queue);
  ui.queueProgressText.textContent =
    progress.total > 1 ? t("queueProgress", { pos: progress.position, total: progress.total, filled: progress.filled }) : "";
}

function recomputePreviews(): void {
  const source = fieldSource();
  state.previews = new Map(source ? currentFields().map((f) => [f.id, previewFrom(f, source)]) : []);
}

/** 뷰어의 영역/셀 표시만 갱신 (필드 목록 DOM 비접촉) */
function renderRegions(): void {
  const indexed = currentFields().map((f, i) => ({ f, index: i + 1, highlighted: f.id === state.focusedFieldId }));
  canvasView.setRegions(
    indexed
      .filter(({ f }) => !f.docTarget && f.page === state.pageNumber)
      .map(({ f, index, highlighted }) => ({ id: f.id, index, label: f.label, rect: f.rect, highlighted })),
  );
  docView.setMarks(
    indexed.flatMap(({ f, index, highlighted }) => (f.docTarget ? [{ id: f.id, index, label: f.label, target: f.docTarget, highlighted }] : [])),
  );
}

function renderSteps(): void {
  const steps = computeSteps({ pdfLoaded: sourceLoaded(), fields: currentFields(), filled: state.filled });
  ui.steps.replaceChildren(
    ...steps.map((step, i) => {
      const li = document.createElement("li");
      li.className = `step ${step.state}`;
      if (step.state === "current") li.setAttribute("aria-current", "step");
      const num = Object.assign(document.createElement("span"), { className: "step-num", textContent: step.state === "done" ? "✓" : String(i + 1) });
      const title = Object.assign(document.createElement("span"), { className: "step-title", textContent: step.title });
      li.append(num, title);
      return li;
    }),
  );
  const current = steps.find((s) => s.state === "current");
  ui.stepHint.textContent = current ? t("stepNextPrefix", { hint: current.hint }) : t("stepAllDone");
}

function renderMeta(): void {
  const fields = currentFields();
  const linked = fields.filter((f) => f.selector).length;
  ui.fieldCount.textContent = String(fields.length);
  ui.linkedCount.textContent = fields.length ? t("linkedCount", { linked, total: fields.length }) : "";
  ui.linkedCount.classList.toggle("all", fields.length > 0 && linked === fields.length);
  renderSteps();
}

function renderFields(): void {
  fieldView.render({
    fields: currentFields(),
    previews: state.previews,
    pdfLoaded: sourceLoaded(),
    pickingFieldId: pickerSession.pickingFieldId,
    focusedFieldId: state.focusedFieldId,
  });
  renderRegions();
  renderMeta();
}

function renderAll(): void {
  renderTemplateBar();
  recomputePreviews();
  renderFields();
}

const fitWidth = (): number => Math.max(MIN_CANVAS_WIDTH, ui.canvasHost.clientWidth - CANVAS_PADDING);

/** 렌더 세대 번호: 겹친 호출 중 마지막 요청만 화면에 반영한다 */
let renderGeneration = 0;

async function renderPage(): Promise<void> {
  const generation = ++renderGeneration;
  const isStale = (): boolean => generation !== renderGeneration;
  const { pdf, doc } = state;
  ui.zoomInfo.textContent = formatZoom(state.zoom);
  ui.dropZone.hidden = sourceLoaded();
  ui.canvasHost.hidden = doc !== null;
  ui.docHost.hidden = doc === null;
  ui.pageNav.hidden = doc !== null;
  ui.pageInfo.textContent = pdf ? `${state.pageNumber}/${pdf.pageCount}` : "-/-";
  if (doc) {
    ui.scanWarning.hidden = true;
    docView.setZoom(state.zoom);
    renderRegions();
    return;
  }
  if (!pdf) {
    canvasView.clear();
    ui.scanWarning.hidden = true;
    return;
  }
  const pageNumber = state.pageNumber;
  const page = await pdf.getPage(pageNumber);
  const layer = await pdf.getTextLayer(pageNumber);
  if (isStale()) return;
  ui.scanWarning.hidden = !layer.scanned; // INV-5
  ui.scanWarning.textContent = SCANNED_PDF_WARNING;
  canvasView.setSnapItems(layer.items);
  renderRegions();
  // 접힌 상태(폭 0)에서는 캔버스를 그리지 않는다 — 펼칠 때 다시 렌더
  if (isViewerCollapsed() || ui.canvasHost.clientWidth === 0) return;
  await canvasView.render(page, fitWidth() * state.zoom);
}

// ---------------------------------------------------------------- open documents

function markFileLoaded(name: string): void {
  ui.fileName.textContent = name;
  ui.fileName.title = name;
  ui.fileName.classList.remove("empty");
  if (isViewerCollapsed()) setViewerCollapsed(false);
}

async function closeSources(): Promise<void> {
  const pdf = state.pdf;
  state.pdf = null;
  state.doc = null;
  docView.clear();
  canvasView.clear();
  await pdf?.destroy();
}

/** 현재 열린 문서 형식(PDF vs Word·한글)에 맞는 템플릿으로 자동 전환한다 (다른 형식 템플릿은 보존) */
function syncTemplateForLoadedKind(kind: LoadedSourceKind): string {
  const prev = currentTemplate();
  if (prev) {
    const prevKind = templateSourceKind(prev);
    if (prevKind === "pdf" || prevKind === "doc") state.lastTemplateByKind[prevKind] = prev.id;
  }
  const decision = chooseTemplateForSource(state.templates, state.currentId, kind, state.lastTemplateByKind);
  if (!decision.switched) {
    if (decision.nextId) state.lastTemplateByKind[kind] = decision.nextId;
    return "";
  }
  if (pickerSession.pickingFieldId) void cancelPicker(true);
  state.currentId = decision.nextId;
  state.focusedFieldId = null;
  if (decision.nextId) state.lastTemplateByKind[kind] = decision.nextId;
  renderTemplateBar();
  const kindLabel = kind === "pdf" ? "PDF" : "문서(Word·한글·Excel·CSV)";
  if (decision.reason === "matched_existing") {
    const matched = currentTemplate();
    return matched ? `${kindLabel}용 "${matched.name}" 템플릿으로 자동 전환` : "";
  }
  return `${kindLabel} 형식에 맞는 템플릿이 없어 빈 목록으로 전환(기존 템플릿 보존)`;
}

/** 문서 로드/전환 직후 연결된 필드가 있으면 자동으로 웹폼에 입력한다 (INV-2: 제출 금지, INV-3: Undo) */
async function maybeAutoFillAfterLoad(queueItemId: string | null, generation: number): Promise<boolean> {
  if (!state.autoFillOnLoad) return false;
  const template = currentTemplate();
  const source = fieldSource();
  if (!template || !source || template.fields.length === 0) return false;
  const plan = fillPlanFrom(template.fields, source);
  if (plan.items.length === 0) return false;
  try {
    const tab = await getActiveTabInfo();
    if (generation !== openGeneration) return true;
    applyTabUrl(tab.url, false);
    // H-1: urlPattern 이 비어 있거나 현재 페이지와 불일치하면 자동 입력을 실행하지 않는다 (수동 버튼은 가능)
    if (!template.urlPattern.trim()) {
      setStatus("문서 불러옴 — 대상 URL 메모가 비어 있어 자동 입력을 건너뛰었습니다 (수동 '자동 입력' 버튼으로 실행 가능)", "info");
      return true;
    }
    if (!canAutoFillOnUrl(template, tab.url) || isUrlMismatch(template, tab.url)) {
      setStatus(t("statusUrlMismatch", { pattern: template.urlPattern }), "warn");
      return true;
    }
    const result = await sendToTab<FillResponse>(tab.id, { type: "FILL_FIELDS", items: plan.items });
    if (generation !== openGeneration) return true;
    state.lastFillResult = result;
    state.lastError = null;
    const summary = summarizeFill(result, plan.skipped);
    state.filled = result.filledCount > 0;
    if (queueItemId && result.filledCount > 0) {
      state.queue = markQueueItem(state.queue, queueItemId, { status: "filled", filledCount: result.filledCount });
      renderQueueBar();
    }
    renderMeta();
    ui.grantAccess.hidden = true;
    const progress = queueProgress(state.queue);
    const prefix = progress.total > 1 ? `[${progress.position}/${progress.total}] ` : "";
    setStatus(`${prefix}${summary.text}`, summary.kind);
    return true;
  } catch (error) {
    if (generation !== openGeneration) return true;
    if (error instanceof TabAccessError) {
      showGrantAccessIfOriginKnown();
      setStatus("문서 불러옴 — 자동 입력하려면 확장 아이콘을 다시 클릭하거나 사이트 접근을 허용해 주세요", "warn");
      return true;
    }
    reportError(error);
    return true;
  }
}

let openGeneration = 0;

async function openPdf(data: ArrayBuffer, name: string, queueItemId: string | null, generation: number): Promise<void> {
  const next = await PdfSession.open(data, name);
  if (generation !== openGeneration) {
    await next.destroy();
    return;
  }
  await closeSources();
  state.pdf = next;
  state.pageNumber = 1;
  state.filled = false;
  const switchNote = syncTemplateForLoadedKind("pdf");
  markFileLoaded(name);
  await next.preload([1, ...currentFields().filter((f) => !f.docTarget).map((f) => f.page)]);
  if (generation !== openGeneration) return;
  recomputePreviews();
  renderFields();
  await renderPage();
  if (generation !== openGeneration) return;
  const scanned = (await next.getTextLayer(1)).scanned;
  if (scanned) {
    setStatus(SCANNED_PDF_WARNING, "warn");
    return;
  }
  if (await maybeAutoFillAfterLoad(queueItemId, generation)) return;
  const note = switchNote ? ` · ${switchNote}` : "";
  setStatus(`${name} (${next.pageCount}쪽) 불러옴${note} — 값이 있는 영역을 드래그하세요`, "ok");
}

async function openStructured(
  bytes: Uint8Array,
  name: string,
  format: StructuredDoc["format"],
  queueItemId: string | null,
  generation: number,
): Promise<void> {
  const started = performance.now();
  const doc = parseStructuredDoc(bytes, format, name);
  if (generation !== openGeneration) return;
  await closeSources();
  state.doc = { name, doc };
  state.filled = false;
  const switchNote = syncTemplateForLoadedKind("doc");
  docView.render(doc);
  markFileLoaded(name);
  recomputePreviews();
  renderFields();
  await renderPage();
  if (generation !== openGeneration) return;
  if (await maybeAutoFillAfterLoad(queueItemId, generation)) return;
  const ms = Math.round(performance.now() - started);
  const ready = [...state.previews.values()].filter((p) => p.extractedText).length;
  const mapped = currentFields().filter((f) => f.docTarget).length;
  const note = switchNote ? ` · ${switchNote}` : "";
  setStatus(
    `${FORMAT_LABEL[format]} 문서 불러옴 (표 ${doc.tables.length}개, ${ms}ms)${note}` +
      (mapped ? ` — ${ready}/${mapped}개 값 추출` : " — 값이 있는 표 셀(또는 문단)을 클릭하세요"),
    "ok",
  );
}

async function loadCurrentQueueFile(): Promise<void> {
  const item = currentQueueItem(state.queue);
  renderQueueBar();
  if (!item) {
    await closeSources();
    ui.fileName.textContent = "문서 없음";
    ui.fileName.classList.add("empty");
    recomputePreviews();
    renderFields();
    await renderPage();
    setStatus("열린 문서가 없습니다 — 문서를 올려 시작하세요");
    return;
  }
  const generation = ++openGeneration;
  const file = item.file;
  if (file.size > MAX_FILE_BYTES) {
    const reason = `파일이 너무 큽니다 (${Math.round(file.size / 1024 / 1024)}MB, 최대 ${MAX_FILE_BYTES / 1024 / 1024}MB)`;
    state.queue = markQueueItem(state.queue, item.id, { status: "error", error: reason });
    renderQueueBar();
    setStatus(reason, "error");
    return;
  }
  setStatus(`${file.name} 여는 중…`);
  try {
    const buffer = await file.arrayBuffer();
    if (generation !== openGeneration) return;
    const format = detectSourceFormat(file.name, new Uint8Array(buffer));
    if (!format) {
      const msg = unsupportedFileMessage(file.name);
      state.queue = markQueueItem(state.queue, item.id, { status: "error", error: msg });
      renderQueueBar();
      setStatus(msg, "error");
      return;
    }
    state.queue = markQueueItem(state.queue, item.id, { status: "loaded" });
    renderQueueBar();
    if (format === "pdf") await openPdf(buffer, file.name, item.id, generation);
    else await openStructured(new Uint8Array(buffer), file.name, format, item.id, generation);
  } catch (error) {
    if (generation !== openGeneration) return;
    state.queue = markQueueItem(state.queue, item.id, { status: "error", error: errorMessage(error) });
    renderQueueBar();
    reportError(error);
  }
}

let queueIdSeq = 0;

async function openFiles(rawFiles: FileList | readonly File[], mode: "replace" | "append"): Promise<void> {
  const list = Array.from(rawFiles);
  if (list.length === 0) return;
  const prevLen = state.queue.items.length;
  state.queue = enqueueFiles(state.queue, list, mode, () => `doc-${++queueIdSeq}`);
  renderQueueBar();
  if (mode === "append" && prevLen > 0) {
    setStatus(`문서 ${list.length}개 추가됨 (총 ${state.queue.items.length}개) — ▶ 화살표로 전환하세요`, "ok");
    return;
  }
  await loadCurrentQueueFile();
}

async function stepDocument(delta: number): Promise<void> {
  const next = stepQueue(state.queue, delta);
  if (next === state.queue) return;
  state.queue = next;
  await loadCurrentQueueFile();
}

async function selectDocumentIndex(index: number): Promise<void> {
  const next = selectQueueIndex(state.queue, index);
  if (next === state.queue) return;
  state.queue = next;
  await loadCurrentQueueFile();
}

async function removeCurrentDocument(): Promise<void> {
  if (state.queue.currentIndex < 0) return;
  state.queue = removeQueueItem(state.queue, state.queue.currentIndex);
  await loadCurrentQueueFile();
}

async function changePage(delta: number): Promise<void> {
  if (!state.pdf) return;
  const next = Math.min(state.pdf.pageCount, Math.max(1, state.pageNumber + delta));
  if (next === state.pageNumber) return;
  state.pageNumber = next;
  await renderPage();
}

// ---------------------------------------------------------------- zoom

let zoomRenderTimer = 0;

/** 연속 줌: 화면 크기를 즉시 바꾸고(부드러움) 잠시 뒤 선명하게 다시 그린다 */
function applyZoom(zoom: number, anchor?: Point): void {
  const next = clampZoom(zoom);
  if (Math.abs(next - state.zoom) < 1e-4) return;
  state.zoom = next;
  ui.zoomInfo.textContent = formatZoom(next);
  if (state.doc) {
    docView.setZoom(next);
    return;
  }
  canvasView.setDisplayWidth(fitWidth() * next, anchor);
  window.clearTimeout(zoomRenderTimer);
  zoomRenderTimer = window.setTimeout(() => void renderPage().catch(reportError), ZOOM_RENDER_DEBOUNCE_MS);
}

const zoomHandlers: ZoomHandlers = { getZoom: () => state.zoom, setZoom: applyZoom };

function setViewerCollapsed(collapsed: boolean): void {
  ui.viewer.classList.toggle("collapsed", collapsed);
  ui.toggleViewer.setAttribute("aria-expanded", String(!collapsed));
  ui.toggleViewer.setAttribute("aria-label", collapsed ? "문서 뷰어 펼치기" : "문서 뷰어 접기");
  if (!collapsed) void renderPage().catch(reportError);
}

// ---------------------------------------------------------------- templates & fields

async function ensureTemplate(): Promise<AutofillTemplate> {
  const existing = currentTemplate();
  if (existing) return existing;
  const created = createTemplate(`새 템플릿 ${state.templates.length + 1}`, nowIso(), crypto.randomUUID());
  await commitTemplate(created);
  renderTemplateBar();
  return created;
}

async function commitNewField(template: AutofillTemplate, field: FieldMapping, position: number): Promise<void> {
  await commitTemplate(addField(template, field, nowIso()));
  state.focusedFieldId = field.id;
  state.filled = false;
  recomputePreviews();
  renderFields();
  fieldView.reveal(field.id); // 새 행을 목록에서 바로 보이게 스크롤·강조
  const text = state.previews.get(field.id)?.extractedText;
  if (!state.autoPick) {
    setStatus(
      text ? `${field.label} (필드 ${position}) 추가: "${text}" — 🎯 웹 칸 찍기를 눌러 연결하세요` : `필드 ${position}를 추가했지만 그 위치에서 텍스트를 찾지 못했습니다`,
      text ? "ok" : "warn",
    );
    return;
  }
  try {
    const startPromise = pickerSession.start(field.id, getLocale());
    renderFields();
    await startPromise;
    ui.grantAccess.hidden = true;
    setStatus(
      text
        ? `${field.label} ("${text}") → 왼쪽 웹 칸을 클릭하면 바로 입력됩니다 · ESC 취소`
        : `${field.label} 추가됨(텍스트 없음) → 왼쪽 웹 칸을 클릭해 연결하세요 · ESC 취소`,
      text ? "ok" : "warn",
    );
  } catch (error) {
    renderFields();
    if (error instanceof TabAccessError) {
      showGrantAccessIfOriginKnown();
      setStatus(AUTO_PICK_BLOCKED_HINT, "warn");
    } else {
      reportError(error);
    }
  }
}

async function addFieldFromCrop(rect: NormalizedRect): Promise<void> {
  if (!state.pdf) return;
  const template = await ensureTemplate();
  const position = template.fields.length + 1;
  const field = createField({ id: crypto.randomUUID(), label: `필드 ${position}`, page: state.pageNumber, rect });
  await commitNewField(template, field, position);
}

/** 문서 셀/문단 클릭: 이미 매핑된 위치면 그 필드를 선택, 아니면 새 필드 추가 */
async function addFieldFromDoc(target: DocTarget): Promise<void> {
  const loaded = state.doc;
  if (!loaded) return;
  const existing = currentFields().find((f) => sameDocTarget(f.docTarget, target));
  if (existing) {
    focusField(existing.id, "canvas");
    return;
  }
  const template = await ensureTemplate();
  const position = template.fields.length + 1;
  const label = suggestLabel(loaded.doc, target) ?? `필드 ${position}`;
  await commitNewField(template, createDocField({ id: crypto.randomUUID(), label, docTarget: target }), position);
}

async function patchField(fieldId: string, patch: Partial<Omit<FieldMapping, "id">>): Promise<void> {
  const template = currentTemplate();
  if (!template) return;
  await commitTemplate(updateField(template, fieldId, patch, nowIso()));
  recomputePreviews();
  renderFields();
}

/** 선택만 바꾼다: 목록은 클래스 토글, 뷰어는 하이라이트/페이지 이동 */
function focusField(fieldId: string, source: "list" | "canvas"): void {
  if (state.focusedFieldId === fieldId && source === "list") return;
  state.focusedFieldId = fieldId;
  fieldView.setFocused(fieldId);
  if (source === "canvas") fieldView.reveal(fieldId);
  const field = currentFields().find((f) => f.id === fieldId);
  if (field?.docTarget) {
    renderRegions();
    if (source === "list") docView.reveal(field.docTarget);
    return;
  }
  if (field && state.pdf && field.page !== state.pageNumber && field.page <= state.pdf.pageCount) {
    state.pageNumber = field.page;
    void renderPage()
      .then(() => canvasView.revealRegion(fieldId))
      .catch(reportError);
    return;
  }
  renderRegions();
  if (source === "list") canvasView.revealRegion(fieldId);
}

async function cancelPicker(silent = false): Promise<void> {
  const hadActive = await pickerSession.cancel();
  renderFields();
  if (!silent && hadActive) setStatus(t("statusPickCancelled"));
}

async function startPicker(fieldId: string): Promise<void> {
  if (pickerSession.pickingFieldId === fieldId) {
    await cancelPicker();
    return;
  }
  const startPromise = pickerSession.start(fieldId, getLocale());
  renderFields();
  await startPromise;
  ui.grantAccess.hidden = true;
  setStatus(t("statusPickPrompt"));
}

function deleteField(fieldId: string, via: "button" | "key" = "button"): void {
  const template = currentTemplate();
  if (!template) return;
  if (state.focusedFieldId === fieldId) state.focusedFieldId = null;
  if (pickerSession.pickingFieldId === fieldId) void cancelPicker(true);
  const label = template.fields.find((f) => f.id === fieldId)?.label ?? "필드";
  void commitTemplate(removeField(template, fieldId, nowIso()))
    .then(() => {
      recomputePreviews();
      renderFields();
      setStatus(via === "key" ? `"${label}" 삭제됨 (Delete 키) — 실수였다면 같은 위치를 다시 지정하세요` : `"${label}" 삭제됨`, "info");
    })
    .catch(reportError);
}

async function duplicateField(fieldId: string): Promise<void> {
  const template = currentTemplate();
  const original = template?.fields.find((f) => f.id === fieldId);
  if (!template || !original) return;
  const nextTransform =
    original.transform === "split_1" ? "split_2" : original.transform === "split_2" ? "split_3" : original.transform;
  const position = template.fields.length + 1;
  const copy: FieldMapping = {
    id: crypto.randomUUID(),
    label: `${original.label} (${nextTransform === "split_2" ? "2" : nextTransform === "split_3" ? "3" : "복사"})`,
    page: original.page,
    rect: { ...original.rect },
    selector: null,
    transform: nextTransform,
    ...(original.docTarget ? { docTarget: { ...original.docTarget } } : {}),
  };
  await commitNewField(template, copy, position);
}

const fieldHandlers: FieldListHandlers = {
  onLabelChange: (id, label) => void patchField(id, { label }).catch(reportError),
  onTransformChange: (id, transform) => void patchField(id, { transform }).catch(reportError),
  onPick: (id) =>
    void startPicker(id).catch((error: unknown) => {
      renderFields();
      reportError(error);
    }),
  onDuplicate: (id) => void duplicateField(id).catch(reportError),
  onDelete: (id) => deleteField(id),
  onFocus: (id) => focusField(id, "list"),
};

const fieldView = new FieldListView(ui.fieldList, fieldHandlers);
const canvasView = new PdfCanvasView(
  ui.canvasHost,
  (rect) => void addFieldFromCrop(rect).catch(reportError),
  (id) => focusField(id, "canvas"),
  zoomHandlers,
);
const docView = new DocView(ui.docHost, (target) => void addFieldFromDoc(target).catch(reportError), zoomHandlers);

// ---------------------------------------------------------------- fill & undo

function summarizeFill(result: FillResponse, skipped: readonly FieldFillPreview[]): { text: string; kind: StatusKind } {
  const parts = [t("statusFillDone", { count: result.filledCount })];
  if (skipped.length) parts.push(t("statusFillSkipped", { count: skipped.length, labels: skipped.map((s) => s.label).join(", ") }));
  if (result.missingSelectors.length) parts.push(t("statusFillMissing", { labels: result.missingSelectors.map((m) => m.label).join(", ") }));
  if (result.failedFields.length) parts.push(t("statusFillFailed", { details: result.failedFields.map((f) => `${f.label}: ${f.reason}`).join("; ") }));
  const clean = !skipped.length && !result.missingSelectors.length && !result.failedFields.length;
  return { text: `${parts.join(" · ")}. ${t("statusFillFooter")}`, kind: clean ? "ok" : "warn" };
}

async function runFill(): Promise<void> {
  const template = currentTemplate();
  if (!template || template.fields.length === 0) {
    setStatus(t("statusNeedFields"), "warn");
    return;
  }
  if (state.pdf) await state.pdf.preload(template.fields.filter((f) => !f.docTarget).map((f) => f.page));
  const source = fieldSource();
  if (!source) {
    setStatus(t("statusNeedDoc"), "warn");
    return;
  }
  const plan = fillPlanFrom(template.fields, source);
  recomputePreviews();
  renderFields();
  if (plan.items.length === 0) {
    setStatus(t("statusNoReadyFields"), "warn");
    return;
  }
  const tab = await getActiveTabInfo();
  applyTabUrl(tab.url, false);
  // INV-2: FILL_FIELDS 는 값 주입 + 하이라이트만 수행한다 (제출 없음)
  const result = await sendToTab<FillResponse>(tab.id, { type: "FILL_FIELDS", items: plan.items });
  state.lastFillResult = result;
  state.lastError = null;
  const summary = summarizeFill(result, plan.skipped);
  state.filled = result.filledCount > 0;
  const currentItem = currentQueueItem(state.queue);
  if (currentItem && result.filledCount > 0) {
    state.queue = markQueueItem(state.queue, currentItem.id, { status: "filled", filledCount: result.filledCount });
    renderQueueBar();
  }
  renderMeta();
  ui.grantAccess.hidden = true;
  setStatus(summary.text, summary.kind);
}

async function undoFill(): Promise<void> {
  const response = await sendToTab<UndoResponse>(await getActiveTabId(), { type: "UNDO_LAST_FILL" });
  if (response.restoredCount > 0) state.filled = false;
  renderMeta();
  setStatus(
    response.restoredCount > 0 ? t("statusUndoDone", { count: response.restoredCount }) : t("statusUndoNone"),
    "info",
  );
}

// ---------------------------------------------------------------- runtime events

const TRANSFORM_NOTE: Record<string, string> = { date_iso: "날짜 YYYY-MM-DD", digits_only: "숫자만" };

function handlePanelEvent(event: PanelEvent, senderTabId: number | undefined): void {
  if (event.type === "RUN_AUTOFILL_COMMAND") {
    void runFill().catch(reportError);
    return;
  }
  const resolution = pickerSession.resolve(event, senderTabId);
  if (resolution.kind === "ignore") return;
  if (resolution.kind === "cancelled") {
    renderFields();
    setStatus(t("statusPickCancelledReason", { reason: resolution.reason }), "info");
    return;
  }
  state.focusedFieldId = resolution.fieldId;
  // 다른 iframe 에 남아 있을 수 있는 피커 상태도 정리한다
  void sendToTab(resolution.tabId, { type: "CANCEL_PICKER" }).catch(() => undefined);
  const field = currentFields().find((f) => f.id === resolution.fieldId);
  const current = field?.transform ?? "trim";
  const transform = resolveLinkedTransform(current, resolution.suggestedTransform);
  const note = transform !== current ? ` · 전처리 자동: ${TRANSFORM_NOTE[transform] ?? transform}` : "";
  void patchField(resolution.fieldId, {
    selector: resolution.selector,
    selectorHint: resolution.selectorHint,
    ...(resolution.labelAnchor ? { labelAnchor: resolution.labelAnchor } : {}),
    transform,
  })
    .then(async () => {
      fieldView.reveal(resolution.fieldId);
      const updated = currentFields().find((f) => f.id === resolution.fieldId);
      if (!updated) return;
      if (state.pdf && !updated.docTarget) await state.pdf.preload([updated.page]);
      const outcome = await instantFill(tabTransport, resolution.tabId, updated, fieldSource());
      if (outcome.kind === "filled") {
        state.filled = true;
        ui.grantAccess.hidden = true;
        renderMeta();
      }
      const status = describeLinkOutcome(updated.label, resolution.selectorHint, outcome, note);
      setStatus(status.text, status.kind);
    })
    .catch(reportError);
}

chrome.runtime.onMessage.addListener((message: unknown, sender) => {
  if (sender.id !== chrome.runtime.id || !isPanelEvent(message)) return false;
  // L-3: Service Worker 단축키 명령은 sender.tab 이 없고, Content Script 피커 이벤트는 sender.tab 이 있어야 한다
  if (message.type === "RUN_AUTOFILL_COMMAND" && sender.tab !== undefined) return false;
  if (message.type !== "RUN_AUTOFILL_COMMAND" && sender.tab === undefined) return false;
  handlePanelEvent(message, sender.tab?.id);
  return false;
});

// ---------------------------------------------------------------- DOM wiring

function setMenuOpen(open: boolean): void {
  ui.moreMenu.hidden = !open;
  ui.moreMenuButton.setAttribute("aria-expanded", String(open));
}

function wireMenu(): void {
  ui.moreMenuButton.addEventListener("click", () => setMenuOpen(ui.moreMenu.hidden !== false));
  document.addEventListener("pointerdown", (event) => {
    const target = event.target as Node;
    if (!ui.moreMenu.hidden && !ui.moreMenu.contains(target) && !ui.moreMenuButton.contains(target)) setMenuOpen(false);
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || ui.moreMenu.hidden) return;
    setMenuOpen(false);
    ui.moreMenuButton.focus();
  });
}

/** Delete/Backspace: 선택된 필드 삭제 — 입력 칸·선택 상자·contenteditable 편집 중에는 절대 동작하지 않음 */
function wireDeleteKey(): void {
  document.addEventListener("keydown", (event) => {
    if (event.defaultPrevented) return;
    if (event.altKey && !event.ctrlKey && !event.metaKey && !isTextEditingTarget(event.target)) {
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        void stepDocument(-1).catch(reportError);
        return;
      }
      if (event.key === "ArrowRight") {
        event.preventDefault();
        void stepDocument(1).catch(reportError);
        return;
      }
    }
    const fieldId = fieldToDeleteOnKey(event, state.focusedFieldId);
    if (!fieldId || !currentFields().some((f) => f.id === fieldId)) return;
    event.preventDefault(); // Backspace 의 뒤로 가기 등 기본 동작 방지
    deleteField(fieldId, "key");
  });
}

function selectTemplate(id: string | null): void {
  if (pickerSession.pickingFieldId) void cancelPicker(true);
  state.currentId = id;
  state.focusedFieldId = null;
  state.filled = false;
  renderAll();
  void (state.pdf?.preload(currentFields().filter((f) => !f.docTarget).map((f) => f.page)) ?? Promise.resolve())
    .then(() => {
      recomputePreviews();
      renderFields();
    })
    .catch(reportError);
}

function wireTemplateMeta(): void {
  const saveMeta = (): void => {
    const template = currentTemplate();
    if (!template) return;
    const next = { ...template, name: ui.templateName.value.trim() || template.name, urlPattern: ui.urlPattern.value.trim(), updatedAt: nowIso() };
    void commitTemplate(next).then(renderTemplateBar).catch(reportError);
  };
  ui.templateName.addEventListener("change", saveMeta);
  ui.urlPattern.addEventListener("change", saveMeta);
}

function wireTemplateIo(): void {
  byId("exportTemplates").addEventListener("click", () => {
    const blob = new Blob([exportTemplatesJson(state.templates)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = Object.assign(document.createElement("a"), { href: url, download: "pdf-autofill-templates.json" });
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setMenuOpen(false);
  });
  byId("copyDiagnostics").addEventListener("click", () => {
    setMenuOpen(false);
    const fields = currentFields();
    const version = chrome.runtime?.getManifest?.().version ?? "0.1.0";
    const report = buildSafeDiagnosticReport({
      version,
      locale: getLocale(),
      sourceFormat: state.doc ? state.doc.doc.format : state.pdf ? "pdf" : "none",
      activeTabUrl: state.activeTabUrl,
      fieldCount: fields.length,
      linkedCount: fields.filter((f) => Boolean(f.selector)).length,
      lastFillResult: state.lastFillResult,
      lastError: state.lastError,
    });
    void navigator.clipboard
      .writeText(report)
      .then(() => setStatus(t("statusDiagnosticsCopied"), "ok"))
      .catch(reportError);
  });
  byId("importTemplates").addEventListener("click", () => ui.importInput.click());
  ui.importInput.addEventListener("change", () => {
    const file = ui.importInput.files?.[0];
    ui.importInput.value = "";
    setMenuOpen(false);
    if (!file) return;
    if (file.size > MAX_IMPORT_BYTES) {
      setStatus("템플릿 JSON 파일이 너무 큽니다 (최대 2MB)", "error");
      return;
    }
    void file
      .text()
      .then(async (text) => {
        const { templates, rejected } = importTemplatesJson(text);
        state.templates = mergeTemplates(state.templates, templates);
        await saveTemplates(storageArea, state.templates);
        selectTemplate(templates[0]?.id ?? state.currentId);
        setStatus(`템플릿 ${templates.length}개 불러옴${rejected ? ` (형식 오류 ${rejected}개 제외)` : ""}`, rejected ? "warn" : "ok");
      })
      .catch(reportError);
  });
}

function wireTemplateBar(): void {
  ui.templateSelect.addEventListener("change", () => selectTemplate(ui.templateSelect.value || null));
  byId("newTemplate").addEventListener("click", () => {
    const created = createTemplate(`새 템플릿 ${state.templates.length + 1}`, nowIso(), crypto.randomUUID());
    void commitTemplate(created)
      .then(() => {
        selectTemplate(created.id);
        setStatus(`"${created.name}" 생성 — 이름은 ⋯ 메뉴에서 바꿀 수 있습니다`, "ok");
      })
      .catch(reportError);
  });
  byId("deleteTemplate").addEventListener("click", () => {
    const template = currentTemplate();
    setMenuOpen(false);
    if (!template || !window.confirm(t("confirmDeleteTemplate", { name: template.name }))) return;
    state.templates = removeTemplate(state.templates, template.id);
    void saveTemplates(storageArea, state.templates)
      .then(() => selectTemplate(state.templates[0]?.id ?? null))
      .catch(reportError);
  });
  wireTemplateMeta();
  wireTemplateIo();
}

let fileOpenMode: "replace" | "append" = "replace";

function wireDropTarget(): void {
  ui.viewer.addEventListener("dragover", (e) => {
    e.preventDefault();
    ui.viewer.classList.add("dragging");
  });
  ui.viewer.addEventListener("dragleave", (e) => {
    if (!ui.viewer.contains(e.relatedTarget as Node | null)) ui.viewer.classList.remove("dragging");
  });
  ui.viewer.addEventListener("drop", (e) => {
    e.preventDefault();
    ui.viewer.classList.remove("dragging");
    const files = e.dataTransfer?.files;
    if (files && files.length > 0) void openFiles(files, "replace").catch(reportError);
  });
}

function wireViewer(): void {
  const pickFiles = (mode: "replace" | "append"): void => {
    fileOpenMode = mode;
    ui.pdfInput.click();
  };
  byId("openPdf").addEventListener("click", () => pickFiles("replace"));
  byId("openPdfEmpty").addEventListener("click", () => pickFiles("replace"));
  ui.addDocs.addEventListener("click", () => pickFiles("append"));
  ui.prevDoc.addEventListener("click", () => void stepDocument(-1).catch(reportError));
  ui.nextDoc.addEventListener("click", () => void stepDocument(1).catch(reportError));
  ui.docSelect.addEventListener("change", () => void selectDocumentIndex(Number(ui.docSelect.value)).catch(reportError));
  ui.removeDoc.addEventListener("click", () => void removeCurrentDocument().catch(reportError));
  ui.pdfInput.addEventListener("change", () => {
    const files = ui.pdfInput.files ? Array.from(ui.pdfInput.files) : [];
    const mode = fileOpenMode;
    fileOpenMode = "replace";
    ui.pdfInput.value = "";
    if (files.length > 0) void openFiles(files, mode).catch(reportError);
  });
  wireDropTarget();
  ui.toggleViewer.addEventListener("click", () => setViewerCollapsed(!isViewerCollapsed()));
  byId("prevPage").addEventListener("click", () => void changePage(-1).catch(reportError));
  byId("nextPage").addEventListener("click", () => void changePage(1).catch(reportError));
  byId("zoomOut").addEventListener("click", () => applyZoom(stepZoom(state.zoom, -1)));
  byId("zoomIn").addEventListener("click", () => applyZoom(stepZoom(state.zoom, 1)));
  let resizeTimer = 0;
  let lastWidth = 0;
  new ResizeObserver(() => {
    // 높이 변화(접기/창 높이)는 무시하고 폭이 바뀔 때만 다시 그린다
    const width = ui.canvasHost.clientWidth;
    if (width === lastWidth) return;
    lastWidth = width;
    window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(() => void renderPage().catch(reportError), RESIZE_DEBOUNCE_MS);
  }).observe(ui.canvasHost);
}

function wireActions(): void {
  const persistPrefs = (): void => {
    void savePanelPrefs(storageArea, {
      autoPick: state.autoPick,
      autoFillOnLoad: state.autoFillOnLoad,
      locale: state.localePref,
    }).catch(reportError);
  };
  ui.localeSelect.addEventListener("change", () => {
    const val = ui.localeSelect.value;
    if (!isLocalePref(val)) return;
    state.localePref = val;
    const resolved = setLocalePref(val);
    persistPrefs();
    applyStaticI18n();
    updateGrantAccessLabel();
    renderAll();
    renderQueueBar();
    setStatus(t("statusLangChanged", { lang: LOCALE_NAMES[resolved] }), "ok");
  });
  ui.autoPickToggle.addEventListener("change", () => {
    state.autoPick = ui.autoPickToggle.checked;
    persistPrefs();
    setStatus(
      state.autoPick ? "바로 입력 ON — 문서 영역을 선택하면 즉시 웹 칸 찍기가 켜집니다" : "바로 입력 OFF — 필요할 때 🎯 웹 칸 찍기 버튼을 눌러 연결하세요",
      "info",
    );
  });
  ui.autoFillToggle.addEventListener("change", () => {
    state.autoFillOnLoad = ui.autoFillToggle.checked;
    persistPrefs();
    setStatus(
      state.autoFillOnLoad ? "문서 전환 시 자동 입력 ON — ◀/▶ 이동만으로 웹폼이 갱신됩니다" : "문서 전환 시 자동 입력 OFF — 수동으로 자동 입력 버튼을 누르세요",
      "info",
    );
  });
  byId("runFill").addEventListener("click", () => void runFill().catch(reportError));
  byId("undoFill").addEventListener("click", () => void undoFill().catch(reportError));
  ui.status.addEventListener("click", () => ui.status.classList.toggle("expanded"));
  ui.grantAccess.addEventListener("click", () => {
    // await 이전에 동기 호출해야 사용자 제스처로 인정된다 — H-4: 단일 Origin 이 확인될 때만 요청
    const originPattern = extractOriginPattern(state.activeTabUrl);
    if (!originPattern) {
      ui.grantAccess.hidden = true;
      setStatus("현재 탭의 주소를 확인할 수 없습니다. 브라우저 상단의 확장 아이콘을 다시 클릭해 주세요.", "warn");
      return;
    }
    void requestSiteAccess(originPattern)
      .then((granted) => {
        ui.grantAccess.hidden = granted;
        setStatus(
          granted
            ? t("statusAccessGranted", { origin: originPattern ?? "site" })
            : t("statusAccessDenied"),
          granted ? "ok" : "warn",
        );
      })
      .catch(reportError);
  });
}

function wireTabEvents(): void {
  chrome.tabs?.onActivated?.addListener(() => {
    void refreshActiveTabUrl(true);
  });
  chrome.tabs?.onUpdated?.addListener((_tabId, changeInfo, tab) => {
    if (!tab.active) return;
    if (changeInfo.url || changeInfo.status === "complete") {
      applyTabUrl(changeInfo.url ?? tab.url, true);
    }
  });
}

async function init(): Promise<void> {
  wireMenu();
  wireDeleteKey();
  wireTemplateBar();
  wireViewer();
  wireActions();
  wireTabEvents();
  ui.fileName.classList.add("empty");
  const [templates, prefs] = await Promise.all([loadTemplates(storageArea), loadPanelPrefs(storageArea)]);
  state.templates = templates;
  state.currentId = templates[0]?.id ?? null;
  state.autoPick = prefs.autoPick;
  state.autoFillOnLoad = prefs.autoFillOnLoad;
  state.localePref = prefs.locale;
  setLocalePref(prefs.locale);
  ui.autoPickToggle.checked = prefs.autoPick;
  ui.autoFillToggle.checked = prefs.autoFillOnLoad;
  ui.localeSelect.value = prefs.locale;
  applyStaticI18n();
  await refreshActiveTabUrl(true);
  renderAll();
  renderQueueBar();
  await renderPage();
  setStatus(t("initReady"));
}

void init().catch(reportError);

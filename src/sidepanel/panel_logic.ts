/**
 * Side Panel 의 Chrome 비의존 순수 로직: 단계 안내 계산, 피커 이벤트 해석.
 */
import { t } from "../shared/i18n";
import type { PickerEvent } from "../shared/messages";
import type { AutofillTemplate, FieldMapping, TransformKind } from "../shared/types";

export type LoadedSourceKind = "pdf" | "doc";
export type TemplateSourceKind = "empty" | "pdf" | "doc" | "mixed";

/** 템플릿의 필드 구성을 보고 PDF용 / Word·한글용 / 비어있음 / 혼합을 판별한다 */
export function templateSourceKind(template: Pick<AutofillTemplate, "fields">): TemplateSourceKind {
  if (template.fields.length === 0) return "empty";
  let hasPdf = false;
  let hasDoc = false;
  for (const field of template.fields) {
    if (field.docTarget) hasDoc = true;
    else hasPdf = true;
  }
  if (hasPdf && hasDoc) return "mixed";
  return hasDoc ? "doc" : "pdf";
}

export function templateKindPrefix(template: Pick<AutofillTemplate, "fields">): string {
  const kind = templateSourceKind(template);
  if (kind === "pdf") return "[PDF] ";
  if (kind === "doc") return "[문서] ";
  if (kind === "mixed") return "[혼합] ";
  return "";
}

export interface TemplateSwitchDecision {
  nextId: string | null;
  switched: boolean;
  reason: "kept" | "matched_existing" | "cleared_mismatch";
}

function matchesLoadedKind(template: Pick<AutofillTemplate, "fields">, loadedKind: LoadedSourceKind): boolean {
  const kind = templateSourceKind(template);
  return kind === loadedKind || kind === "empty" || kind === "mixed";
}

/**
 * PDF ↔ Word/한글처럼 문서 형식이 바뀌었을 때 엉뚱한 형식의 필드가 아래 목록에 남지 않도록
 * 맞는 템플릿을 자동 선택하거나(기존 템플릿 보존), 맞는 템플릿이 없으면 빈 선택(null)으로 전환한다.
 */
export function chooseTemplateForSource(
  templates: readonly AutofillTemplate[],
  currentId: string | null,
  loadedKind: LoadedSourceKind,
  lastIdByKind: Partial<Record<LoadedSourceKind, string>> = {},
): TemplateSwitchDecision {
  const current = templates.find((t) => t.id === currentId) ?? null;
  if (current && matchesLoadedKind(current, loadedKind)) {
    return { nextId: current.id, switched: false, reason: "kept" };
  }

  const rememberedId = lastIdByKind[loadedKind];
  if (rememberedId) {
    const remembered = templates.find((t) => t.id === rememberedId);
    if (remembered && matchesLoadedKind(remembered, loadedKind)) {
      return { nextId: remembered.id, switched: remembered.id !== currentId, reason: "matched_existing" };
    }
  }

  // 같은 형식 필드를 가진 템플릿을 우선 선택
  const exact = templates.find((t) => templateSourceKind(t) === loadedKind);
  if (exact) return { nextId: exact.id, switched: exact.id !== currentId, reason: "matched_existing" };

  // 혼합 또는 빈 템플릿이 있으면 재사용
  const fallback = templates.find((t) => {
    const k = templateSourceKind(t);
    return k === "mixed" || k === "empty";
  });
  if (fallback) return { nextId: fallback.id, switched: fallback.id !== currentId, reason: "matched_existing" };

  // 맞는 템플릿이 없으면 기존 다른 형식 템플릿은 보존하고 선택만 비워 혼동 방지
  return { nextId: null, switched: currentId !== null, reason: "cleared_mismatch" };
}

export type StepState = "done" | "current" | "todo";

export interface StepInfo {
  key: "pdf" | "crop" | "link";
  title: string;
  hint: string;
  state: StepState;
}

export interface StepInput {
  pdfLoaded: boolean;
  fields: readonly FieldMapping[];
  filled: boolean;
}

export function computeSteps(input: StepInput): StepInfo[] {
  const stepDefs: readonly Omit<StepInfo, "state">[] = [
    { key: "pdf", title: t("step1Title"), hint: t("step1Hint") },
    { key: "crop", title: t("step2Title"), hint: t("step2Hint") },
    { key: "link", title: t("step3Title"), hint: t("step3Hint") },
  ];
  const hasFields = input.pdfLoaded && input.fields.length > 0;
  const allLinked = hasFields && input.fields.every((f) => Boolean(f.selector));
  const done = [input.pdfLoaded, hasFields, allLinked && input.filled];
  // 앞 단계가 끝나지 않았으면 뒤 단계는 끝난 것으로 보지 않는다
  const firstOpen = done.findIndex((d) => !d);
  return stepDefs.map((def, i) => ({
    ...def,
    hint: def.key === "link" && allLinked ? t("step3BatchHint") : def.hint,
    state: firstOpen === -1 || i < firstOpen ? "done" : i === firstOpen ? "current" : "todo",
  }));
}

export type PickerResolution =
  | { kind: "ignore" }
  | {
      kind: "linked";
      fieldId: string;
      selector: string;
      selectorHint: string;
      labelAnchor?: string;
      suggestedTransform?: TransformKind;
    }
  | { kind: "cancelled"; reason: string };

/** 필드 연결 시 적용할 전처리: 사용자가 기본값('trim')을 바꾸지 않았을 때만 입력 칸 type 기반 권장값으로 교체 */
export function resolveLinkedTransform(current: TransformKind, suggested: TransformKind | undefined): TransformKind {
  return current === "trim" && suggested ? suggested : current;
}

// ---------------------------------------------------------------- Delete/Backspace 필드 삭제

const DELETE_KEYS = new Set(["Delete", "Backspace"]);

/** 텍스트 편집 중인 요소인지: input/textarea/select/[contenteditable] 자신 또는 그 내부 */
export function isTextEditingTarget(target: EventTarget | null): boolean {
  if (typeof Element === "undefined" || !(target instanceof Element)) return false;
  if (target.closest("input, textarea, select")) return true;
  const editable = target.closest("[contenteditable]");
  return editable !== null && editable.getAttribute("contenteditable") !== "false";
}

export interface DeleteKeyInput {
  key: string;
  target: EventTarget | null;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  isComposing?: boolean;
}

/** 선택된 필드가 있고, 텍스트 편집 중이 아니며, 수식키 없는 Delete/Backspace 일 때만 삭제 대상 id 반환 */
export function fieldToDeleteOnKey(event: DeleteKeyInput, focusedFieldId: string | null): string | null {
  if (!focusedFieldId || !DELETE_KEYS.has(event.key)) return null;
  if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return null;
  if (isTextEditingTarget(event.target)) return null;
  return focusedFieldId;
}

/** 현재 진행 중인 피커(필드·탭)와 일치하는 결과만 받아들인다 — 다른 탭의 늦은 결과는 무시 */
export function resolvePickerEvent(
  event: PickerEvent,
  senderTabId: number | undefined,
  ctx: { pickingFieldId: string | null; pickerTabId: number | null },
): PickerResolution {
  if (ctx.pickingFieldId === null || event.fieldId !== ctx.pickingFieldId || senderTabId !== ctx.pickerTabId) {
    return { kind: "ignore" };
  }
  if (event.type === "PICKER_RESULT") {
    return {
      kind: "linked",
      fieldId: event.fieldId,
      selector: event.selector,
      selectorHint: event.selectorHint,
      ...(event.labelAnchor ? { labelAnchor: event.labelAnchor } : {}),
      ...(event.suggestedTransform ? { suggestedTransform: event.suggestedTransform } : {}),
    };
  }
  return { kind: "cancelled", reason: event.reason };
}

// ---------------------------------------------------------------- Slice B: URL 매칭 & 최소 권한 Origin

/** 현재 탭 URL 에서 chrome.permissions.request 용 단일 사이트 Origin 패턴만 추출한다 (최소 권한) */
export function extractOriginPattern(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return `${parsed.origin}/*`;
    }
    if (parsed.protocol === "file:") {
      return "file:///*";
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * 선형 시간(O(N+M)) 와일드카드('*') 매칭 — RegExp 백트래킹(ReDoS) 원천 차단.
 */
export function globMatch(text: string, pattern: string): boolean {
  let ti = 0;
  let pi = 0;
  let starPi = -1;
  let starTi = 0;
  while (ti < text.length) {
    if (pi < pattern.length && pattern[pi] === text[ti]) {
      ti += 1;
      pi += 1;
    } else if (pi < pattern.length && pattern[pi] === "*") {
      starPi = pi;
      pi += 1;
      starTi = ti;
    } else if (starPi !== -1) {
      pi = starPi + 1;
      starTi += 1;
      ti = starTi;
    } else {
      return false;
    }
  }
  while (pi < pattern.length && pattern[pi] === "*") pi += 1;
  return pi === pattern.length;
}

/**
 * 템플릿의 urlPattern 이 현재 탭 URL 과 구조적으로 일치하는지 판별한다 (H-1, M-2).
 *  - 쿼리(?...)·해시(#...)는 비교에서 제외해 ?q=intranet.example.com 스푸핑을 차단
 *  - 패턴에 https:// 또는 http:// 스킴이 명시되면 프로토콜 일치를 강제 (HTTP 다운그레이드 차단)
 *  - 와일드카드('*')는 선형 시간 globMatch 로 처리 (ReDoS 원천 차단)
 */
export function matchesUrlPattern(tabUrl: string | undefined, urlPattern: string): boolean {
  const raw = urlPattern.trim().toLowerCase();
  if (!raw || !tabUrl) return false;
  let parsed: URL;
  try {
    parsed = new URL(tabUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:" && parsed.protocol !== "file:") {
    return false;
  }

  let expectedProtocol: string | null = null;
  let rest = raw;
  const schemeMatch = /^(https?|file):\/\//.exec(raw);
  if (schemeMatch) {
    expectedProtocol = `${schemeMatch[1]}:`;
    rest = raw.slice(schemeMatch[0].length);
  }
  if (expectedProtocol && parsed.protocol !== expectedProtocol) return false;

  const pathname = parsed.pathname.toLowerCase();
  if (parsed.protocol === "file:") {
    if (rest.includes("*")) return globMatch(pathname, rest.startsWith("/") ? rest : `*${rest}`);
    return pathname === rest || pathname.endsWith(`/${rest}`) || (rest.startsWith("/") && pathname.startsWith(rest));
  }

  const host = parsed.host.toLowerCase();
  const hostname = parsed.hostname.toLowerCase();
  const hostAndPath = `${host}${pathname}`;

  if (rest.includes("*")) {
    const cleanPattern = rest.replace(/^\/+/, "");
    return globMatch(hostAndPath, cleanPattern) || globMatch(`${hostname}${pathname}`, cleanPattern);
  }

  const slashIdx = rest.indexOf("/");
  if (slashIdx === -1) {
    // 호스트명 정확 일치 또는 하위 도메인 일치 (evil.com/intranet... 경로 스푸핑 차단)
    if (hostname === rest || host === rest || hostname.endsWith(`.${rest}`)) return true;
    // 파일명 패턴(예: "test-form.html")은 경로 끝 세그먼트 정확 일치만 허용
    return pathname.endsWith(`/${rest}`);
  }

  const patternHost = rest.slice(0, slashIdx);
  const patternPath = rest.slice(slashIdx); // leading '/' 포함
  const hostOk = hostname === patternHost || host === patternHost || hostname.endsWith(`.${patternHost}`);
  if (!hostOk) return false;
  return pathname === patternPath || pathname.startsWith(`${patternPath.replace(/\/$/, "")}/`) || pathname.startsWith(patternPath);
}

/**
 * 템플릿에 urlPattern 이 명시되어 있는데 현재 탭 URL 과 다르면 true (오입력 경고용).
 * urlPattern 이 비어 있거나 탭 URL 을 모르면 false (수동 실행 차단 안 함).
 */
export function isUrlMismatch(
  template: Pick<AutofillTemplate, "urlPattern"> | null,
  tabUrl: string | undefined,
): boolean {
  if (!template || !template.urlPattern.trim() || !tabUrl) return false;
  return !matchesUrlPattern(tabUrl, template.urlPattern);
}

/**
 * 문서 로드·전환 시 자동 입력(autoFillOnLoad)을 안전하게 실행해도 되는지 판별한다 (H-1).
 * urlPattern 이 비어 있는 템플릿은 임의 탭에 민감 데이터가 유출되지 않도록 자동 실행하지 않는다.
 */
export function canAutoFillOnUrl(
  template: Pick<AutofillTemplate, "urlPattern"> | null,
  tabUrl: string | undefined,
): boolean {
  if (!template || !template.urlPattern.trim() || !tabUrl) return false;
  return matchesUrlPattern(tabUrl, template.urlPattern);
}

export interface UrlTemplateDecision {
  nextId: string | null;
  switched: boolean;
}

/**
 * 탭 URL 이 바뀌었을 때 urlPattern 이 일치하는 템플릿을 찾는다.
 * 열린 문서 형식(PDF vs 문서)과 호환되고, urlPattern 이 더 구체적인(긴) 템플릿을 우선 선택한다.
 */
export function chooseTemplateForUrl(
  templates: readonly AutofillTemplate[],
  currentId: string | null,
  tabUrl: string | undefined,
  loadedKind: LoadedSourceKind | null = null,
): UrlTemplateDecision {
  if (!tabUrl) return { nextId: currentId, switched: false };
  const matches = templates
    .filter((t) => matchesUrlPattern(tabUrl, t.urlPattern))
    .sort((a, b) => b.urlPattern.trim().length - a.urlPattern.trim().length);
  if (matches.length === 0) return { nextId: currentId, switched: false };

  const current = matches.find((t) => t.id === currentId);
  if (current && (!loadedKind || matchesLoadedKind(current, loadedKind))) {
    return { nextId: current.id, switched: false };
  }

  const preferred =
    (loadedKind ? matches.find((t) => matchesLoadedKind(t, loadedKind)) : undefined) ?? matches[0]!;
  return { nextId: preferred.id, switched: preferred.id !== currentId };
}

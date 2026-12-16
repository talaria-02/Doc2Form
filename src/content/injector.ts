/**
 * React/Vue/Angular/Svelte 제어 컴포넌트 호환 DOM 값 주입기 + 하이라이트 + Undo 스냅샷 (PLAN §4.3).
 *
 * INV-2: 이 모듈은 값 설정과 이벤트 발송만 한다. form.submit()/requestSubmit() 호출이나
 *        submit/button 요소 클릭은 절대 하지 않는다 (checkbox/radio 토글 클릭만 허용).
 * INV-3: fillFields 는 주입 전 원래 값을 스냅샷으로 남기고 undoSnapshot 으로 복원한다.
 */
import { coerceForInputType, toIsoDate } from "../core/postprocess";
import { findByLabelAnchor, querySelectorAllDeep, querySelectorDeep } from "../core/selector";
import type { FillExecutionResult, FillItem } from "../shared/types";

export const HIGHLIGHT_MS = 3000;
const HIGHLIGHT_OUTLINE = "2px solid #22c55e";

const TEXT_INPUT_TYPES = new Set([
  "text", "number", "email", "tel", "date", "search", "url", "month", "week", "time", "datetime-local",
]);
const TRUE_WORDS = new Set([
  "true", "1", "y", "yes", "o", "v", "✓", "✔", "on", "checked",
  "예", "네", "해당", "있음", "유",
  "はい", "あり", "有", "是",
]);
const FALSE_WORDS = new Set([
  "false", "0", "n", "no", "x", "off", "",
  "아니오", "아니요", "해당없음", "해당 없음", "없음", "무",
  "いいえ", "なし", "該当なし", "無", "否", "无",
]);

export type InjectOutcome = { ok: true } | { ok: false; reason: string };

type ElementState =
  | { kind: "value"; value: string }
  | { kind: "checked"; checked: boolean }
  | { kind: "radio-group"; states: { el: HTMLInputElement; checked: boolean }[] }
  | { kind: "select"; selectedIndex: number }
  | { kind: "text"; text: string }
  | { kind: "aria-checked"; checked: boolean }
  | { kind: "aria-radio-group"; states: { el: HTMLElement; checked: boolean }[] }
  | { kind: "aria-combobox"; previousText: string };

export interface SnapshotEntry {
  el: HTMLElement;
  state: ElementState;
  outline: string;
  backgroundColor: string;
}

export interface FillOutcome {
  result: FillExecutionResult;
  snapshot: SnapshotEntry[];
}

type ValueElement = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

// ---------------------------------------------------------------- native accessors

/**
 * 인스턴스 자체에 정의된 override(React value tracker 등)를 건너뛰고
 * 프로토타입 체인(HTMLInputElement.prototype 등)의 native 접근자를 찾는다.
 */
function findNativeDescriptor(el: Element, prop: "value" | "checked"): PropertyDescriptor | undefined {
  let proto: object | null = Object.getPrototypeOf(el);
  while (proto) {
    const descriptor = Object.getOwnPropertyDescriptor(proto, prop);
    if (descriptor) return descriptor;
    proto = Object.getPrototypeOf(proto);
  }
  return undefined;
}

export function setNativeValue(el: ValueElement, value: string): void {
  const setter = findNativeDescriptor(el, "value")?.set;
  if (setter) setter.call(el, value);
  else el.value = value;
}

function readNativeValue(el: ValueElement): string {
  const getter = findNativeDescriptor(el, "value")?.get;
  return getter ? String(getter.call(el)) : el.value;
}

function setNativeChecked(el: HTMLInputElement, checked: boolean): void {
  const setter = findNativeDescriptor(el, "checked")?.set;
  if (setter) setter.call(el, checked);
  else el.checked = checked;
}

/** 요소가 속한 window 의 Event 생성자를 사용한다 (다른 realm · Open Shadow DOM 에서도 안전) */
function dispatch(el: Element, ...types: string[]): void {
  const EventCtor = el.ownerDocument.defaultView?.Event ?? Event;
  for (const type of types) el.dispatchEvent(new EventCtor(type, { bubbles: true, composed: true }));
}

function dispatchFocusEvent(el: Element, type: "focus" | "blur" | "focusin" | "focusout"): void {
  const view = el.ownerDocument.defaultView;
  const Ctor = view?.FocusEvent ?? (typeof FocusEvent !== "undefined" ? FocusEvent : view?.Event ?? Event);
  const bubbles = type === "focusin" || type === "focusout";
  el.dispatchEvent(new Ctor(type, { bubbles, composed: true }));
}

function dispatchInput(el: Element, value: string): void {
  const view = el.ownerDocument.defaultView;
  const InputCtor = view?.InputEvent ?? (typeof InputEvent !== "undefined" ? InputEvent : null);
  if (InputCtor) {
    try {
      el.dispatchEvent(new InputCtor("input", { bubbles: true, composed: true, inputType: "insertText", data: value }));
      return;
    } catch {
      // 일부 환경에서 InputEvent 생성자 옵션이 제한될 수 있으므로 Event 로 폴백
    }
  }
  dispatch(el, "input");
}

// ---------------------------------------------------------------- element kinds

const tagOf = (el: Element): string => el.tagName.toLowerCase();
const roleOf = (el: Element): string => (el.getAttribute("role") ?? "").trim().toLowerCase();

function isEditableHost(el: Element): el is HTMLElement {
  const attr = el.getAttribute("contenteditable");
  return attr !== null && attr !== "false";
}

export function isAriaCombobox(el: Element): boolean {
  const role = roleOf(el);
  if (role === "combobox") return true;
  if (el.getAttribute("aria-haspopup") === "listbox" && tagOf(el) !== "select") return true;
  return false;
}

export function isAriaToggle(el: Element): boolean {
  const role = roleOf(el);
  return role === "switch" || role === "checkbox";
}

export function isAriaRadio(el: Element): boolean {
  return roleOf(el) === "radio";
}

function isAriaDisabled(el: Element): boolean {
  return (
    el.getAttribute("aria-disabled") === "true" ||
    ("disabled" in el && Boolean((el as HTMLInputElement | HTMLButtonElement).disabled))
  );
}

const SENSITIVE_AUTOCOMPLETE = new Set([
  "current-password",
  "new-password",
  "one-time-code",
  "cc-number",
  "cc-csc",
  "cc-exp",
  "cc-exp-month",
  "cc-exp-year",
]);

function isSensitiveAutocomplete(el: Element): boolean {
  const attr = el.getAttribute("autocomplete");
  if (!attr) return false;
  return attr
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .some((token) => SENSITIVE_AUTOCOMPLETE.has(token));
}

function isVisuallyHidden(el: Element): boolean {
  if (el.closest("[hidden], [inert]") !== null) return true;
  if (!el.isConnected) return false;
  const view = el.ownerDocument.defaultView;
  if (!view || typeof view.getComputedStyle !== "function") return false;
  try {
    const cs = view.getComputedStyle(el);
    return cs.display === "none" || cs.visibility === "hidden";
  } catch {
    return false;
  }
}

/** INV-2: <a> 링크나 <button type="submit"> 은 ARIA 역할이 붙어 있어도 절대 클릭·주입 대상에서 제외 */
function isForbiddenClickTarget(el: Element): boolean {
  const tag = tagOf(el);
  if (tag === "a") return true;
  if (tag === "button") {
    const typeAttr = (el.getAttribute("type") ?? "").trim().toLowerCase();
    // HTML 명세상 form 내부 <button> 의 기본 type 은 submit 이다
    if (typeAttr === "submit" || (typeAttr === "" && el.closest("form") !== null)) return true;
  }
  return false;
}

function isHtmlElementLike(el: Element): boolean {
  if (el.namespaceURI && el.namespaceURI.endsWith("/svg")) return false;
  return "style" in el;
}

/** 지원 요소 여부 (피커에서도 사용). INV-2: 일반 submit/button/링크 · 숨김 · 민감(비밀번호/OTP/카드) 칸 절대 차단 */
export function isFillableElement(el: Element): boolean {
  if (!isHtmlElementLike(el)) return false;
  if (el.getAttribute("aria-hidden") === "true") return false;
  if (isVisuallyHidden(el) || isSensitiveAutocomplete(el) || isForbiddenClickTarget(el)) return false;
  const tag = tagOf(el);
  if (tag === "textarea" || tag === "select") return true;
  if (tag === "input") {
    const type = (el as HTMLInputElement).type.toLowerCase();
    if (type === "password" || type === "submit" || type === "button" || type === "file" || type === "hidden") {
      return false;
    }
    return TEXT_INPUT_TYPES.has(type) || type === "checkbox" || type === "radio" || isAriaCombobox(el);
  }
  if (isAriaCombobox(el) || isAriaToggle(el) || isAriaRadio(el)) return true;
  return isEditableHost(el);
}

export function parseBoolean(value: string): boolean | null {
  const normalized = value.trim().toLowerCase();
  if (TRUE_WORDS.has(normalized)) return true;
  if (FALSE_WORDS.has(normalized)) return false;
  return null;
}

function radioGroup(el: HTMLInputElement): HTMLInputElement[] {
  if (!el.name) return [el];
  const root = el.getRootNode();
  const scope: ParentNode =
    el.form ?? (typeof ShadowRoot !== "undefined" && root instanceof ShadowRoot ? root : el.ownerDocument);
  // L-1: HTMLFormElement 의 named property shadowing(DOM Clobbering) 방지를 위해 prototype 메서드 직접 호출
  const list =
    scope instanceof Element
      ? Element.prototype.querySelectorAll.call(scope, 'input[type="radio"]')
      : scope.querySelectorAll('input[type="radio"]');
  return Array.from(list as NodeListOf<HTMLInputElement>).filter((r) => r.name === el.name);
}

function labelTextOf(el: HTMLInputElement): string {
  const labels = el.labels ? Array.from(el.labels) : [];
  return labels.map((l) => l.textContent ?? "").join(" ").replace(/\s+/g, " ").trim();
}

// ---------------------------------------------------------------- snapshot

function ariaRadioGroup(el: HTMLElement): HTMLElement[] {
  const group = el.closest('[role="radiogroup"]');
  if (!group) return [el];
  return Array.from(group.querySelectorAll<HTMLElement>('[role="radio"]'));
}

function comboboxDisplayText(el: HTMLElement): string {
  const antItem = el.closest(".ant-select")?.querySelector(".ant-select-selection-item");
  if (antItem) return (antItem.textContent ?? "").trim();
  if (tagOf(el) === "input") return readNativeValue(el as HTMLInputElement).trim();
  return (el.textContent ?? "").trim();
}

function captureState(el: HTMLElement): ElementState {
  if (isAriaCombobox(el)) return { kind: "aria-combobox", previousText: comboboxDisplayText(el) };
  if (isAriaToggle(el)) return { kind: "aria-checked", checked: el.getAttribute("aria-checked") === "true" };
  if (isAriaRadio(el)) {
    return {
      kind: "aria-radio-group",
      states: ariaRadioGroup(el).map((r) => ({ el: r, checked: r.getAttribute("aria-checked") === "true" })),
    };
  }
  const tag = tagOf(el);
  if (tag === "input") {
    const input = el as HTMLInputElement;
    if (input.type === "checkbox") return { kind: "checked", checked: input.checked };
    if (input.type === "radio") {
      return { kind: "radio-group", states: radioGroup(input).map((r) => ({ el: r, checked: r.checked })) };
    }
    return { kind: "value", value: readNativeValue(input) };
  }
  if (tag === "textarea") return { kind: "value", value: readNativeValue(el as HTMLTextAreaElement) };
  if (tag === "select") return { kind: "select", selectedIndex: (el as HTMLSelectElement).selectedIndex };
  return { kind: "text", text: el.textContent ?? "" };
}

interface InlineStyle {
  outline: string;
  backgroundColor: string;
}

/** 하이라이트가 켜진 요소의 "하이라이트 이전" 스타일과 해제 함수 (연속 주입 시 하이라이트를 원본으로 착각하지 않도록) */
const activeHighlights = new WeakMap<HTMLElement, { original: InlineStyle; clear: () => void }>();

function baseStyle(el: HTMLElement): InlineStyle {
  return activeHighlights.get(el)?.original ?? { outline: el.style.outline, backgroundColor: el.style.backgroundColor };
}

export function captureSnapshot(el: HTMLElement): SnapshotEntry {
  return { el, state: captureState(el), ...baseStyle(el) };
}

function restoreRadioGroup(states: readonly { el: HTMLInputElement; checked: boolean }[]): void {
  const original = states.find((s) => s.checked && s.el.isConnected);
  if (original) {
    if (!original.el.checked) original.el.click();
    return;
  }
  for (const s of states) {
    if (s.el.isConnected && s.el.checked) {
      setNativeChecked(s.el, false);
      dispatch(s.el, "input", "change");
    }
  }
}

function restoreEntry(entry: SnapshotEntry): void {
  const { el, state } = entry;
  switch (state.kind) {
    case "value":
      setNativeValue(el as HTMLInputElement, state.value);
      dispatch(el, "input", "change");
      break;
    case "checked":
      if ((el as HTMLInputElement).checked !== state.checked) el.click();
      break;
    case "radio-group":
      restoreRadioGroup(state.states);
      break;
    case "select": {
      const select = el as HTMLSelectElement;
      const option = select.options[state.selectedIndex];
      setNativeValue(select, option?.value ?? "");
      select.selectedIndex = state.selectedIndex;
      dispatch(el, "input", "change");
      break;
    }
    case "text":
      el.textContent = state.text;
      dispatch(el, "input");
      break;
    case "aria-checked":
      if ((el.getAttribute("aria-checked") === "true") !== state.checked) el.click();
      break;
    case "aria-radio-group": {
      const orig = state.states.find((s) => s.checked && s.el.isConnected);
      if (orig && orig.el.getAttribute("aria-checked") !== "true") orig.el.click();
      break;
    }
    case "aria-combobox":
      if (state.previousText) injectAriaComboboxSync(el, state.previousText);
      break;
  }
  activeHighlights.get(el)?.clear();
  el.style.outline = entry.outline;
  el.style.backgroundColor = entry.backgroundColor;
}

/** INV-3: 스냅샷의 모든 요소를 원래 값과 스타일로 되돌린다. 복원 개수 반환 */
export function undoSnapshot(snapshot: readonly SnapshotEntry[]): number {
  let restored = 0;
  for (const entry of [...snapshot].reverse()) {
    if (!entry.el.isConnected) continue;
    restoreEntry(entry);
    restored += 1;
  }
  return restored;
}

// ---------------------------------------------------------------- injection

const COERCE_FAIL_REASON: Record<string, string> = {
  date: "날짜로 해석할 수 없음",
  number: "숫자 하나로 해석할 수 없음",
  time: "시간으로 해석할 수 없음",
};

function isCustomDatePickerInput(el: Element): boolean {
  return el.closest(".ant-picker, .MuiDatePicker-root, [data-datepicker]") !== null;
}

function dispatchEnterKey(el: Element): void {
  const view = el.ownerDocument.defaultView;
  const KeyCtor = view?.KeyboardEvent ?? (typeof KeyboardEvent !== "undefined" ? KeyboardEvent : view?.Event ?? Event);
  for (const type of ["keydown", "keyup"] as const) {
    el.dispatchEvent(new KeyCtor(type, { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, composed: true }));
  }
}

function injectTextLike(el: HTMLInputElement | HTMLTextAreaElement, raw: string): InjectOutcome {
  if (el.disabled || el.readOnly) return { ok: false, reason: "비활성/읽기 전용 입력 칸" };
  // 전처리가 'trim' 이어도 date/number/time 칸이 형식 불일치로 실패하지 않도록 최종 보정 (불가 시 무환각 실패)
  const type = tagOf(el) === "input" ? el.type.toLowerCase() : "";
  const isCustomPicker = isCustomDatePickerInput(el);
  let value = coerceForInputType(type, raw);
  if (value === null) return { ok: false, reason: `${COERCE_FAIL_REASON[type] ?? "형식 불일치"}: "${raw}" (type=${type})` };
  if (isCustomPicker && type !== "date") {
    const iso = toIsoDate(value);
    if (iso) value = iso;
  }
  if (el.maxLength > 0 && value.length > el.maxLength) {
    return {
      ok: false,
      reason: `최대 ${el.maxLength}자 제한 초과(${value.length}자) — 분할(조각 1/2/3) 전처리를 확인하세요`,
    };
  }
  dispatchFocusEvent(el, "focus");
  dispatchFocusEvent(el, "focusin");
  setNativeValue(el, value);
  dispatchInput(el, value);
  dispatch(el, "change");
  if (isCustomPicker) dispatchEnterKey(el);
  if (value !== "" && readNativeValue(el) !== value) {
    dispatchFocusEvent(el, "blur");
    dispatchFocusEvent(el, "focusout");
    return { ok: false, reason: `입력 형식 불일치 (type=${el.type})` };
  }
  dispatchFocusEvent(el, "blur");
  dispatchFocusEvent(el, "focusout"); // React 등은 focusout 위임으로 blur 검증을 수행
  return { ok: true };
}

function injectCheckbox(el: HTMLInputElement, value: string): InjectOutcome {
  if (el.disabled) return { ok: false, reason: "비활성 체크박스" };
  const desired = parseBoolean(value);
  if (desired === null) return { ok: false, reason: `체크박스 값으로 해석할 수 없음: "${value}"` };
  if (el.checked !== desired) withInjectingEvent(() => el.click()); // 프레임워크가 click 기반 onChange 를 쓰므로 토글 클릭
  return el.checked === desired ? { ok: true } : { ok: false, reason: "체크 상태 변경이 차단됨" };
}

function injectRadio(el: HTMLInputElement, value: string): InjectOutcome {
  const wanted = value.trim().toLowerCase();
  const group = radioGroup(el);
  const target =
    group.find((r) => r.value.toLowerCase() === wanted) ??
    group.find((r) => labelTextOf(r).toLowerCase() === wanted) ??
    (parseBoolean(value) === true ? el : undefined);
  if (!target) return { ok: false, reason: `일치하는 라디오 옵션 없음: "${value}"` };
  if (target.disabled) return { ok: false, reason: "비활성 라디오 옵션" };
  if (!target.checked) withInjectingEvent(() => target.click());
  return { ok: true };
}

/** option.value 정확 일치 → option 텍스트 정확 일치 → 대소문자 무시 포함 매칭 */
export function findOptionIndex(select: HTMLSelectElement, value: string): number {
  const options = Array.from(select.options);
  const trimmed = value.trim();
  const byValue = options.findIndex((o) => o.value === trimmed);
  if (byValue >= 0) return byValue;
  const byText = options.findIndex((o) => (o.textContent ?? "").trim() === trimmed);
  if (byText >= 0) return byText;
  const lower = trimmed.toLowerCase();
  if (lower === "") return -1;
  return options.findIndex((o) => {
    const text = (o.textContent ?? "").trim().toLowerCase();
    return text !== "" && (text.includes(lower) || lower.includes(text));
  });
}

function injectSelect(el: HTMLSelectElement, value: string): InjectOutcome {
  if (el.disabled) return { ok: false, reason: "비활성 선택 상자" };
  const index = findOptionIndex(el, value);
  const option = index >= 0 ? el.options[index] : undefined;
  if (!option) return { ok: false, reason: `일치하는 선택지 없음: "${value}"` };
  setNativeValue(el, option.value);
  el.selectedIndex = index;
  dispatch(el, "input", "change");
  return { ok: true };
}

let injectingDepth = 0;

/** 주입기가 내부적으로 발생시키는 마우스/클릭 이벤트 진행 여부 (피커의 trailing 차단이 자기 클릭을 삼키지 않게) */
export function isInjectingEvent(): boolean {
  return injectingDepth > 0;
}

function withInjectingEvent<T>(fn: () => T): T {
  injectingDepth += 1;
  try {
    return fn();
  } finally {
    injectingDepth -= 1;
  }
}

function dispatchMouse(el: Element, type: "mousedown" | "mouseup" | "click"): void {
  const view = el.ownerDocument.defaultView;
  const Ctor = view?.MouseEvent ?? (typeof MouseEvent !== "undefined" ? MouseEvent : view?.Event ?? Event);
  withInjectingEvent(() => {
    el.dispatchEvent(new Ctor(type, { bubbles: true, composed: true, cancelable: true, button: 0 }));
  });
}

function openCombobox(el: HTMLElement): void {
  const trigger = el.closest<HTMLElement>(".ant-select-selector, .ant-select") ?? el;
  dispatchFocusEvent(el, "focus");
  dispatchFocusEvent(el, "focusin");
  dispatchMouse(trigger, "mousedown");
  dispatchMouse(trigger, "click");
}

function closeCombobox(el: HTMLElement): void {
  const view = el.ownerDocument.defaultView;
  const KeyCtor = view?.KeyboardEvent ?? (typeof KeyboardEvent !== "undefined" ? KeyboardEvent : view?.Event ?? Event);
  el.dispatchEvent(new KeyCtor("keydown", { key: "Escape", bubbles: true, composed: true }));
  dispatchFocusEvent(el, "blur");
  dispatchFocusEvent(el, "focusout");
}

function isHiddenPopupOption(opt: HTMLElement): boolean {
  return opt.closest(".ant-select-dropdown-hidden, [hidden], [aria-hidden='true']") !== null;
}

function findComboboxOptions(el: HTMLElement): HTMLElement[] {
  const doc = el.ownerDocument;
  const refIds = `${el.getAttribute("aria-controls") ?? ""} ${el.getAttribute("aria-owns") ?? ""}`.trim().split(/\s+/).filter(Boolean);
  for (const id of refIds) {
    const container = doc.getElementById(id);
    if (container && !isHiddenPopupOption(container)) {
      const opts = Array.from(container.querySelectorAll<HTMLElement>('[role="option"]')).filter((o) => !isHiddenPopupOption(o));
      if (opts.length > 0) return opts;
    }
  }
  return querySelectorAllDeep(doc, '[role="option"]').filter((o) => !isHiddenPopupOption(o));
}

function matchComboboxOption(options: readonly HTMLElement[], value: string): HTMLElement | undefined {
  const trimmed = value.trim();
  const lower = trimmed.toLowerCase();
  if (!trimmed) return undefined;
  return (
    options.find((o) => (o.getAttribute("data-value") ?? "").trim() === trimmed) ??
    options.find((o) => (o.textContent ?? "").trim() === trimmed) ??
    options.find((o) => (o.textContent ?? "").trim().toLowerCase() === lower) ??
    (lower.length >= 2
      ? options.find((o) => (o.textContent ?? "").trim().toLowerCase().includes(lower))
      : undefined)
  );
}

function selectComboboxOption(el: HTMLElement, options: readonly HTMLElement[], value: string): InjectOutcome {
  const target = matchComboboxOption(options, value);
  if (!target || isForbiddenClickTarget(target) || target.querySelector("a[href], button[type='submit']") !== null) {
    closeCombobox(el);
    return { ok: false, reason: `일치하는 선택지 없음: "${value}"` };
  }
  dispatchMouse(target, "mousedown");
  dispatchMouse(target, "click");
  return { ok: true };
}

function injectAriaComboboxSync(el: HTMLElement, value: string): InjectOutcome {
  if (isAriaDisabled(el)) return { ok: false, reason: "비활성 드롭다운" };
  openCombobox(el);
  const options = findComboboxOptions(el);
  if (options.length === 0) {
    closeCombobox(el);
    return { ok: false, reason: "드롭다운 선택지 목록을 찾지 못했습니다" };
  }
  return selectComboboxOption(el, options, value);
}

async function injectAriaComboboxAsync(el: HTMLElement, value: string): Promise<InjectOutcome> {
  if (isAriaDisabled(el)) return { ok: false, reason: "비활성 드롭다운" };
  openCombobox(el);
  let options = findComboboxOptions(el);
  for (let attempt = 0; options.length === 0 && attempt < 10; attempt += 1) {
    await new Promise((r) => setTimeout(r, 25));
    options = findComboboxOptions(el);
  }
  if (options.length === 0) {
    closeCombobox(el);
    return { ok: false, reason: "드롭다운 선택지 목록을 찾지 못했습니다" };
  }
  return selectComboboxOption(el, options, value);
}

function injectAriaToggle(el: HTMLElement, value: string): InjectOutcome {
  if (isAriaDisabled(el)) return { ok: false, reason: "비활성 토글/스위치" };
  const desired = parseBoolean(value);
  if (desired === null) return { ok: false, reason: `스위치/체크박스 값으로 해석할 수 없음: "${value}"` };
  const current = el.getAttribute("aria-checked") === "true";
  if (current !== desired) withInjectingEvent(() => el.click());
  return { ok: true };
}

function injectAriaRadio(el: HTMLElement, value: string): InjectOutcome {
  if (isAriaDisabled(el)) return { ok: false, reason: "비활성 라디오 옵션" };
  const wanted = value.trim().toLowerCase();
  const group = ariaRadioGroup(el);
  const target =
    group.find((r) => (r.getAttribute("data-value") ?? "").trim().toLowerCase() === wanted) ??
    group.find((r) => (r.getAttribute("aria-label") ?? "").trim().toLowerCase() === wanted) ??
    group.find((r) => (r.textContent ?? "").trim().toLowerCase() === wanted) ??
    (parseBoolean(value) === true ? el : undefined);
  if (!target) return { ok: false, reason: `일치하는 라디오 옵션 없음: "${value}"` };
  if (isAriaDisabled(target)) return { ok: false, reason: "비활성 라디오 옵션" };
  if (target.getAttribute("aria-checked") !== "true") withInjectingEvent(() => target.click());
  return { ok: true };
}

/** 단일 요소에 값 주입 (동기) */
export function injectValue(el: Element, value: string): InjectOutcome {
  if (isAriaCombobox(el)) return injectAriaComboboxSync(el as HTMLElement, value);
  if (isAriaToggle(el)) return injectAriaToggle(el as HTMLElement, value);
  if (isAriaRadio(el)) return injectAriaRadio(el as HTMLElement, value);
  const tag = tagOf(el);
  if (tag === "input") {
    const input = el as HTMLInputElement;
    const type = input.type.toLowerCase();
    if (type === "checkbox") return injectCheckbox(input, value);
    if (type === "radio") return injectRadio(input, value);
    if (TEXT_INPUT_TYPES.has(type)) return injectTextLike(input, value);
    return { ok: false, reason: `지원하지 않는 input type: ${type}` };
  }
  if (tag === "textarea") return injectTextLike(el as HTMLTextAreaElement, value);
  if (tag === "select") return injectSelect(el as HTMLSelectElement, value);
  if (isEditableHost(el)) {
    el.textContent = value;
    dispatch(el, "input");
    return { ok: true };
  }
  return { ok: false, reason: `지원하지 않는 요소: <${tag}>` };
}

// ---------------------------------------------------------------- highlight

/** 지정 시간 동안 테두리만 하이라이트(배경색은 다크모드 보호를 위해 절대 건드리지 않음). durationMs<=0이면 무변경 */
export function highlight(entry: SnapshotEntry, durationMs = HIGHLIGHT_MS): () => void {
  if (durationMs <= 0) return () => undefined;
  const { el } = entry;
  const view = el.ownerDocument.defaultView ?? window;
  const original = baseStyle(el);
  activeHighlights.get(el)?.clear(); // 기존 하이라이트를 먼저 해제 (타이머 중복 방지)
  el.style.outline = HIGHLIGHT_OUTLINE;
  let cleared = false;
  const clear = (): void => {
    if (cleared) return;
    cleared = true;
    view.clearTimeout(timer);
    el.removeEventListener("mousedown", clear);
    el.removeEventListener("keydown", clear);
    if (activeHighlights.get(el)?.clear === clear) activeHighlights.delete(el);
    el.style.outline = original.outline;
  };
  const timer = view.setTimeout(clear, durationMs);
  el.addEventListener("mousedown", clear);
  el.addEventListener("keydown", clear);
  activeHighlights.set(el, { original, clear });
  return clear;
}

// ---------------------------------------------------------------- batch

function resolveElement(root: ParentNode, item: Pick<FillItem, "selector" | "labelAnchor">): HTMLElement | null {
  const bySelector = querySelectorDeep(root, item.selector);
  if (bySelector) return bySelector;
  if (item.labelAnchor) {
    return findByLabelAnchor(root, item.labelAnchor, isFillableElement);
  }
  return null;
}

/**
 * 가능한 필드만 일괄 주입한다. 기본값(highlightMs=0)은 페이지 스타일을 건드리지 않고 텍스트만 깔끔히 입력한다.
 * 주입에 실패한 필드는 원래 값으로 즉시 되돌린다(부분 변경 방지).
 */
export function fillFields(root: ParentNode, items: readonly FillItem[], highlightMs = 0): FillOutcome {
  const snapshot: SnapshotEntry[] = [];
  const missingSelectors: FillExecutionResult["missingSelectors"] = [];
  const failedFields: FillExecutionResult["failedFields"] = [];

  for (const item of items) {
    const el = resolveElement(root, item);
    if (!el) {
      missingSelectors.push({ fieldId: item.fieldId, label: item.label, selector: item.selector });
      continue;
    }
    if (!isFillableElement(el)) {
      failedFields.push({ fieldId: item.fieldId, label: item.label, reason: `지원하지 않는 요소: <${tagOf(el)}>` });
      continue;
    }
    const entry = captureSnapshot(el);
    const outcome = injectValue(el, item.value);
    if (outcome.ok) {
      snapshot.push(entry);
    } else {
      restoreEntry(entry);
      failedFields.push({ fieldId: item.fieldId, label: item.label, reason: outcome.reason });
    }
  }

  if (highlightMs > 0) {
    for (const entry of snapshot) highlight(entry, highlightMs);
  }

  return {
    result: { filledCount: snapshot.length, missingSelectors, failedFields, canUndo: snapshot.length > 0 },
    snapshot,
  };
}

/**
 * React 18/19 커스텀 드롭다운(MUI/AntD)의 비동기 포털 렌더링까지 대기하며 일괄 주입한다.
 */
export async function fillFieldsAsync(
  root: ParentNode,
  items: readonly FillItem[],
  highlightMs = 0,
): Promise<FillOutcome> {
  const snapshot: SnapshotEntry[] = [];
  const missingSelectors: FillExecutionResult["missingSelectors"] = [];
  const failedFields: FillExecutionResult["failedFields"] = [];
  let hadSelectChange = false;

  for (const item of items) {
    const el = resolveElement(root, item);
    if (!el) {
      missingSelectors.push({ fieldId: item.fieldId, label: item.label, selector: item.selector });
      continue;
    }
    if (!isFillableElement(el)) {
      failedFields.push({ fieldId: item.fieldId, label: item.label, reason: `지원하지 않는 요소: <${tagOf(el)}>` });
      continue;
    }
    const isSelectLike = tagOf(el) === "select" || isAriaCombobox(el);
    const entry = captureSnapshot(el);
    let outcome = isAriaCombobox(el) ? await injectAriaComboboxAsync(el, item.value) : injectValue(el, item.value);
    // 연쇄(종속) 드롭다운: 앞 드롭다운 선택 직후 동적으로 로드되는 하위 선택지 대기 재시도
    if (!outcome.ok && isSelectLike && hadSelectChange) {
      for (let retry = 0; !outcome.ok && retry < 3; retry += 1) {
        await new Promise((r) => setTimeout(r, 70));
        outcome = isAriaCombobox(el) ? await injectAriaComboboxAsync(el, item.value) : injectValue(el, item.value);
      }
    }
    if (outcome.ok) {
      snapshot.push(entry);
      if (isSelectLike) hadSelectChange = true;
    } else {
      restoreEntry(entry);
      failedFields.push({ fieldId: item.fieldId, label: item.label, reason: outcome.reason });
    }
  }

  if (highlightMs > 0) {
    for (const entry of snapshot) highlight(entry, highlightMs);
  }

  return {
    result: { filledCount: snapshot.length, missingSelectors, failedFields, canUndo: snapshot.length > 0 },
    snapshot,
  };
}

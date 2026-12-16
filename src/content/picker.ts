/**
 * 요소 피커: 호버 시 입력 칸 파란 테두리, 클릭 시 selector 생성, ESC 취소.
 * 피커가 켜진 동안 페이지의 클릭은 가로채므로 원래 페이지 동작(제출 등)이 실행되지 않는다.
 */
import { buildSelector, describeElement, extractLabelAnchor } from "../core/selector";
import { getLocale, t, type SupportedLocale } from "../shared/i18n";
import type { TransformKind } from "../shared/types";
import { isAriaCombobox, isFillableElement, isInjectingEvent } from "./injector";

const HOVER_OUTLINE = "2px solid #2563eb";
const BANNER_ID = "__pdf_autofill_picker_banner__";
const PRIMARY_BUTTON = 0;
/** 주버튼 누름 이벤트: 사이드 패널에서 탭으로 넘어온 첫 클릭이 포커스 전환으로 씹히지 않게 press 시점에 바로 확정 */
const PRESS_EVENTS = ["pointerdown", "mousedown"] as const;
const RELEASE_EVENTS = ["pointerup", "mouseup"] as const;
/** press 시점 확정 뒤 뒤따라오는 같은 제스처 이벤트(mousedown/mouseup/click)를 삼켜 드롭다운·포커스 부작용 차단 */
const TRAILING_EVENTS = ["mousedown", "pointerup", "mouseup", "click"] as const;
const TRAILING_AFTER_RELEASE_MS = 60;
const TRAILING_MAX_MS = 500;

export type PickerResult =
  | { kind: "picked"; selector: string; selectorHint: string; labelAnchor?: string; suggestedTransform?: TransformKind }
  | { kind: "cancelled"; reason: string };

const SUGGESTED_BY_INPUT_TYPE: Readonly<Record<string, TransformKind>> = {
  date: "date_iso",
  number: "digits_only",
  tel: "digits_only",
};

/** 입력 칸 type 에 맞는 권장 전처리 (date → date_iso, number/tel → digits_only). 없으면 undefined */
export function suggestTransform(el: Element): TransformKind | undefined {
  if (el.tagName.toLowerCase() !== "input") return undefined;
  return SUGGESTED_BY_INPUT_TYPE[(el as HTMLInputElement).type.toLowerCase()];
}

const isLabel = (node: Element): node is HTMLLabelElement => node.tagName.toLowerCase() === "label";

/** <label for=...> 또는 <label><input></label> 이 가리키는 입력 요소 (Shadow DOM 포함) */
function labelControl(label: HTMLLabelElement): Element | null {
  if (label.htmlFor) {
    const root = label.getRootNode();
    if ("getElementById" in root) {
      return (root as Document | ShadowRoot).getElementById(label.htmlFor);
    }
    return label.ownerDocument.getElementById(label.htmlFor);
  }
  return label.control ?? label.querySelector("input, textarea, select");
}

/** Open Shadow DOM 내부 클릭 시 실제 타깃을 얻는다 */
function eventTargetOf(event: Event): EventTarget | null {
  if (typeof event.composedPath === "function") {
    const path = event.composedPath();
    if (path.length > 0) return path[0] ?? event.target;
  }
  return event.target;
}

const COMPOSITE_WRAPPER_SELECTOR = [
  ".ant-select",
  ".ant-picker",
  ".ant-input-affix-wrapper",
  ".ant-input-number",
  ".MuiInputBase-root",
  '[aria-haspopup="listbox"]',
].join(", ");

const CONTROL_DESCENDANT_SELECTOR =
  'input, textarea, select, [role="combobox"], [role="switch"], [role="checkbox"], [role="radio"], [contenteditable]';

function isDisabledOrBlockedNative(el: Element): boolean {
  if ("disabled" in el && Boolean((el as HTMLInputElement | HTMLSelectElement).disabled)) return true;
  if (el.getAttribute("aria-disabled") === "true") return true;
  if (el.tagName.toLowerCase() === "input" && (el as HTMLInputElement).type.toLowerCase() === "password") return true;
  return false;
}

/** 비활성/읽기전용/비밀번호 칸을 클릭했을 때 침묵 무반응 대신 사용자에게 이유를 안내한다 */
export function findBlockedReason(target: EventTarget | null, locale: SupportedLocale = getLocale()): string | null {
  if (!(target instanceof Element)) return null;
  const scope =
    target.closest(".ant-form-item-control-input-content, .ant-select, .ant-picker, .ant-input-affix-wrapper, .MuiInputBase-root") ??
    target;
  const candidates: Element[] = [target, ...Array.from(scope.querySelectorAll("input, textarea, select, [role='combobox'], [role='switch']"))];
  for (const el of candidates) {
    const tag = el.tagName.toLowerCase();
    if (tag === "input" && (el as HTMLInputElement).type.toLowerCase() === "password") {
      return t("pickerBlockedPassword", undefined, locale);
    }
    if (("disabled" in el && Boolean((el as HTMLInputElement).disabled)) || el.getAttribute("aria-disabled") === "true") {
      return t("pickerBlockedDisabled", undefined, locale);
    }
    if (
      (tag === "input" || tag === "textarea") &&
      (el as HTMLInputElement).readOnly &&
      !isAriaCombobox(el)
    ) {
      return t("pickerBlockedReadonly", undefined, locale);
    }
  }
  return null;
}

/** 이벤트 대상에서 가장 가까운 지원 입력 요소를 찾는다 (라벨 · AntD/MUI 복합 래퍼 포함) */
export function findFillableTarget(target: EventTarget | null): HTMLElement | null {
  let node = target instanceof Element ? target : null;
  while (node) {
    if (isFillableElement(node) && !isDisabledOrBlockedNative(node)) return node as HTMLElement;
    if (isLabel(node)) {
      const control = labelControl(node);
      return control && isFillableElement(control) && !isDisabledOrBlockedNative(control) ? (control as HTMLElement) : null;
    }
    node = node.parentElement;
  }
  // AntD Select/DatePicker/AffixWrapper, MUI InputBase 등의 장식 자식(placeholder·아이콘·패딩) 클릭 시 내부 컨트롤 탐색
  if (target instanceof Element) {
    const wrapper = target.closest(COMPOSITE_WRAPPER_SELECTOR);
    if (wrapper) {
      if (isFillableElement(wrapper) && !isDisabledOrBlockedNative(wrapper)) return wrapper as HTMLElement;
      const controls = Array.from(wrapper.querySelectorAll<HTMLElement>(CONTROL_DESCENDANT_SELECTOR)).filter(
        (c) => isFillableElement(c) && !isDisabledOrBlockedNative(c),
      );
      const combobox = controls.find((c) => isAriaCombobox(c));
      if (combobox) return combobox;
      if (controls.length === 1) return controls[0] ?? null;
    }
  }
  return null;
}

export class ElementPicker {
  private hovered: { el: HTMLElement; outline: string } | null = null;
  private banner: HTMLElement | null = null;
  private bannerResetTimer = 0;
  private active = false;
  /** window 캡처가 document 캡처보다 먼저 실행된다 */
  private readonly root: EventTarget;
  private releaseTrailing: (() => void) | null = null;

  private readonly locale: SupportedLocale;
  /** H-2: 악성 웹페이지의 합성 클릭/키 이벤트로 피커를 하이재킹하는 공격을 차단한다 */
  private readonly requireTrusted: boolean;

  constructor(
    private readonly doc: Document,
    private readonly onDone: (result: PickerResult) => void,
    locale?: SupportedLocale,
    requireTrusted = typeof chrome !== "undefined" && Boolean(chrome.runtime?.id),
  ) {
    this.root = doc.defaultView ?? doc;
    this.locale = locale ?? getLocale();
    this.requireTrusted = requireTrusted;
  }

  get isActive(): boolean {
    return this.active;
  }

  start(): void {
    if (this.active) return;
    this.releaseTrailing?.(); // 직전 피커의 남은 제스처 차단이 새 피커의 첫 클릭을 먹지 않게
    this.active = true;
    this.root.addEventListener("mouseover", this.handleOver, true);
    this.root.addEventListener("click", this.handleClick, true);
    for (const type of PRESS_EVENTS) this.root.addEventListener(type, this.handlePress, true);
    for (const type of RELEASE_EVENTS) this.root.addEventListener(type, this.swallow, true);
    this.root.addEventListener("keydown", this.handleKey, true);
    this.showBanner();
  }

  /** 외부에서 취소 (Side Panel 요청 등) */
  cancel(reason = "사용자 취소"): void {
    if (!this.active) return;
    this.stop();
    this.onDone({ kind: "cancelled", reason });
  }

  private stop(): void {
    this.active = false;
    this.root.removeEventListener("mouseover", this.handleOver, true);
    this.root.removeEventListener("click", this.handleClick, true);
    for (const type of PRESS_EVENTS) this.root.removeEventListener(type, this.handlePress, true);
    for (const type of RELEASE_EVENTS) this.root.removeEventListener(type, this.swallow, true);
    this.root.removeEventListener("keydown", this.handleKey, true);
    this.clearHover();
    this.doc.defaultView?.clearTimeout(this.bannerResetTimer);
    this.banner?.remove();
    this.banner = null;
  }

  private flashBannerHint(message: string): void {
    if (!this.banner) return;
    this.banner.textContent = message;
    this.banner.style.background = "#b45309";
    const view = this.doc.defaultView;
    if (!view) return;
    view.clearTimeout(this.bannerResetTimer);
    this.bannerResetTimer = view.setTimeout(() => {
      if (!this.banner) return;
      this.banner.textContent = t("pickerBanner", undefined, this.locale);
      this.banner.style.background = "#1d4ed8";
    }, 2200);
  }

  private showBanner(): void {
    // 하위 iframe 마다 배너가 중복으로 뜨면 작은 폼을 가리므로 최상위 프레임에만 표시
    const view = this.doc.defaultView;
    if (view && view !== view.top) return;
    // 확장 재로드 등으로 페이지에 남아 있을 수 있는 이전 배너 정리
    this.doc.getElementById(BANNER_ID)?.remove();
    const banner = this.doc.createElement("div");
    banner.id = BANNER_ID;
    banner.textContent = t("pickerBanner", undefined, this.locale);
    Object.assign(banner.style, {
      position: "fixed",
      top: "8px",
      left: "50%",
      transform: "translateX(-50%)",
      zIndex: "2147483647",
      background: "#1d4ed8",
      color: "#fff",
      padding: "6px 14px",
      borderRadius: "999px",
      font: "600 13px system-ui, sans-serif",
      pointerEvents: "none",
      boxShadow: "0 2px 8px rgba(0,0,0,.25)",
    });
    (this.doc.body ?? this.doc.documentElement)?.appendChild(banner);
    this.banner = banner;
  }

  private clearHover(): void {
    if (this.hovered) this.hovered.el.style.outline = this.hovered.outline;
    this.hovered = null;
  }

  private readonly swallow = (event: Event): void => {
    if (this.requireTrusted && !event.isTrusted) return;
    if (findFillableTarget(eventTargetOf(event))) event.preventDefault();
    event.stopPropagation();
  };

  private readonly handleOver = (event: Event): void => {
    if (this.requireTrusted && !event.isTrusted) return;
    const el = findFillableTarget(eventTargetOf(event));
    if (el === this.hovered?.el) return;
    this.clearHover();
    if (!el) return;
    this.hovered = { el, outline: el.style.outline };
    el.style.outline = HOVER_OUTLINE;
  };

  /** 주버튼을 누르는 순간 확정 — 포커스 이동/네이티브 팝업은 preventDefault 로 차단 */
  private readonly handlePress = (event: Event): void => {
    if (this.requireTrusted && !event.isTrusted) return;
    const button = (event as MouseEvent).button ?? PRIMARY_BUTTON;
    const target = eventTargetOf(event);
    const el = button === PRIMARY_BUTTON ? findFillableTarget(target) : null;
    this.swallow(event);
    if (el) {
      this.pick(el, true);
      return;
    }
    if (button === PRIMARY_BUTTON) {
      const reason = findBlockedReason(target, this.locale);
      if (reason) this.flashBannerHint(reason);
    }
  };

  /** 합성 클릭·키보드 활성화처럼 누름 없이 click 만 오는 경우 */
  private readonly handleClick = (event: Event): void => {
    if (this.requireTrusted && !event.isTrusted) return;
    event.preventDefault();
    event.stopPropagation();
    const target = eventTargetOf(event);
    const el = findFillableTarget(target);
    if (el) {
      this.pick(el, false);
      return;
    }
    const reason = findBlockedReason(target, this.locale);
    if (reason) this.flashBannerHint(reason);
  };

  /** 같은 제스처의 남은 이벤트(mouseup/click 등)를 삼킨다: click 도착, mouseup 직후, 또는 안전 상한에서 해제 */
  private swallowTrailingGesture(): void {
    const view = this.doc.defaultView;
    if (!view) return;
    let releaseTimer = 0;
    const release = (): void => {
      view.clearTimeout(releaseTimer);
      view.clearTimeout(maxTimer);
      for (const type of TRAILING_EVENTS) this.root.removeEventListener(type, onTrailing, true);
      if (this.releaseTrailing === release) this.releaseTrailing = null;
    };
    const onTrailing = (event: Event): void => {
      if (isInjectingEvent()) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.type === "click") release();
      else if (event.type === "mouseup") releaseTimer = view.setTimeout(release, TRAILING_AFTER_RELEASE_MS);
    };
    const maxTimer = view.setTimeout(release, TRAILING_MAX_MS);
    for (const type of TRAILING_EVENTS) this.root.addEventListener(type, onTrailing, true);
    this.releaseTrailing = release;
  }

  private pick(el: HTMLElement, fromPress: boolean): void {
    const selector = buildSelector(el, this.doc);
    this.stop();
    if (fromPress) this.swallowTrailingGesture();
    if (!selector) {
      this.onDone({ kind: "cancelled", reason: "이 요소에 대한 고유 selector 를 만들 수 없습니다" });
      return;
    }
    const suggestedTransform = suggestTransform(el);
    const labelAnchor = extractLabelAnchor(el);
    this.onDone({
      kind: "picked",
      selector,
      selectorHint: describeElement(el),
      ...(labelAnchor ? { labelAnchor } : {}),
      ...(suggestedTransform ? { suggestedTransform } : {}),
    });
  }

  private readonly handleKey = (event: Event): void => {
    if (this.requireTrusted && !event.isTrusted) return;
    const key = (event as KeyboardEvent).key;
    if (key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      this.cancel("ESC 로 취소됨");
      return;
    }
    // 피커 중 Enter/Space 로 인한 암묵적 폼 제출·버튼 활성화를 차단 (INV-2)
    if (key === "Enter" || key === " ") {
      event.preventDefault();
      event.stopPropagation();
    }
  };
}

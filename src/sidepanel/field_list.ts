/**
 * 필드 매핑 목록 뷰.
 *
 * 행 DOM 은 필드 id 를 key 로 재사용한다(keyed reconcile). 포커스/선택 변경은 클래스만 토글한다.
 * ⚠ 회귀 방지: 행 focusin(= 버튼 mousedown 시점)에 목록 전체를 replaceChildren 하면
 *   mouseup 전에 버튼이 파괴되어 click 이 증발한다. 구조 변경은 필드 추가/삭제 때만 일어난다.
 */
import { describeDocTarget } from "../core/doc_model";
import { describeStatus } from "../core/preview";
import { t, type I18nKey } from "../shared/i18n";
import type { FieldFillPreview, FieldMapping, TransformKind } from "../shared/types";
import { TRANSFORM_KINDS } from "../shared/types";

const TRANSFORM_KEYS: Record<TransformKind, I18nKey> = {
  trim: "transform_trim",
  digits_only: "transform_digits_only",
  no_spaces: "transform_no_spaces",
  date_iso: "transform_date_iso",
  split_1: "transform_split_1",
  split_2: "transform_split_2",
  split_3: "transform_split_3",
};

const FLASH_MS = 1600;

export interface FieldListHandlers {
  onLabelChange(fieldId: string, label: string): void;
  onTransformChange(fieldId: string, transform: TransformKind): void;
  onPick(fieldId: string): void;
  onDuplicate?(fieldId: string): void;
  onDelete(fieldId: string): void;
  onFocus(fieldId: string): void;
}

export interface FieldListState {
  fields: readonly FieldMapping[];
  previews: ReadonlyMap<string, FieldFillPreview>;
  pdfLoaded: boolean;
  pickingFieldId: string | null;
  focusedFieldId: string | null;
}

interface RowRefs {
  li: HTMLLIElement;
  index: HTMLSpanElement;
  label: HTMLInputElement;
  transform: HTMLSelectElement;
  dup: HTMLButtonElement | null;
  del: HTMLButtonElement;
  previewText: HTMLSpanElement;
  statusBadge: HTMLSpanElement;
  pageBadge: HTMLSpanElement;
  target: HTMLSpanElement;
  pick: HTMLButtonElement;
  /** 라벨이 비었을 때 기본값 계산용 현재 순번 */
  position: number;
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> = {},
  children: (Node | string)[] = [],
): HTMLElementTagNameMap[K] {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

const STATUS_CLASS: Record<FieldFillPreview["status"], string> = {
  ready: "ok",
  no_selector: "warn",
  empty_text: "err",
  page_out_of_range: "err",
  source_mismatch: "err",
};

export class FieldListView {
  private readonly rows = new Map<string, RowRefs>();
  private readonly empty: HTMLLIElement;
  private focusedId: string | null = null;

  constructor(
    private readonly container: HTMLElement,
    private readonly handlers: FieldListHandlers,
  ) {
    this.empty = el("li", { className: "empty" });
  }

  render(state: FieldListState): void {
    this.focusedId = state.focusedFieldId;
    const alive = new Set(state.fields.map((f) => f.id));
    for (const [id, refs] of this.rows) {
      if (alive.has(id)) continue;
      refs.li.remove();
      this.rows.delete(id);
    }
    if (state.fields.length === 0) {
      this.renderEmpty(state.pdfLoaded);
      return;
    }
    this.empty.remove();
    state.fields.forEach((field, i) => {
      const refs = this.rows.get(field.id) ?? this.createRow(field.id);
      this.updateRow(refs, field, i, state);
      // 순서가 이미 맞으면 노드를 건드리지 않는다 (이동도 포커스/클릭을 끊을 수 있음)
      const current = this.container.children[i] ?? null;
      if (current !== refs.li) this.container.insertBefore(refs.li, current);
    });
  }

  /** 포커스 행 강조만 토글한다 — DOM 구조는 바꾸지 않는다 */
  setFocused(fieldId: string | null): void {
    this.focusedId = fieldId;
    for (const [id, refs] of this.rows) refs.li.classList.toggle("focused", id === fieldId);
  }

  /** 행을 목록 스크롤 영역 안으로 가져오고 잠시 강조한다 */
  reveal(fieldId: string): void {
    const refs = this.rows.get(fieldId);
    if (!refs) return;
    refs.li.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
    refs.li.classList.remove("flash");
    void refs.li.offsetWidth; // 애니메이션 재시작
    refs.li.classList.add("flash");
    window.setTimeout(() => refs.li.classList.remove("flash"), FLASH_MS);
  }

  private renderEmpty(pdfLoaded: boolean): void {
    this.empty.replaceChildren(
      el("strong", { textContent: pdfLoaded ? t("emptyFieldsTitleLoaded") : t("emptyFieldsTitleEmpty") }),
      el("span", {
        textContent: pdfLoaded ? t("emptyFieldsHintLoaded") : t("emptyFieldsHintEmpty"),
      }),
    );
    if (this.empty.parentElement !== this.container) this.container.replaceChildren(this.empty);
  }

  private createRow(fieldId: string): RowRefs {
    const h = this.handlers;
    const index = el("span", { className: "index" });
    index.setAttribute("aria-hidden", "true");
    const label = el("input", { className: "label", placeholder: t("labelPlaceholder"), spellcheck: false });
    const transform = el("select", { className: "transform", title: t("transformTitle") });
    for (const kind of TRANSFORM_KINDS) transform.append(el("option", { value: kind, textContent: t(TRANSFORM_KEYS[kind]) }));
    const dup = h.onDuplicate
      ? el("button", { type: "button", className: "icon-btn ghost", textContent: "⧉", title: t("duplicateFieldTitle") })
      : null;
    const del = el("button", { type: "button", className: "delete icon-btn", textContent: "✕" });
    const previewText = el("span", { className: "preview-text" });
    const statusBadge = el("span", { className: "status-badge" });
    const pageBadge = el("span", { className: "page-badge" });
    const target = el("span", { className: "target" });
    const pick = el("button", { type: "button", className: "pick" });

    const headChildren: (Node | string)[] = dup ? [index, label, dup, del] : [index, label, del];
    const li = el("li", { className: "field-row" }, [
      el("div", { className: "row-head" }, headChildren),
      el("div", { className: "preview" }, [previewText, statusBadge, pageBadge]),
      el("div", { className: "row-link" }, [target, transform, pick]),
    ]);
    li.dataset.fieldId = fieldId;
    const refs: RowRefs = { li, index, label, transform, dup, del, previewText, statusBadge, pageBadge, target, pick, position: 0 };

    label.addEventListener("change", () => h.onLabelChange(fieldId, label.value.trim() || `필드 ${refs.position + 1}`));
    transform.addEventListener("change", () => h.onTransformChange(fieldId, transform.value as TransformKind));
    pick.addEventListener("click", () => h.onPick(fieldId));
    dup?.addEventListener("click", () => h.onDuplicate?.(fieldId));
    del.addEventListener("click", () => h.onDelete(fieldId));
    li.addEventListener("focusin", () => h.onFocus(fieldId));
    li.addEventListener("click", (event) => {
      // 행의 빈 곳 클릭도 선택으로 취급 (포커스를 받지 않는 영역)
      if (event.target === li || (event.target as HTMLElement).closest(".preview")) h.onFocus(fieldId);
    });
    this.rows.set(fieldId, refs);
    return refs;
  }

  private updateRow(refs: RowRefs, field: FieldMapping, i: number, state: FieldListState): void {
    refs.position = i;
    const picking = state.pickingFieldId === field.id;
    const linked = Boolean(field.selector);
    refs.li.classList.toggle("focused", field.id === this.focusedId);
    refs.li.classList.toggle("picking", picking);
    refs.li.classList.toggle("linked", linked);

    refs.index.textContent = String(i + 1);
    if (document.activeElement !== refs.label) refs.label.value = field.label;
    refs.label.placeholder = t("labelPlaceholder");
    refs.label.setAttribute("aria-label", `필드 ${i + 1} 라벨`);
    TRANSFORM_KINDS.forEach((kind, idx) => {
      const opt = refs.transform.options[idx];
      if (opt) opt.textContent = t(TRANSFORM_KEYS[kind]);
    });
    refs.transform.title = t("transformTitle");
    refs.transform.value = field.transform;
    refs.transform.setAttribute("aria-label", `${field.label} ${t("transformTitle")}`);
    if (refs.dup) refs.dup.title = t("duplicateFieldTitle");
    refs.del.title = `${field.label} 삭제`;
    refs.del.setAttribute("aria-label", `${field.label} 필드 삭제`);

    this.updatePreview(refs, field, state);

    refs.target.textContent = linked ? (field.selectorHint ?? field.selector ?? "") : t("noTarget");
    refs.target.title = field.selector ?? "";
    refs.target.classList.toggle("muted", !linked);
    refs.pick.textContent = picking ? t("pickActive") : linked ? t("pickAgain") : t("pickStart");
    refs.pick.className = picking ? "pick picking" : linked ? "pick linked" : "pick primary-soft";
    refs.pick.setAttribute("aria-pressed", String(picking));
    refs.pick.title = picking ? t("pickActive") : t("pickStart");
  }

  private updatePreview(refs: RowRefs, field: FieldMapping, state: FieldListState): void {
    const preview = state.previews.get(field.id);
    refs.pageBadge.textContent = field.docTarget ? describeDocTarget(field.docTarget) : `p.${field.page}`;
    if (!state.pdfLoaded || !preview) {
      refs.previewText.textContent = t("previewEmptyDoc");
      refs.previewText.title = "";
      refs.previewText.classList.add("muted");
      refs.statusBadge.hidden = true;
      return;
    }
    refs.previewText.textContent = preview.extractedText || t("previewEmptyVal");
    refs.previewText.title = preview.extractedText;
    refs.previewText.classList.toggle("muted", !preview.extractedText);
    refs.statusBadge.hidden = false;
    refs.statusBadge.className = `status-badge ${STATUS_CLASS[preview.status]}`;
    refs.statusBadge.textContent = describeStatus(preview.status);
  }
}

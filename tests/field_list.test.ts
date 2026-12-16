// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FieldListView, type FieldListHandlers, type FieldListState } from "../src/sidepanel/field_list";
import type { FieldFillPreview, FieldMapping } from "../src/shared/types";

function field(id: string, extra: Partial<FieldMapping> = {}): FieldMapping {
  return { id, label: `라벨 ${id}`, page: 1, rect: { x: 0.1, y: 0.1, w: 0.2, h: 0.05 }, selector: null, transform: "trim", ...extra } as FieldMapping;
}

type MockHandlers = { [K in keyof FieldListHandlers]: ReturnType<typeof vi.fn> };

function makeHandlers(): MockHandlers {
  return {
    onLabelChange: vi.fn(),
    onTransformChange: vi.fn(),
    onPick: vi.fn(),
    onDelete: vi.fn(),
    onFocus: vi.fn(),
  };
}

/** 실제 브라우저처럼 mousedown → focus(focusin) → (요소가 아직 DOM에 있을 때만) click 을 재현한다 */
function realisticClick(button: HTMLElement): boolean {
  button.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
  button.focus();
  if (!button.isConnected) return false; // mouseup 전에 DOM이 파괴되면 click 이 증발한다
  button.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true }));
  button.click();
  return true;
}

let container: HTMLOListElement;
let handlers: MockHandlers;
let view: FieldListView;
let state: FieldListState;

function rowOf(id: string): HTMLElement {
  const row = container.querySelector<HTMLElement>(`[data-field-id="${id}"]`);
  if (!row) throw new Error(`row ${id} missing`);
  return row;
}

function button(id: string, cls: string): HTMLButtonElement {
  const el = rowOf(id).querySelector<HTMLButtonElement>(`button.${cls}`);
  if (!el) throw new Error(`${cls} missing`);
  return el;
}

beforeEach(() => {
  document.body.innerHTML = `<ol id="list"></ol>`;
  container = document.getElementById("list") as HTMLOListElement;
  handlers = makeHandlers();
  view = new FieldListView(container, handlers as unknown as FieldListHandlers);
  state = {
    fields: [field("a"), field("b", { selector: "#name", selectorHint: "이름" })],
    previews: new Map<string, FieldFillPreview>(),
    pdfLoaded: false,
    pickingFieldId: null,
    focusedFieldId: "a",
  };
  // main.ts 와 동일한 배선: 포커스 변경 시 클래스만 갱신
  handlers.onFocus.mockImplementation((id: string) => view.setFocused(id));
  view.render(state);
});

describe("FieldListView — 포커스 없는 행의 버튼 클릭 회귀 (mousedown → focusin → click)", () => {
  it("삭제 버튼이 DOM 파괴 없이 정상 실행된다", () => {
    const del = button("b", "delete");
    expect(realisticClick(del)).toBe(true);
    expect(handlers.onFocus).toHaveBeenCalledWith("b");
    expect(handlers.onDelete).toHaveBeenCalledWith("b");
  });

  it("웹 칸 찍기 / 다시 찍기 버튼이 정상 실행된다", () => {
    expect(realisticClick(button("b", "pick"))).toBe(true);
    expect(handlers.onPick).toHaveBeenCalledWith("b");
    view.setFocused("b");
    expect(realisticClick(button("a", "pick"))).toBe(true);
    expect(handlers.onPick).toHaveBeenLastCalledWith("a");
  });

  it("포커스 변경은 .focused 클래스만 옮기고 행 DOM 노드를 재사용한다", () => {
    const rowA = rowOf("a");
    const rowB = rowOf("b");
    expect(rowA.classList.contains("focused")).toBe(true);
    view.setFocused("b");
    expect(rowOf("a")).toBe(rowA);
    expect(rowOf("b")).toBe(rowB);
    expect(rowA.classList.contains("focused")).toBe(false);
    expect(rowB.classList.contains("focused")).toBe(true);
  });

  it("상태 재렌더링도 기존 행/버튼 노드를 유지한다 (keyed reconcile)", () => {
    const del = button("a", "delete");
    view.render({ ...state, focusedFieldId: "b" });
    expect(del.isConnected).toBe(true);
    expect(button("a", "delete")).toBe(del);
  });
});

describe("FieldListView — 렌더링", () => {
  it("빈 목록이면 PDF 유무에 따라 다음 행동을 안내한다", () => {
    view.render({ ...state, fields: [] });
    expect(container.textContent).toContain("PDF");
    view.render({ ...state, fields: [], pdfLoaded: true });
    expect(container.textContent).toContain("드래그");
  });

  it("웹 칸 찍기 성공 시 같은 행이 즉시 '연결됨'으로 갱신된다", () => {
    view.render({ ...state, pickingFieldId: "a" });
    const row = rowOf("a");
    expect(button("a", "pick").textContent).toContain("찍는 중");
    expect(row.classList.contains("picking")).toBe(true);

    const linked = { ...state, fields: [field("a", { selector: "#email", selectorHint: "이메일 (input)" }), state.fields[1]!] };
    view.render({ ...linked, pickingFieldId: null });
    expect(rowOf("a")).toBe(row);
    expect(row.classList.contains("picking")).toBe(false);
    expect(row.classList.contains("linked")).toBe(true);
    expect(button("a", "pick").textContent).toContain("다시 찍기");
    expect(row.querySelector(".target")?.textContent).toContain("이메일 (input)");
  });

  it("삭제된 필드의 행을 제거하고 순서·번호를 갱신한다", () => {
    view.render({ ...state, fields: [state.fields[1]!] });
    expect(container.querySelectorAll(".field-row")).toHaveLength(1);
    expect(rowOf("b").querySelector(".index")?.textContent).toBe("1");
  });

  it("추출 미리보기와 상태 배지를 표시한다", () => {
    const previews = new Map<string, FieldFillPreview>([
      ["b", { fieldId: "b", label: "라벨 b", selector: "#name", extractedText: "홍길동", status: "ready" }],
    ]);
    view.render({ ...state, pdfLoaded: true, previews });
    expect(rowOf("b").querySelector(".preview-text")?.textContent).toBe("홍길동");
    expect(rowOf("b").querySelector(".status-badge")?.className).toContain("ok");
  });

  it("편집 중인 라벨 입력값은 재렌더링으로 덮어쓰지 않는다", () => {
    const input = rowOf("a").querySelector<HTMLInputElement>("input.label")!;
    input.focus();
    input.value = "입력 중";
    view.render(state);
    expect(input.value).toBe("입력 중");
    input.dispatchEvent(new Event("change"));
    expect(handlers.onLabelChange).toHaveBeenCalledWith("a", "입력 중");
  });

  it("전처리 변경을 전달한다", () => {
    const select = rowOf("a").querySelector<HTMLSelectElement>("select.transform")!;
    select.value = "digits_only";
    select.dispatchEvent(new Event("change"));
    expect(handlers.onTransformChange).toHaveBeenCalledWith("a", "digits_only");
  });

  it("reveal 은 새 행을 강조 클래스로 표시한다", () => {
    view.reveal("b");
    expect(rowOf("b").classList.contains("flash")).toBe(true);
    view.reveal("missing"); // 없는 id 는 무시
  });
});

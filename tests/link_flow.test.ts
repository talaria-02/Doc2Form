// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { fillFields, undoSnapshot, type SnapshotEntry } from "../src/content/injector";
import { ElementPicker, type PickerResult } from "../src/content/picker";
import { buildStructuredDoc } from "../src/core/doc_model";
import type { PositionedTextItem } from "../src/core/pdf_extract";
import { docSource, pdfSource } from "../src/core/preview";
import type { ContentRequest, FillResponse, PickerEvent } from "../src/shared/messages";
import { createDocField, createField, updateField } from "../src/shared/storage";
import type { AutofillTemplate } from "../src/shared/types";
import {
  PickerSession,
  describeLinkOutcome,
  instantFill,
  type TabTransport,
} from "../src/sidepanel/link_flow";
import { resolveLinkedTransform } from "../src/sidepanel/panel_logic";

function createDomTransport(doc: Document, tabId = 42): {
  transport: TabTransport;
  sent: { tabId: number; request: ContentRequest }[];
  undo: () => number;
} {
  const sent: { tabId: number; request: ContentRequest }[] = [];
  let lastSnapshot: SnapshotEntry[] = [];
  const transport: TabTransport = {
    activeTabId: async () => tabId,
    send: async <T,>(targetTabId: number, request: ContentRequest): Promise<T> => {
      sent.push({ tabId: targetTabId, request });
      if (request.type === "FILL_FIELDS") {
        const { result, snapshot } = fillFields(doc, request.items);
        if (snapshot.length > 0) lastSnapshot = snapshot;
        const response: FillResponse = { ...result, canUndo: lastSnapshot.length > 0 };
        return response as T;
      }
      if (request.type === "UNDO_LAST_FILL") {
        const restoredCount = undoSnapshot(lastSnapshot);
        lastSnapshot = [];
        return { restoredCount } as T;
      }
      return { ok: true } as T;
    },
  };
  return {
    transport,
    sent,
    undo: () => {
      const n = undoSnapshot(lastSnapshot);
      lastSnapshot = [];
      return n;
    },
  };
}

describe("PickerSession & instantFill (2단계 즉각 반영)", () => {
  it("새 필드 크롭 직후 자동 피커 시작 -> 연속 크롭 시 이전 피커를 조용히 교체한다", async () => {
    const { transport, sent } = createDomTransport(document, 10);
    const session = new PickerSession(transport);

    await session.start("f1");
    expect(session.pickingFieldId).toBe("f1");

    await session.start("f2");
    expect(session.pickingFieldId).toBe("f2");
    expect(sent.map((s) => s.request)).toEqual([
      { type: "START_PICKER", fieldId: "f1" },
      { type: "START_PICKER", fieldId: "f2" },
    ]);

    // 이전 필드 f1 의 늦은 취소 이벤트는 무시된다
    const stale: PickerEvent = { type: "PICKER_CANCELLED", fieldId: "f1", reason: "새 피커 요청으로 대체됨" };
    expect(session.resolve(stale, 10)).toEqual({ kind: "ignore" });
    expect(session.pickingFieldId).toBe("f2");
  });

  it("PDF 크롭 -> 날짜 칸 1번 클릭 -> date_iso 자동 설정 + 즉시 값 입력 + Undo 복원", async () => {
    document.body.innerHTML = `<form><input id="receiptDate" type="date" /></form>`;
    const dateInput = document.getElementById("receiptDate") as HTMLInputElement;
    const { transport, undo } = createDomTransport(document, 7);
    const session = new PickerSession(transport);

    const pdfItems: PositionedTextItem[] = [
      { str: "2026년 12월 14일", x1: 0.2, y1: 0.2, x2: 0.5, y2: 0.24, cx: 0.35, cy: 0.22 },
    ];
    const source = pdfSource(1, (page) => (page === 1 ? pdfItems : undefined));

    const field = createField({ id: "f-date", label: "접수일자", page: 1, rect: { x: 0.15, y: 0.15, w: 0.4, h: 0.1 } });
    let tpl: AutofillTemplate = {
      id: "t1",
      name: "테스트",
      urlPattern: "",
      fields: [field],
      createdAt: "2026-12-14T00:00:00Z",
      updatedAt: "2026-12-14T00:00:00Z",
    };

    await session.start(field.id);

    // 사용자가 왼쪽 웹페이지의 date 입력칸을 1번 누름 (pointerdown/mousedown 시점 즉시 확정)
    const picked: PickerResult[] = [];
    const picker = new ElementPicker(document, (r) => picked.push(r));
    picker.start();
    dateInput.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
    expect(picked).toHaveLength(1);
    expect(picked[0]?.kind).toBe("picked");
    if (picked[0]?.kind !== "picked") throw new Error("expected picked");

    const resolution = session.resolve(
      {
        type: "PICKER_RESULT",
        fieldId: field.id,
        selector: picked[0].selector,
        selectorHint: picked[0].selectorHint,
        ...(picked[0].suggestedTransform ? { suggestedTransform: picked[0].suggestedTransform } : {}),
      },
      7,
    );
    expect(resolution.kind).toBe("linked");
    if (resolution.kind !== "linked") throw new Error("expected linked");

    const nextTransform = resolveLinkedTransform(field.transform, resolution.suggestedTransform);
    expect(nextTransform).toBe("date_iso");

    tpl = updateField(
      tpl,
      field.id,
      { selector: resolution.selector, selectorHint: resolution.selectorHint, transform: nextTransform },
      "2026-12-14T00:00:01Z",
    );
    const updated = tpl.fields[0]!;
    const outcome = await instantFill(transport, resolution.tabId, updated, source);

    expect(outcome.kind).toBe("filled");
    expect(dateInput.value).toBe("2026-12-14");

    const status = describeLinkOutcome(updated.label, resolution.selectorHint, outcome);
    expect(status.kind).toBe("ok");
    expect(status.text).toContain("연결 및 입력 완료");
    expect(status.text).toContain("2026-12-14");

    // Undo 시 원래 빈 값으로 복원 (INV-3)
    expect(undo()).toBe(1);
    expect(dateInput.value).toBe("");
  });

  it("Word/한글 표 셀 클릭 -> number 칸 1번 클릭 -> digits_only 자동 설정 + 즉시 값 입력", async () => {
    document.body.innerHTML = `<form><input id="resultVal" type="number" /></form>`;
    const numInput = document.getElementById("resultVal") as HTMLInputElement;
    const { transport } = createDomTransport(document, 9);
    const session = new PickerSession(transport);

    const doc = buildStructuredDoc("docx", [
      {
        kind: "table",
        table: {
          tableIndex: 0,
          rows: [
            [
              { text: "시험결과", colSpan: 1, rowSpan: 1 },
              { text: "523.4 MPa", colSpan: 1, rowSpan: 1 },
            ],
          ],
        },
      },
    ]);
    const field = createDocField({
      id: "f-num",
      label: "시험결과",
      docTarget: { kind: "cell", tableIndex: 0, rowIndex: 0, colIndex: 1 },
    });

    await session.start(field.id);
    const resolution = session.resolve(
      {
        type: "PICKER_RESULT",
        fieldId: field.id,
        selector: "#resultVal",
        selectorHint: "input#resultVal",
        suggestedTransform: "digits_only",
      },
      9,
    );
    expect(resolution.kind).toBe("linked");
    if (resolution.kind !== "linked") throw new Error("expected linked");

    const updated = {
      ...field,
      selector: resolution.selector,
      selectorHint: resolution.selectorHint,
      transform: resolveLinkedTransform(field.transform, resolution.suggestedTransform),
    };
    const outcome = await instantFill(transport, resolution.tabId, updated, docSource(doc));
    expect(outcome.kind).toBe("filled");
    expect(numInput.value).toBe("523.4");
  });

  it("mousedown 으로 첫 클릭 확정 직후 뒤따르는 click 이 페이지로 새지 않는다", () => {
    document.body.innerHTML = `<form id="f"><select id="sel"><option value="a">A</option></select></form>`;
    const sel = document.getElementById("sel") as HTMLSelectElement;
    const pageClick = vi.fn();
    sel.addEventListener("click", pageClick);

    const results: PickerResult[] = [];
    const picker = new ElementPicker(document, (r) => results.push(r));
    picker.start();

    sel.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
    sel.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true, button: 0 }));
    sel.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }));

    expect(results).toHaveLength(1);
    expect(results[0]?.kind).toBe("picked");
    expect(pageClick).not.toHaveBeenCalled();
  });
});

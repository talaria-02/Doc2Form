import { describe, expect, it } from "vitest";
import {
  createQueue,
  currentQueueItem,
  enqueueFiles,
  markQueueItem,
  queueProgress,
  removeQueueItem,
  selectQueueIndex,
  stepQueue,
} from "../src/core/doc_queue";
import { createDocField, createField, loadPanelPrefs, type StorageAreaLike } from "../src/shared/storage";
import type { AutofillTemplate } from "../src/shared/types";
import { chooseTemplateForSource, templateKindPrefix, templateSourceKind } from "../src/sidepanel/panel_logic";

const f = (name: string) => ({ name });

function makeTemplate(id: string, name: string, kind: "pdf" | "doc" | "empty"): AutofillTemplate {
  const fields =
    kind === "pdf"
      ? [createField({ id: `${id}-f1`, label: "번호", page: 1, rect: { x: 0.1, y: 0.1, w: 0.2, h: 0.05 } })]
      : kind === "doc"
        ? [createDocField({ id: `${id}-f1`, label: "번호", docTarget: { kind: "cell", tableIndex: 0, rowIndex: 0, colIndex: 1 } })]
        : [];
  return { id, name, urlPattern: "", fields, createdAt: "2026-12-14T00:00:00Z", updatedAt: "2026-12-14T00:00:00Z" };
}

describe("doc_queue", () => {
  it("자연어 숫자 순으로 정렬하고(sample_2 < sample_10) ◀/▶ 이동과 완료 진행률을 추적한다", () => {
    let seq = 0;
    let q = createQueue<{ name: string }>();
    q = enqueueFiles(q, [f("report_10.pdf"), f("report_2.pdf"), f("report_1.pdf")], "replace", () => `id-${++seq}`);
    expect(q.items.map((i) => i.name)).toEqual(["report_1.pdf", "report_2.pdf", "report_10.pdf"]);
    expect(currentQueueItem(q)?.name).toBe("report_1.pdf");
    expect(queueProgress(q)).toEqual({ total: 3, filled: 0, position: 1 });

    // 경계 클램프: 0번에서 뒤로 이동해도 그대로
    expect(stepQueue(q, -1)).toBe(q);

    // 완료 표시 후 다음 문서 이동
    q = markQueueItem(q, q.items[0]!.id, { status: "filled", filledCount: 9 });
    q = stepQueue(q, 1);
    expect(currentQueueItem(q)?.name).toBe("report_2.pdf");
    expect(queueProgress(q)).toEqual({ total: 3, filled: 1, position: 2 });

    // 직접 선택 & 끝에서 앞으로 이동 시 클램프
    q = selectQueueIndex(q, 2);
    expect(currentQueueItem(q)?.name).toBe("report_10.pdf");
    expect(stepQueue(q, 1)).toBe(q);
  });

  it("append 시 새 파일을 추가하고 같은 이름 파일은 교체·초기화하며, 삭제 시 인덱스를 안전 보정한다", () => {
    let seq = 0;
    let q = enqueueFiles(createQueue<{ name: string }>(), [f("a.pdf"), f("b.pdf")], "replace", () => `id-${++seq}`);
    q = markQueueItem(q, q.items[0]!.id, { status: "filled", filledCount: 5 });
    q = enqueueFiles(q, [f("c.docx"), f("a.pdf")], "append", () => `id-${++seq}`);
    expect(q.items.map((i) => i.name)).toEqual(["a.pdf", "b.pdf", "c.docx"]);
    expect(q.items[0]?.status).toBe("pending"); // 재업로드된 파일은 pending 으로 초기화

    // 현재 1번 선택 후 0번 삭제 -> currentIndex 0 으로 당겨짐
    q = selectQueueIndex(q, 1);
    q = removeQueueItem(q, 0);
    expect(q.currentIndex).toBe(0);
    expect(currentQueueItem(q)?.name).toBe("b.pdf");

    // 마지막 항목 삭제 -> 이전 인덱스로 보정
    q = selectQueueIndex(q, 1);
    q = removeQueueItem(q, 1);
    expect(q.currentIndex).toBe(0);
    expect(currentQueueItem(q)?.name).toBe("b.pdf");
  });
});

describe("chooseTemplateForSource (PDF ↔ Word·한글 형식 전환 시 필드 혼동 방지)", () => {
  it("PDF 템플릿 사용 중 Word 문서를 열면 저장된 Word 템플릿으로 자동 전환한다", () => {
    const pdfTpl = makeTemplate("t-pdf", "성적서 PDF", "pdf");
    const docTpl = makeTemplate("t-doc", "성적서 Word", "doc");

    expect(templateSourceKind(pdfTpl)).toBe("pdf");
    expect(templateKindPrefix(pdfTpl)).toBe("[PDF] ");
    expect(templateKindPrefix(docTpl)).toBe("[문서] ");

    const decision = chooseTemplateForSource([pdfTpl, docTpl], "t-pdf", "doc");
    expect(decision).toEqual({ nextId: "t-doc", switched: true, reason: "matched_existing" });

    // 다시 PDF 를 열면 이전에 쓰던 PDF 템플릿으로 복귀
    const back = chooseTemplateForSource([pdfTpl, docTpl], "t-doc", "pdf", { pdf: "t-pdf", doc: "t-doc" });
    expect(back).toEqual({ nextId: "t-pdf", switched: true, reason: "matched_existing" });
  });

  it("Word 템플릿이 아직 없을 때 Word 문서를 열면 기존 PDF 템플릿을 보존한 채 빈 선택(null)으로 전환한다", () => {
    const pdfTpl = makeTemplate("t-pdf", "성적서 PDF", "pdf");
    const decision = chooseTemplateForSource([pdfTpl], "t-pdf", "doc");
    expect(decision).toEqual({ nextId: null, switched: true, reason: "cleared_mismatch" });
  });

  it("구버전 panelPrefs(autoPick 만 존재) 로드 시 autoFillOnLoad 는 기본값 true 로 하위 호환된다", async () => {
    const area: StorageAreaLike = {
      get: async () => ({ panelPrefs: { autoPick: false } }),
      set: async () => undefined,
    };
    expect(await loadPanelPrefs(area)).toEqual({ autoPick: false, autoFillOnLoad: true, locale: "auto" });
  });
});

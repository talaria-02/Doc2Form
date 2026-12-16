/**
 * 2단계 즉시 반영 흐름 (Chrome 비의존 — 탭 통신은 TabTransport 로 주입):
 *   ① 문서에서 필드 추가 → 자동으로 웹 칸 찍기(피커) 시작
 *   ② 웹 페이지 입력 칸 1번 클릭 → PICKER_RESULT → 매핑 저장 + 그 1개 필드를 즉시 FILL_FIELDS
 *
 * INV-2: FILL_FIELDS 는 값 주입 + 하이라이트만 한다(제출 없음). INV-3: content script 가 Undo 스냅샷을 남긴다.
 */
import { previewFrom, type FieldTextSource } from "../core/preview";
import type { SupportedLocale } from "../shared/i18n";
import type { ContentRequest, FillResponse, PickerEvent } from "../shared/messages";
import type { FieldFillPreview, FieldMapping } from "../shared/types";
import { resolvePickerEvent, type PickerResolution } from "./panel_logic";

export interface TabTransport {
  activeTabId(): Promise<number>;
  send<T>(tabId: number, request: ContentRequest): Promise<T>;
}

export type SessionResolution =
  | Exclude<PickerResolution, { kind: "linked" }>
  | (Extract<PickerResolution, { kind: "linked" }> & { tabId: number });

/**
 * 진행 중인 피커(필드·탭)를 하나만 유지한다.
 * 새 필드로 시작하면 이전 피커를 조용히 교체한다: 상태를 await 이전에 먼저 바꿔
 * 이전 필드의 늦은 PICKER_CANCELLED 가 패널에 "취소됨" 토스트로 새지 않게 한다.
 */
export class PickerSession {
  private fieldId: string | null = null;
  private tabId: number | null = null;
  private generation = 0;

  constructor(private readonly transport: TabTransport) {}

  get pickingFieldId(): string | null {
    return this.fieldId;
  }

  async start(fieldId: string, locale?: SupportedLocale): Promise<void> {
    const generation = ++this.generation;
    const previousTab = this.tabId;
    this.fieldId = fieldId;
    this.tabId = null;
    try {
      const tabId = await this.transport.activeTabId();
      if (generation !== this.generation) return;
      this.tabId = tabId;
      // 같은 탭이면 START_PICKER 가 content 쪽에서 이전 피커를 대체한다
      if (previousTab !== null && previousTab !== tabId) await this.cancelRemote(previousTab);
      await this.transport.send(tabId, { type: "START_PICKER", fieldId, ...(locale ? { locale } : {}) });
    } catch (error) {
      if (generation === this.generation) {
        this.reset();
        if (previousTab !== null) await this.cancelRemote(previousTab);
      }
      throw error;
    }
  }

  /** 진행 중이던 피커를 끈다. 끌 것이 있었으면 true */
  async cancel(): Promise<boolean> {
    if (this.fieldId === null) return false;
    const tabId = this.tabId;
    this.generation += 1;
    this.reset();
    if (tabId !== null) await this.cancelRemote(tabId);
    return true;
  }

  /** content script 이벤트를 현재 세션 기준으로 해석한다. 연결/취소면 세션을 비운다 */
  resolve(event: PickerEvent, senderTabId: number | undefined): SessionResolution {
    const tabId = this.tabId;
    const resolution = resolvePickerEvent(event, senderTabId, { pickingFieldId: this.fieldId, pickerTabId: tabId });
    // 일치하는 결과는 항상 피커 탭에서 온다(resolvePickerEvent 가 탭 일치를 요구)
    if (resolution.kind === "ignore" || tabId === null) return { kind: "ignore" };
    this.reset();
    return resolution.kind === "linked" ? { ...resolution, tabId } : resolution;
  }

  private reset(): void {
    this.fieldId = null;
    this.tabId = null;
  }

  private async cancelRemote(tabId: number): Promise<void> {
    await this.transport.send(tabId, { type: "CANCEL_PICKER" }).catch(() => undefined);
  }
}

// ---------------------------------------------------------------- 즉시 입력

export type InstantFillOutcome =
  | { kind: "filled"; value: string; result: FillResponse }
  | { kind: "skipped"; reason: string }
  | { kind: "failed"; reason: string };

const SKIP_REASON: Record<Exclude<FieldFillPreview["status"], "ready">, string> = {
  empty_text: "추출값이 비어 있어 입력하지 않았습니다 (문서의 영역/셀 위치를 확인하세요)",
  no_selector: "웹 칸이 연결되지 않았습니다",
  page_out_of_range: "현재 문서에 이 필드의 페이지/위치가 없습니다",
  source_mismatch: "지금 열린 문서 형식(PDF ↔ Word·한글)과 필드 형식이 달라 입력하지 않았습니다",
};

/** 방금 연결된 필드 1개만 그 자리에서 웹 칸에 채운다 */
export async function instantFill(
  transport: TabTransport,
  tabId: number,
  field: FieldMapping,
  source: FieldTextSource | null,
): Promise<InstantFillOutcome> {
  if (!source) return { kind: "skipped", reason: "문서가 열려 있지 않아 값을 입력하지 않았습니다" };
  const preview = previewFrom(field, source);
  if (preview.status !== "ready" || !preview.selector) {
    return { kind: "skipped", reason: SKIP_REASON[preview.status === "ready" ? "no_selector" : preview.status] };
  }
  const value = preview.extractedText;
  const result = await transport.send<FillResponse>(tabId, {
    type: "FILL_FIELDS",
    items: [
      {
        fieldId: field.id,
        label: field.label,
        selector: preview.selector,
        ...(field.labelAnchor ? { labelAnchor: field.labelAnchor } : {}),
        value,
      },
    ],
  });
  if (result.filledCount > 0) return { kind: "filled", value, result };
  if (result.missingSelectors.length) return { kind: "failed", reason: "웹 페이지에서 연결한 칸을 찾지 못했습니다" };
  return { kind: "failed", reason: result.failedFields[0]?.reason ?? "알 수 없는 이유로 입력되지 않았습니다" };
}

export interface LinkStatus {
  text: string;
  kind: "ok" | "warn";
}

/** 상태 바 문구: '연결 및 입력 완료: 접수일자 → 2026-12-14 (Undo 가능)' 또는 입력하지 못한 이유 */
export function describeLinkOutcome(label: string, selectorHint: string, outcome: InstantFillOutcome, note = ""): LinkStatus {
  if (outcome.kind === "filled") {
    return { text: `연결 및 입력 완료: ${label} → ${outcome.value} (Undo 가능)${note}`, kind: "ok" };
  }
  const verb = outcome.kind === "skipped" ? "입력 안 함" : "입력 실패";
  return { text: `연결됨: ${label} → ${selectorHint} · ${verb}: ${outcome.reason}${note}`, kind: "warn" };
}

/** 필드 추가 직후 자동 피커를 켜지 못했을 때의 부드러운 안내 (빨간 에러 대신) */
export const AUTO_PICK_BLOCKED_HINT = "필드 추가됨 — 웹 칸에 바로 연결하려면 사이트 접근 허용 또는 확장 아이콘 재클릭";

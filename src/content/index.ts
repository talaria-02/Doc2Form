/**
 * Content Script 진입점. Side Panel 이 chrome.scripting.executeScript 로 온디맨드 주입한다.
 * 중복 주입 시에도 리스너가 한 번만 등록되도록 window 플래그로 가드한다.
 *
 * INV-1: 외부 네트워크 호출 없음. INV-2: 제출 금지 (injector 참고). INV-3: lastFillSnapshot 으로 Undo.
 */
import type { SupportedLocale } from "../shared/i18n";
import { isContentRequest, type ContentRequest, type PickerEvent } from "../shared/messages";
import { fillFieldsAsync, undoSnapshot, type SnapshotEntry } from "./injector";
import { ElementPicker, type PickerResult } from "./picker";

declare global {
  interface Window {
    __pdfFormAutofillInstalled__?: boolean;
  }
}

let lastFillSnapshot: SnapshotEntry[] = [];
let picker: ElementPicker | null = null;

function notifyPanel(event: PickerEvent): void {
  chrome.runtime.sendMessage(event).catch(() => {
    // Side Panel 이 닫혀 있으면 수신자가 없다 — 무시해도 안전
  });
}

function startPicker(fieldId: string, locale?: SupportedLocale): void {
  picker?.cancel("새 피커 요청으로 대체됨");
  picker = new ElementPicker(
    document,
    (result: PickerResult) => {
      picker = null;
      if (result.kind === "picked") {
        notifyPanel({
          type: "PICKER_RESULT",
          fieldId,
          selector: result.selector,
          selectorHint: result.selectorHint,
          ...(result.labelAnchor ? { labelAnchor: result.labelAnchor } : {}),
          ...(result.suggestedTransform ? { suggestedTransform: result.suggestedTransform } : {}),
        });
      } else {
        notifyPanel({ type: "PICKER_CANCELLED", fieldId, reason: result.reason });
      }
    },
    locale,
    true, // H-2: 프로덕션 content script 에서는 사용자 실제 입력(isTrusted)만 허용
  );
  picker.start();
}

function handleSync(request: Exclude<ContentRequest, { type: "FILL_FIELDS" }>): unknown {
  switch (request.type) {
    case "PING":
      return { ok: true, origin: window.location.origin };
    case "START_PICKER":
      startPicker(request.fieldId, request.locale);
      return { ok: true };
    case "CANCEL_PICKER":
      picker?.cancel("Side Panel 에서 취소됨");
      return { ok: true };
    case "UNDO_LAST_FILL": {
      const restoredCount = undoSnapshot(lastFillSnapshot);
      lastFillSnapshot = [];
      return { restoredCount };
    }
  }
}

if (!window.__pdfFormAutofillInstalled__) {
  window.__pdfFormAutofillInstalled__ = true;
  chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id || !isContentRequest(message)) return false;
    if (message.type === "FILL_FIELDS") {
      // H-4: 교차 출처(Cross-Origin) iframe 으로 민감 데이터가 주입되는 것을 콘텐츠 스크립트 경계에서 차단
      if (message.expectedOrigin && window.location.origin !== message.expectedOrigin) {
        sendResponse({
          filledCount: 0,
          missingSelectors: message.items.map((i) => ({ fieldId: i.fieldId, label: i.label, selector: i.selector })),
          failedFields: [],
          canUndo: lastFillSnapshot.length > 0,
        });
        return false;
      }
      void fillFieldsAsync(document, message.items)
        .then(({ result, snapshot }) => {
          // 새 주입이 하나라도 성공했을 때만 Undo 대상을 교체한다
          if (snapshot.length > 0) lastFillSnapshot = snapshot;
          sendResponse({ ...result, canUndo: lastFillSnapshot.length > 0 });
        })
        .catch((error: unknown) => {
          sendResponse({ error: error instanceof Error ? error.message : String(error) });
        });
      return true;
    }
    try {
      sendResponse(handleSync(message));
    } catch (error) {
      sendResponse({ error: error instanceof Error ? error.message : String(error) });
    }
    return false;
  });
}

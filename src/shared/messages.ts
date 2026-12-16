/**
 * Side Panel ↔ Content Script ↔ Service Worker 메시지 계약.
 * chrome.runtime 메시지는 외부 데이터로 간주하고 타입 가드로 검증한다.
 */
import { isSupportedLocale, type SupportedLocale } from "./i18n";
import { isTransformKind, type FillExecutionResult, type FillItem, type TransformKind } from "./types";

export const CONTENT_SCRIPT_FILE = "content.js";

/** Side Panel → Content Script */
export type ContentRequest =
  | { type: "PING" }
  | { type: "START_PICKER"; fieldId: string; locale?: SupportedLocale }
  | { type: "CANCEL_PICKER" }
  | { type: "FILL_FIELDS"; items: FillItem[]; expectedOrigin?: string }
  | { type: "UNDO_LAST_FILL" };

export interface PingResponse {
  ok: true;
  origin?: string;
}
export interface UndoResponse {
  restoredCount: number;
}
export type FillResponse = FillExecutionResult;

/** Content Script → Side Panel (runtime broadcast) */
export type PickerEvent =
  | {
      type: "PICKER_RESULT";
      fieldId: string;
      selector: string;
      selectorHint: string;
      labelAnchor?: string;
      suggestedTransform?: TransformKind;
    }
  | { type: "PICKER_CANCELLED"; fieldId: string; reason: string };

/** Service Worker → Side Panel */
export interface RunAutofillCommand {
  type: "RUN_AUTOFILL_COMMAND";
}

export type PanelEvent = PickerEvent | RunAutofillCommand;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
const isString = (v: unknown): v is string => typeof v === "string";

export function isFillItem(v: unknown): v is FillItem {
  return (
    isObject(v) &&
    isString(v.fieldId) &&
    isString(v.label) &&
    isString(v.selector) &&
    (v.labelAnchor === undefined || isString(v.labelAnchor)) &&
    isString(v.value)
  );
}

export function isContentRequest(v: unknown): v is ContentRequest {
  if (!isObject(v) || !isString(v.type)) return false;
  switch (v.type) {
    case "PING":
    case "CANCEL_PICKER":
    case "UNDO_LAST_FILL":
      return true;
    case "START_PICKER":
      return isString(v.fieldId) && (v.locale === undefined || isSupportedLocale(v.locale));
    case "FILL_FIELDS":
      return (
        Array.isArray(v.items) &&
        v.items.every(isFillItem) &&
        (v.expectedOrigin === undefined || isString(v.expectedOrigin))
      );
    default:
      return false;
  }
}

export function isPanelEvent(v: unknown): v is PanelEvent {
  if (!isObject(v) || !isString(v.type)) return false;
  switch (v.type) {
    case "PICKER_RESULT":
      return (
        isString(v.fieldId) &&
        isString(v.selector) &&
        isString(v.selectorHint) &&
        (v.labelAnchor === undefined || isString(v.labelAnchor)) &&
        (v.suggestedTransform === undefined || isTransformKind(v.suggestedTransform))
      );
    case "PICKER_CANCELLED":
      return isString(v.fieldId) && isString(v.reason);
    case "RUN_AUTOFILL_COMMAND":
      return true;
    default:
      return false;
  }
}

import { describe, expect, it } from "vitest";
import { isContentRequest, isFillItem, isPanelEvent } from "../src/shared/messages";

describe("isContentRequest", () => {
  it.each([
    { type: "PING" },
    { type: "CANCEL_PICKER" },
    { type: "UNDO_LAST_FILL" },
    { type: "START_PICKER", fieldId: "f1" },
    { type: "FILL_FIELDS", items: [{ fieldId: "f", label: "l", selector: "#a", value: "v" }] },
    { type: "FILL_FIELDS", items: [] },
  ])("accepts %j", (msg) => expect(isContentRequest(msg)).toBe(true));

  it.each([
    null,
    "PING",
    {},
    { type: "START_PICKER" },
    { type: "FILL_FIELDS", items: [{ fieldId: "f", selector: "#a", value: 1 }] },
    { type: "FILL_FIELDS" },
    { type: "SUBMIT_FORM" },
  ])("rejects %j", (msg) => expect(isContentRequest(msg)).toBe(false));
});

describe("isPanelEvent", () => {
  it("validates picker results, cancellations and commands", () => {
    expect(isPanelEvent({ type: "PICKER_RESULT", fieldId: "f", selector: "#a", selectorHint: "a" })).toBe(true);
    expect(isPanelEvent({ type: "PICKER_RESULT", fieldId: "f", selector: "#a" })).toBe(false);
    expect(isPanelEvent({ type: "PICKER_CANCELLED", fieldId: "f", reason: "esc" })).toBe(true);
    expect(isPanelEvent({ type: "RUN_AUTOFILL_COMMAND" })).toBe(true);
    expect(isPanelEvent({ type: "OTHER" })).toBe(false);
    expect(isPanelEvent(undefined)).toBe(false);
  });

  it("isFillItem requires all string fields", () => {
    expect(isFillItem({ fieldId: "a", label: "b", selector: "c", value: "" })).toBe(true);
    expect(isFillItem({ fieldId: "a", label: "b", selector: null, value: "" })).toBe(false);
  });
});

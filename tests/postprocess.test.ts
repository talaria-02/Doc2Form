import { describe, expect, it } from "vitest";
import {
  applyTransform,
  digitsOnly,
  normalizeWhitespace,
  removeSpaces,
  toIsoDate,
} from "../src/core/postprocess";

describe("trim", () => {
  it("trims and collapses whitespace including newlines and tabs", () => {
    expect(normalizeWhitespace("  스테인리스\n\t 볼트   M8 ")).toBe("스테인리스 볼트 M8");
    expect(applyTransform("  a   b ", "trim")).toBe("a b");
  });
});

describe("digits_only", () => {
  it("keeps digits, dots and hyphens only", () => {
    expect(digitsOnly("Tel. 02-1234-5678")).toBe("02-1234-5678");
    expect(applyTransform("523.4 MPa", "digits_only")).toBe("523.4");
    expect(applyTransform("없음", "digits_only")).toBe("");
    expect(digitsOnly("온도 -12.5 ℃")).toBe("-12.5");
    expect(digitsOnly("1,234 개")).toBe("1234");
  });
});

describe("no_spaces", () => {
  it("removes every whitespace character", () => {
    expect(removeSpaces("KTR - 2026 - 12345")).toBe("KTR-2026-12345");
    expect(applyTransform(" A B\nC ", "no_spaces")).toBe("ABC");
  });
});

describe("date_iso", () => {
  it.each([
    ["2026. 12. 14", "2026-12-14"],
    ["2026.12.14.", "2026-12-14"],
    ["2026-1-5", "2026-01-05"],
    ["2026/03/09", "2026-03-09"],
    ["2026년 12월 14일", "2026-12-14"],
    ["2026년12월4일", "2026-12-04"],
    ["접수일: 2026. 2. 28 (토)", "2026-02-28"],
    ["20261214", "2026-12-14"],
  ])("normalizes %s → %s", (input, expected) => {
    expect(toIsoDate(input)).toBe(expected);
    expect(applyTransform(input, "date_iso")).toBe(expected);
  });

  it.each(["2026. 13. 01", "2026. 02. 30", "날짜 미기재", "12/14/2026"])(
    "does not guess for unparseable or invalid date %s",
    (input) => {
      expect(toIsoDate(input)).toBeNull();
      expect(applyTransform(`  ${input} `, "date_iso")).toBe(input);
    },
  );

  it("accepts leap day only in leap years", () => {
    expect(toIsoDate("2028. 2. 29")).toBe("2028-02-29");
    expect(toIsoDate("2026. 2. 29")).toBeNull();
  });
});

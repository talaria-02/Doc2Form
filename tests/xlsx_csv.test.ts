// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { fillFields } from "../src/content/injector";
import { decodeCsvBytes, parseCsv, parseDelimitedRows } from "../src/core/csv_doc";
import { extractDocText } from "../src/core/doc_model";
import { detectSourceFormat, parseStructuredDoc, unsupportedFileMessage } from "../src/core/doc_open";
import { docSource, fillPlanFrom } from "../src/core/preview";
import { MAX_XLSX_COLS, colIndexFromRef, excelSerialToIsoDate, parseXlsx } from "../src/core/xlsx_doc";
import { SAMPLE_ROWS, buildCsv, buildXlsx } from "../scripts/doc_fixtures.mjs";

const DEMO_DIR = resolve(__dirname, "../demo");

describe("Slice C — Excel (.xlsx) 로컬 파서", () => {
  it("열 문자 참조와 Excel 직렬 날짜를 정확히 변환한다", () => {
    expect(colIndexFromRef("A1")).toBe(0);
    expect(colIndexFromRef("Z9")).toBe(25);
    expect(colIndexFromRef("AA1")).toBe(26);
    expect(colIndexFromRef("bad")).toBe(-1);
    expect(excelSerialToIsoDate(46370)).toBe("2026-12-14");
    expect(excelSerialToIsoDate(25569)).toBe("1970-01-01");
  });

  it("sharedStrings, inlineStr, 숫자, boolean, 날짜 직렬값과 다중 시트를 모두 읽는다", () => {
    const bytes = buildXlsx([
      {
        name: "기본정보",
        rows: [
          ["성적서 번호", "KTR-2026-12345"],
          ["접수일자", { type: "n", value: 46370, style: 1 }],
          ["시험결과", { type: "n", value: 523.4 }],
          ["인라인", { type: "inlineStr", value: "직접문자열" }],
          ["합격여부", { type: "b", value: true }],
        ],
      },
      {
        name: "상세시료",
        rows: [["시료코드", "SMP-01"]],
      },
    ]);

    expect(detectSourceFormat("report.xlsx", bytes)).toBe("xlsx");
    const doc = parseStructuredDoc(bytes, "xlsx", "report.xlsx");
    expect(doc.format).toBe("xlsx");
    expect(doc.tables).toHaveLength(2);
    expect(extractDocText(doc, { kind: "cell", tableIndex: 0, rowIndex: 0, colIndex: 1 })).toBe("KTR-2026-12345");
    expect(extractDocText(doc, { kind: "cell", tableIndex: 0, rowIndex: 1, colIndex: 1 })).toBe("2026-12-14");
    expect(extractDocText(doc, { kind: "cell", tableIndex: 0, rowIndex: 2, colIndex: 1 })).toBe("523.4");
    expect(extractDocText(doc, { kind: "cell", tableIndex: 0, rowIndex: 3, colIndex: 1 })).toBe("직접문자열");
    expect(extractDocText(doc, { kind: "cell", tableIndex: 0, rowIndex: 4, colIndex: 1 })).toBe("TRUE");
    expect(extractDocText(doc, { kind: "cell", tableIndex: 1, rowIndex: 0, colIndex: 1 })).toBe("SMP-01");
  });

  it("악의적인 거대 열 좌표(XFD1)는 MAX_XLSX_COLS 상한으로 안전하게 무시한다", () => {
    const sheetXml =
      `<?xml version="1.0" encoding="UTF-8"?>` +
      `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>` +
      `<row r="1"><c r="A1" t="inlineStr"><is><t>정상</t></is></c><c r="XFD1" t="inlineStr"><is><t>폭탄</t></is></c></row>` +
      `</sheetData></worksheet>`;
    const wbXml =
      `<?xml version="1.0" encoding="UTF-8"?>` +
      `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheets><sheet name="S1" sheetId="1"/></sheets></workbook>`;
    const malicious = zipSync({
      "xl/workbook.xml": strToU8(wbXml),
      "xl/worksheets/sheet1.xml": strToU8(sheetXml),
    });

    const doc = parseXlsx(malicious);
    expect(doc.tables[0]!.rows[0]!.length).toBeLessThanOrEqual(MAX_XLSX_COLS);
    expect(doc.tables[0]!.rows[0]![0]!.text).toBe("정상");
  });

  it("구형 .xls(OLE2)는 HWP 로 오인하지 않고 명확한 안내 문구를 제공한다", () => {
    const fakeOle = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0]);
    expect(detectSourceFormat("legacy.xls", fakeOle)).toBeNull();
    expect(unsupportedFileMessage("legacy.xls")).toContain(".xlsx");
  });
});

describe("Slice C — CSV / TSV 로컬 파서", () => {
  it("따옴표 안 쉼표·줄바꿈·이중 따옴표(\"\")와 UTF-8 BOM 을 RFC 4180 대로 파싱한다", () => {
    const rows = parseDelimitedRows('항목,값\r\n"비고","첫줄\r\n""인용"", 둘째줄"\r\n', ",");
    expect(rows).toEqual([
      ["항목", "값"],
      ["비고", '첫줄\n"인용", 둘째줄'],
    ]);

    const csvBytes = buildCsv(SAMPLE_ROWS);
    expect(detectSourceFormat("sample.csv", csvBytes)).toBe("csv");
    const doc = parseCsv(csvBytes, "sample.csv");
    expect(extractDocText(doc, { kind: "cell", tableIndex: 0, rowIndex: 0, colIndex: 1 })).toBe("KTR-2026-12345");
    expect(extractDocText(doc, { kind: "cell", tableIndex: 0, rowIndex: 8, colIndex: 1 })).toBe(
      "KS B 0802 시험방법에 따름.\n시료는 의뢰인 제공품임.",
    );
  });

  it("TSV(탭 구분) 파일과 EUC-KR 인코딩 한글 CSV 를 정상 디코딩한다", () => {
    const tsvBytes = buildCsv(SAMPLE_ROWS, "\t");
    expect(detectSourceFormat("data.tsv", tsvBytes)).toBe("csv");
    const tsvDoc = parseCsv(tsvBytes, "data.tsv");
    expect(extractDocText(tsvDoc, { kind: "cell", tableIndex: 0, rowIndex: 3, colIndex: 1 })).toBe("스테인리스 볼트 M8");

    // EUC-KR 바이트: "가나다" = B0 A1 B3 AA B4 D9
    const eucKr = new Uint8Array([0xb0, 0xa1, 0xb3, 0xaa, 0xb4, 0xd9]);
    expect(decodeCsvBytes(eucKr)).toBe("가나다");
  });
});

describe("Slice C — E2E: sample.xlsx & sample.csv → test-form.html 자동 입력", () => {
  it("sample-docs-template.json 그대로 sample.xlsx 와 sample.csv 에서 9개 칸을 모두 자동 입력한다", () => {
    const formHtml = readFileSync(resolve(DEMO_DIR, "test-form.html"), "utf8");
    const templateJson = JSON.parse(readFileSync(resolve(DEMO_DIR, "sample-docs-template.json"), "utf8"));
    const fields = templateJson[0].fields;

    for (const [label, doc] of [
      ["xlsx", parseXlsx(buildXlsx(SAMPLE_ROWS))],
      ["csv", parseCsv(buildCsv(SAMPLE_ROWS), "sample.csv")],
    ] as const) {
      document.body.innerHTML = formHtml;
      const plan = fillPlanFrom(fields, docSource(doc));
      expect(plan.skipped, label).toHaveLength(0);
      const { result } = fillFields(document, plan.items);
      expect(result.filledCount, label).toBe(9);
      expect(result.failedFields, label).toHaveLength(0);
      expect((document.getElementById("reportNo") as HTMLInputElement).value, label).toBe("KTR-2026-12345");
      expect((document.getElementById("receivedDate") as HTMLInputElement).value, label).toBe("2026-12-14");
      expect((document.getElementById("resultValue") as HTMLInputElement).value, label).toBe("1523.4");
      expect((document.getElementById("verdict") as HTMLSelectElement).value, label).toBe("PASS");
    }
  });
});

#!/usr/bin/env node
/**
 * 데모용 Word/한글 시험성적서 양식 생성기 (네트워크 사용 없음).
 *
 * 출력:
 *   demo/sample.docx                 Word 시험성적서 (표: 항목 | 값)
 *   demo/sample.hwpx                 한글(HWPX) 시험성적서 — 같은 표 구조
 *   demo/sample.hwp                  한글 5.0 바이너리(OLE2) 시험성적서 — 같은 표 구조 (본문 deflate 압축)
 *   demo/sample-docs-template.json   위 세 파일 공용 템플릿 (표1의 값 셀 → demo/test-form.html)
 *
 * 접수일자·시험결과는 일부러 전처리 'trim'(기본값)으로 두어, 주입기의 date/number 안전 변환을 데모한다.
 */
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { strToU8, zipSync } from "fflate";
import { SAMPLE_ROWS, buildCsv, buildDocx, buildHwp, buildHwpx, buildXlsx } from "../scripts/doc_fixtures.mjs";

const here = dirname(fileURLToPath(import.meta.url));

/** 행 라벨 → [웹 폼 selector, 전처리] */
const MAPPING = {
  "성적서 번호": ["#reportNo", "no_spaces"],
  접수일자: ["#receivedDate", "trim"],
  의뢰인: ['input[name="clientName"]', "trim"],
  시료명: ['input[name="sampleName"]', "trim"],
  시험항목: ["#testItem", "trim"],
  시험결과: ["#resultValue", "trim"],
  연락처: ['input[name="phone"]', "digits_only"],
  판정: ["#verdict", "trim"],
  비고: ["#remarks", "trim"],
};

const fields = SAMPLE_ROWS.map(([label], rowIndex) => {
  const [selector, transform] = MAPPING[label];
  return {
    id: `doc-field-${rowIndex + 1}`,
    label,
    page: 1,
    rect: { x: 0, y: 0, w: 1, h: 1 },
    selector,
    selectorHint: selector,
    transform,
    docTarget: { kind: "cell", tableIndex: 0, rowIndex, colIndex: 1 },
  };
});

const template = [
  {
    id: "demo-docs-report",
    name: "데모 시험성적서 (Word/한글) -> test-form.html",
    urlPattern: "test-form.html",
    createdAt: "2026-12-14T00:00:00.000Z",
    updatedAt: "2026-12-14T00:00:00.000Z",
    fields,
  },
];

/** 숨김 시트 + 병합 셀 + 분할/달력/시간/연쇄 드롭다운 전체 시나리오용 데모 Excel */
function buildAllScenariosXlsx() {
  const wbXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<sheets>` +
    `<sheet name="숨김_내부코드표" sheetId="1" state="hidden" r:id="rId1"/>` +
    `<sheet name="통합시나리오" sheetId="2" r:id="rId2"/>` +
    `</sheets></workbook>`;
  const relsXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>` +
    `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>` +
    `</Relationships>`;
  const hiddenSheet =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>` +
    `<row r="1"><c r="A1" t="inlineStr"><is><t>이 시트는 숨김 시트라 화면에 보이면 안 됨</t></is></c></row>` +
    `</sheetData></worksheet>`;
  const scenarioRows = [
    ["성적서 번호", "KTR-2026-12345"],
    ["접수일자", "2026년 12월 14일"],
    ["희망 시간", "오후 2시 30분"],
    ["시험결과", "1,523.4 MPa"],
    ["전화번호", "Tel. 02-1234-5678"],
    ["사업자번호", "123-45-67890"],
    ["이메일", "qa.test@ktr.or.kr"],
    ["시/도", "경기도"],
    ["시/군/구", "성남시"],
    ["시험항목", "경도 시험 (Rockwell HRC)"],
    ["판정", "적합"],
    ["긴급 여부", "예"],
    ["의뢰인", "(주)한국테크"],
    ["시료명", "스테인리스 볼트 M8"],
  ];
  const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const dataRowsXml = scenarioRows
    .map(
      ([k, v], idx) =>
        `<row r="${idx + 2}"><c r="A${idx + 2}" t="inlineStr"><is><t>${esc(k)}</t></is></c><c r="B${idx + 2}" t="inlineStr"><is><t>${esc(v)}</t></is></c></row>`,
    )
    .join("");
  const visibleSheet =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>` +
    `<row r="1"><c r="A1" t="inlineStr"><is><t>통합 시나리오 시험성적서 (A1:B1 병합)</t></is></c></row>` +
    dataRowsXml +
    `</sheetData><mergeCells count="1"><mergeCell ref="A1:B1"/></mergeCells></worksheet>`;
  const contentTypes =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
    `<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>` +
    `<Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>` +
    `</Types>`;
  const rootRels =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
    `</Relationships>`;
  return zipSync(
    {
      "[Content_Types].xml": strToU8(contentTypes),
      "_rels/.rels": strToU8(rootRels),
      "xl/workbook.xml": strToU8(wbXml),
      "xl/_rels/workbook.xml.rels": strToU8(relsXml),
      "xl/worksheets/sheet1.xml": strToU8(hiddenSheet),
      "xl/worksheets/sheet2.xml": strToU8(visibleSheet),
    },
    { mtime: new Date("2026-12-16T00:00:00Z") },
  );
}

writeFileSync(join(here, "sample.docx"), buildDocx());
writeFileSync(join(here, "sample.hwpx"), buildHwpx());
writeFileSync(join(here, "sample.hwp"), buildHwp());
writeFileSync(join(here, "sample.xlsx"), buildXlsx());
writeFileSync(join(here, "sample.csv"), buildCsv());
writeFileSync(join(here, "sample-merged-hidden.xlsx"), buildAllScenariosXlsx());
writeFileSync(join(here, "sample-docs-template.json"), `${JSON.stringify(template, null, 2)}\n`);
console.log("✅ demo/sample.docx, sample.hwpx, sample.hwp, sample.xlsx, sample.csv, sample-merged-hidden.xlsx 생성 완료");

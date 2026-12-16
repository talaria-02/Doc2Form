#!/usr/bin/env node
/**
 * 다중 문서 큐·자동 반영 테스트용 데모 파일 일괄 생성기 (demo/batch/).
 *
 * 생성 결과:
 *   demo/batch/report_01.pdf ~ report_03.pdf     (sample-template.json 과 동일 좌표)
 *   demo/batch/report_01.docx ~ report_03.docx   (sample-docs-template.json 과 동일 표 구조)
 *   demo/batch/report_01.hwpx ~ report_02.hwpx   (sample-docs-template.json 과 동일 표 구조)
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, rgb } from "pdf-lib";
import { buildCsv, buildDocx, buildHwpx, buildXlsx } from "../scripts/doc_fixtures.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, "batch");
mkdirSync(outDir, { recursive: true });

const PAGE_W = 595.28;
const PAGE_H = 841.89;
const FONT_SIZE = 11;
const TABLE = { left: 50, top: 150, labelW: 120, valueW: 375, rowH: 34, lineGap: 15 };

const FONT_CANDIDATES = [
  process.env.FONT_PATH,
  "C:/Windows/Fonts/malgun.ttf",
  "/System/Library/Fonts/Supplemental/AppleGothic.ttf",
  "/usr/share/fonts/truetype/nanum/NanumGothic.ttf",
].filter(Boolean);

function findFont() {
  const found = FONT_CANDIDATES.find((p) => existsSync(p));
  if (!found) throw new Error("한글 TTF 글꼴을 찾지 못했습니다");
  return found;
}

const CASES = [
  {
    name: "report_01",
    rows: [
      ["성적서 번호", "KTR-2026-10001"],
      ["접수일자", "2026. 12. 14"],
      ["의뢰인", "(주)한국테크 Hankook Tech Co."],
      ["시료명", "스테인리스 볼트 M8"],
      ["시험항목", "인장강도 (Tensile Strength)"],
      ["시험결과", "523.4 MPa"],
      ["연락처", "Tel. 02-1234-5678"],
      ["판정", "적합"],
      ["비고", "KS B 0802 시험방법에 따름.\n시료는 의뢰인 제공품임."],
    ],
  },
  {
    name: "report_02",
    rows: [
      ["성적서 번호", "KTR-2026-10002"],
      ["접수일자", "2026년 12월 15일"],
      ["의뢰인", "대한정밀(주)"],
      ["시료명", "탄소강 너트 M10"],
      ["시험항목", "경도 시험 (Rockwell HRC)"],
      ["시험결과", "612.8 MPa"],
      ["연락처", "031-987-6543"],
      ["판정", "부적합"],
      ["비고", "표면 열처리 편차 확인.\n재시험 요청 예정."],
    ],
  },
  {
    name: "report_03",
    rows: [
      ["성적서 번호", "KTR-2026-10003"],
      ["접수일자", "2026-12-16"],
      ["의뢰인", "서울소재연구소"],
      ["시료명", "알루미늄 플랜지 6061-T6"],
      ["시험항목", "항복강도 (Yield Strength)"],
      ["시험결과", "310.2 MPa"],
      ["연락처", "02-555-0199"],
      ["판정", "적합"],
      ["비고", "상온(23℃) 조건 측정 완료.\n특이사항 없음."],
    ],
  },
];

async function generatePdf(fontBytes, item) {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  doc.setTitle(`시험성적서 (${item.name})`);
  const font = await doc.embedFont(fontBytes, { subset: true });

  const page = doc.addPage([PAGE_W, PAGE_H]);
  page.drawText("시험성적서 Test Report", { x: 50, y: PAGE_H - 80, size: 22, font });
  page.drawText(`문서 묶음 데모: ${item.name}.pdf`, { x: 50, y: PAGE_H - 110, size: 10, font, color: rgb(0.3, 0.3, 0.3) });

  let top = TABLE.top;
  for (const [label, value] of item.rows) {
    const valueLines = value.split("\n");
    const rowH = TABLE.rowH + (valueLines.length - 1) * TABLE.lineGap;
    const yBottom = PAGE_H - top - rowH;
    const border = { borderColor: rgb(0.4, 0.4, 0.4), borderWidth: 0.8 };
    page.drawRectangle({ x: TABLE.left, y: yBottom, width: TABLE.labelW, height: rowH, color: rgb(0.94, 0.95, 0.97), ...border });
    page.drawRectangle({ x: TABLE.left + TABLE.labelW, y: yBottom, width: TABLE.valueW, height: rowH, ...border });

    const firstBaseline = PAGE_H - top - 21;
    page.drawText(label, { x: TABLE.left + 8, y: firstBaseline, size: FONT_SIZE, font });
    valueLines.forEach((line, idx) => {
      page.drawText(line, { x: TABLE.left + TABLE.labelW + 10, y: firstBaseline - idx * TABLE.lineGap, size: FONT_SIZE, font });
    });
    top += rowH;
  }

  return doc.save();
}

async function main() {
  const fontBytes = readFileSync(findFont());
  for (const item of CASES) {
    const pdfBytes = await generatePdf(fontBytes, item);
    writeFileSync(join(outDir, `${item.name}.pdf`), pdfBytes);
    writeFileSync(join(outDir, `${item.name}.docx`), buildDocx(item.rows));
    if (item.name !== "report_03") {
      writeFileSync(join(outDir, `${item.name}.hwpx`), buildHwpx(item.rows));
      writeFileSync(join(outDir, `${item.name}.xlsx`), buildXlsx(item.rows));
      writeFileSync(join(outDir, `${item.name}.csv`), buildCsv(item.rows));
    }
  }
  console.log("✅ demo/batch/ 에 PDF 3종, DOCX 3종, HWPX 2종, XLSX 2종, CSV 2종 생성 완료");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

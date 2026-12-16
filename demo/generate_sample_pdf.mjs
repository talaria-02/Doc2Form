#!/usr/bin/env node
/**
 * 데모용 디지털 PDF(시험성적서 양식) 생성기 — 한글·영문·숫자 포함.
 *
 * 출력:
 *   demo/sample.pdf              2페이지 시험성적서 (텍스트 레이어 보유)
 *   demo/sample_layout.json      값 셀의 정규화 영역 + 기대 추출 텍스트 (통합 테스트 정답지)
 *   demo/sample-template.json    demo/test-form.html 에 매핑된 템플릿 (Side Panel 가져오기용)
 *
 * 한글 글꼴: FONT_PATH 환경변수 → OS 기본 한글 글꼴 순으로 탐색한다 (네트워크 사용 없음).
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, rgb } from "pdf-lib";

const here = dirname(fileURLToPath(import.meta.url));
const PAGE_W = 595.28; // A4 pt
const PAGE_H = 841.89;
const FONT_SIZE = 11;

const FONT_CANDIDATES = [
  process.env.FONT_PATH,
  "C:/Windows/Fonts/malgun.ttf",
  "/System/Library/Fonts/Supplemental/AppleGothic.ttf",
  "/usr/share/fonts/truetype/nanum/NanumGothic.ttf",
].filter(Boolean);

function findFont() {
  const found = FONT_CANDIDATES.find((p) => existsSync(p));
  if (!found) {
    throw new Error(
      `한글 TTF 글꼴을 찾지 못했습니다. FONT_PATH=/path/to/font.ttf 로 지정하세요. 탐색 경로: ${FONT_CANDIDATES.join(", ")}`,
    );
  }
  return found;
}

/**
 * 값 셀 정의. lines[i] 는 drawText 단위로 나뉜 조각(실제 PDF 의 분절 텍스트 아이템 재현).
 * gap: 이전 조각 끝과의 간격(pt). 0이면 붙여 씀(한글 음절 분리 재현).
 */
const FIELDS = [
  { key: "reportNo", label: "성적서 번호", lines: [[{ t: "KTR-2026-12345" }]], expected: "KTR-2026-12345", transform: "no_spaces", selector: "#reportNo" },
  { key: "receivedDate", label: "접수일자", lines: [[{ t: "2026. 12. 14" }]], expected: "2026. 12. 14", transform: "date_iso", selector: "#receivedDate", transformed: "2026-12-14" },
  { key: "clientName", label: "의뢰인", lines: [[{ t: "(주)한국테크" }, { t: "Hankook Tech Co.", gap: 5 }]], expected: "(주)한국테크 Hankook Tech Co.", transform: "trim", selector: 'input[name="clientName"]' },
  { key: "sampleName", label: "시료명", lines: [[{ t: "스테인리스" }, { t: "볼트 M8", gap: 4 }]], expected: "스테인리스 볼트 M8", transform: "trim", selector: 'input[name="sampleName"]' },
  { key: "testItem", label: "시험항목", lines: [[{ t: "인장" }, { t: "강도", gap: 0 }, { t: "(Tensile Strength)", gap: 4 }]], expected: "인장강도 (Tensile Strength)", transform: "trim", selector: "#testItem" },
  { key: "resultValue", label: "시험결과", lines: [[{ t: "523.4 MPa" }]], expected: "523.4 MPa", transform: "digits_only", selector: "#resultValue", transformed: "523.4" },
  { key: "phone", label: "연락처", lines: [[{ t: "Tel. 02-1234-5678" }]], expected: "Tel. 02-1234-5678", transform: "digits_only", selector: 'input[name="phone"]', transformed: "02-1234-5678" },
  { key: "verdict", label: "판정", lines: [[{ t: "적합" }]], expected: "적합", transform: "trim", selector: "#verdict" },
  {
    key: "remarks",
    label: "비고",
    lines: [[{ t: "KS B 0802 시험방법에 따름." }], [{ t: "시료는 의뢰인 제공품임." }]],
    expected: "KS B 0802 시험방법에 따름. 시료는 의뢰인 제공품임.",
    transform: "trim",
    selector: "#remarks",
  },
];

const TABLE = { left: 50, top: 150, labelW: 120, valueW: 375, rowH: 34, lineGap: 15 };
const round = (v) => Math.round(v * 1e6) / 1e6;

function drawFieldTable(page, font) {
  const layout = [];
  let top = TABLE.top;
  for (const field of FIELDS) {
    const rowH = TABLE.rowH + (field.lines.length - 1) * TABLE.lineGap;
    const yBottom = PAGE_H - top - rowH;
    const border = { borderColor: rgb(0.4, 0.4, 0.4), borderWidth: 0.8 };
    page.drawRectangle({ x: TABLE.left, y: yBottom, width: TABLE.labelW, height: rowH, color: rgb(0.94, 0.95, 0.97), ...border });
    page.drawRectangle({ x: TABLE.left + TABLE.labelW, y: yBottom, width: TABLE.valueW, height: rowH, ...border });

    const firstBaseline = PAGE_H - top - 21;
    page.drawText(field.label, { x: TABLE.left + 8, y: firstBaseline, size: FONT_SIZE, font });
    field.lines.forEach((parts, lineIndex) => {
      let x = TABLE.left + TABLE.labelW + 10;
      const y = firstBaseline - lineIndex * TABLE.lineGap;
      parts.forEach((part, i) => {
        if (i > 0) x += part.gap ?? 0;
        page.drawText(part.t, { x, y, size: FONT_SIZE, font });
        x += font.widthOfTextAtSize(part.t, FONT_SIZE);
      });
    });

    const cellX = TABLE.left + TABLE.labelW;
    layout.push({
      key: field.key,
      label: field.label,
      page: 1,
      rect: { x: round(cellX / PAGE_W), y: round(top / PAGE_H), w: round(TABLE.valueW / PAGE_W), h: round(rowH / PAGE_H) },
      expected: field.expected,
      transform: field.transform,
      transformed: field.transformed ?? field.expected,
      selector: field.selector,
    });
    top += rowH;
  }
  return layout;
}

async function main() {
  const fontPath = findFont();
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  doc.setTitle("시험성적서 (데모)");
  doc.setProducer("local-pdf-form-autofill demo generator");
  const font = await doc.embedFont(readFileSync(fontPath), { subset: true });

  const page = doc.addPage([PAGE_W, PAGE_H]);
  page.drawText("시험성적서 Test Report", { x: 50, y: PAGE_H - 80, size: 22, font });
  page.drawText("발급기관: 데모시험연구원 (Demo Testing Institute)", { x: 50, y: PAGE_H - 110, size: 10, font, color: rgb(0.3, 0.3, 0.3) });
  const layout = drawFieldTable(page, font);
  page.drawText("본 성적서는 데모용으로 생성된 가상 문서입니다.", { x: 50, y: 60, size: 9, font, color: rgb(0.45, 0.45, 0.45) });

  const page2 = doc.addPage([PAGE_W, PAGE_H]);
  page2.drawText("2페이지: 첨부 — 시험 조건", { x: 50, y: PAGE_H - 80, size: 16, font });
  page2.drawText("시험온도 23 ± 2 ℃ / 상대습도 50 %", { x: 50, y: PAGE_H - 120, size: FONT_SIZE, font });

  const bytes = await doc.save();
  writeFileSync(join(here, "sample.pdf"), bytes);
  writeFileSync(join(here, "sample_layout.json"), `${JSON.stringify({ page: { width: PAGE_W, height: PAGE_H }, fields: layout }, null, 2)}\n`);

  const now = "2026-12-14T00:00:00.000Z";
  const template = {
    id: "demo-ktr-report",
    name: "데모 시험성적서 -> test-form.html",
    urlPattern: "test-form.html",
    createdAt: now,
    updatedAt: now,
    fields: layout.map((f, i) => ({
      id: `demo-field-${i + 1}`,
      label: f.label,
      page: f.page,
      rect: f.rect,
      selector: f.selector,
      selectorHint: f.selector,
      transform: f.transform,
    })),
  };
  writeFileSync(join(here, "sample-template.json"), `${JSON.stringify([template], null, 2)}\n`);
  process.stdout.write(`sample.pdf 생성 완료 (${bytes.length} bytes, font: ${fontPath})\n`);
}

main().catch((err) => {
  process.stderr.write(`${err instanceof Error ? err.stack : String(err)}\n`);
  process.exit(1);
});

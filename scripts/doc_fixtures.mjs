/**
 * 테스트·데모용 Word(.docx) / 한글(.hwpx, .hwp 5.0) 시험성적서 양식 생성기 (네트워크 사용 없음).
 * 세 형식 모두 같은 구조: [제목 문단] [표: 항목 | 값 (N행 × 2열)] [꼬리 문단]
 *  → tableIndex 0, rowIndex r, colIndex 1 이 r 번째 항목의 값 셀.
 * 값에 "\n" 이 있으면 셀 안의 여러 문단으로 만든다.
 */
import { deflateSync, strToU8, zipSync } from "fflate";

export const SAMPLE_TITLE = "시험성적서 (Test Report)";
export const SAMPLE_FOOTER = "본 성적서는 의뢰인이 제시한 시료에 한하며, 무단 복제를 금합니다.";

/** [라벨, 값] — test-form.html 의 칸과 1:1 */
export const SAMPLE_ROWS = [
  ["성적서 번호", "KTR-2026-12345"],
  ["접수일자", "2026년 12월 14일"],
  ["의뢰인", "(주)한국테크 Hankook Tech Co."],
  ["시료명", "스테인리스 볼트 M8"],
  ["시험항목", "인장강도 (Tensile Strength)"],
  ["시험결과", "1,523.4 MPa"],
  ["연락처", "Tel. 02-1234-5678"],
  ["판정", "적합"],
  ["비고", "KS B 0802 시험방법에 따름.\n시료는 의뢰인 제공품임."],
];

/** 같은 양식, 다른 값 (다른 파일 재사용 검증용) */
export const SAMPLE_ROWS_ALT = [
  ["성적서 번호", "KTR-2027-00077"],
  ["접수일자", "2027. 1. 5"],
  ["의뢰인", "대한정밀(주)"],
  ["시료명", "탄소강 너트 M10"],
  ["시험항목", "경도 (Hardness)"],
  ["시험결과", "-12.5 HRC"],
  ["연락처", "031-987-6543"],
  ["판정", "부적합"],
  ["비고", "재시험 필요"],
];

const xmlEscape = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const lines = (value) => value.split("\n");
const FIXED_MTIME = new Date("2026-12-14T00:00:00Z");

// ---------------------------------------------------------------- DOCX

function docxParagraph(text) {
  return `<w:p><w:r><w:t xml:space="preserve">${xmlEscape(text)}</w:t></w:r></w:p>`;
}

function docxCell(value, widthTwips) {
  return `<w:tc><w:tcPr><w:tcW w:w="${widthTwips}" w:type="dxa"/></w:tcPr>${lines(value).map(docxParagraph).join("")}</w:tc>`;
}

export function buildDocxXml(rows = SAMPLE_ROWS, title = SAMPLE_TITLE, footer = SAMPLE_FOOTER) {
  const borders = ["top", "left", "bottom", "right", "insideH", "insideV"].map((s) => `<w:${s} w:val="single" w:sz="4"/>`).join("");
  const table =
    `<w:tbl><w:tblPr><w:tblW w:w="9000" w:type="dxa"/><w:tblBorders>${borders}</w:tblBorders></w:tblPr>` +
    `<w:tblGrid><w:gridCol w:w="2400"/><w:gridCol w:w="6600"/></w:tblGrid>` +
    rows.map(([label, value]) => `<w:tr>${docxCell(label, 2400)}${docxCell(value, 6600)}</w:tr>`).join("") +
    `</w:tbl>`;
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>` +
    `<w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="32"/></w:rPr><w:t>${xmlEscape(title)}</w:t></w:r></w:p>` +
    table +
    docxParagraph(footer) +
    `<w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr></w:body></w:document>`
  );
}

export function buildDocx(rows = SAMPLE_ROWS, title = SAMPLE_TITLE, footer = SAMPLE_FOOTER) {
  const contentTypes =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>` +
    `</Types>`;
  const rels =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>` +
    `</Relationships>`;
  return zipSync(
    {
      "[Content_Types].xml": strToU8(contentTypes),
      "_rels/.rels": strToU8(rels),
      "word/document.xml": strToU8(buildDocxXml(rows, title, footer)),
    },
    { mtime: FIXED_MTIME },
  );
}

// ---------------------------------------------------------------- HWPX

const HS = "http://www.hancom.co.kr/hwpml/2011/section";
const HP = "http://www.hancom.co.kr/hwpml/2011/paragraph";

function hwpxParagraph(text, id) {
  return `<hp:p id="${id}" paraPrIDRef="0" styleIDRef="0"><hp:run charPrIDRef="0"><hp:t>${xmlEscape(text)}</hp:t></hp:run></hp:p>`;
}

function hwpxCell(value, row, col) {
  return (
    `<hp:tc><hp:subList>${lines(value).map((l, i) => hwpxParagraph(l, i)).join("")}</hp:subList>` +
    `<hp:cellAddr colAddr="${col}" rowAddr="${row}"/><hp:cellSpan colSpan="1" rowSpan="1"/><hp:cellSz width="${col ? 33000 : 12000}" height="2000"/></hp:tc>`
  );
}

export function buildHwpxSectionXml(rows = SAMPLE_ROWS, title = SAMPLE_TITLE, footer = SAMPLE_FOOTER) {
  const table =
    `<hp:tbl id="1" rowCnt="${rows.length}" colCnt="2">` +
    rows.map(([label, value], r) => `<hp:tr>${hwpxCell(label, r, 0)}${hwpxCell(value, r, 1)}</hp:tr>`).join("") +
    `</hp:tbl>`;
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<hs:sec xmlns:hs="${HS}" xmlns:hp="${HP}">` +
    hwpxParagraph(title, 0) +
    `<hp:p id="1" paraPrIDRef="0" styleIDRef="0"><hp:run charPrIDRef="0">${table}<hp:t/></hp:run></hp:p>` +
    hwpxParagraph(footer, 2) +
    `</hs:sec>`
  );
}

export function buildHwpx(rows = SAMPLE_ROWS, title = SAMPLE_TITLE, footer = SAMPLE_FOOTER) {
  const container =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<ocf:container xmlns:ocf="urn:oasis:names:tc:opendocument:xmlns:container"><ocf:rootfiles>` +
    `<ocf:rootfile full-path="Contents/content.hpf" media-type="application/hwpml-package+xml"/></ocf:rootfiles></ocf:container>`;
  const hpf =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<opf:package xmlns:opf="http://www.idpf.org/2007/opf/" version="" unique-identifier="" id=""><opf:manifest>` +
    `<opf:item id="section0" href="Contents/section0.xml" media-type="application/xml"/></opf:manifest>` +
    `<opf:spine><opf:itemref idref="section0" linear="yes"/></opf:spine></opf:package>`;
  return zipSync(
    {
      mimetype: [strToU8("application/hwp+zip"), { level: 0 }],
      "version.xml": strToU8(`<?xml version="1.0" encoding="UTF-8"?><hv:HCFVersion xmlns:hv="http://www.hancom.co.kr/hwpml/2011/version" major="5" minor="1"/>`),
      "META-INF/container.xml": strToU8(container),
      "Contents/content.hpf": strToU8(hpf),
      "Contents/section0.xml": strToU8(buildHwpxSectionXml(rows, title, footer)),
    },
    { mtime: FIXED_MTIME },
  );
}

// ---------------------------------------------------------------- HWP 5.0 (records + CFB)

const TAG = { PARA_HEADER: 66, PARA_TEXT: 67, CTRL_HEADER: 71, LIST_HEADER: 72, TABLE: 77 };
const CTRL_TABLE = 0x74626c20;

function record(tag, level, data) {
  const out = new Uint8Array(4 + data.length);
  new DataView(out.buffer).setUint32(0, (tag | (level << 10) | (data.length << 20)) >>> 0, true);
  out.set(data, 4);
  return out;
}

function u16s(...values) {
  const out = new Uint8Array(values.length * 2);
  const view = new DataView(out.buffer);
  values.forEach((v, i) => view.setUint16(i * 2, v, true));
  return out;
}

function concat(parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

/** 문단 텍스트(UTF-16LE) + 문단 끝(13). withTable 이면 앞에 표 확장 제어 문자(11, 8 WCHAR) */
function paraText(text, withTable = false) {
  const codes = [...text].map((ch) => ch.charCodeAt(0));
  const tableCtrl = withTable ? [11, 0x6c62, 0x7420, 0, 0, 0, 0, 11] : [];
  return u16s(...tableCtrl, ...codes, 13);
}

function paragraph(text, level, withTable = false) {
  return [record(TAG.PARA_HEADER, level, new Uint8Array(22)), record(TAG.PARA_TEXT, level + 1, paraText(text, withTable))];
}

function tableRecords(rows, level) {
  const ctrl = new Uint8Array(46);
  new DataView(ctrl.buffer).setUint32(0, CTRL_TABLE, true);
  const parts = [
    record(TAG.CTRL_HEADER, level, ctrl),
    record(TAG.TABLE, level + 1, concat([new Uint8Array(4), u16s(rows.length, 2), new Uint8Array(12)])),
  ];
  rows.forEach(([label, value], r) => {
    [label, value].forEach((text, c) => {
      const cellLines = lines(text);
      // LIST_HEADER: UINT16 문단수, UINT16, UINT32 속성 | 열/행 주소, 열/행 병합 | 폭·높이 | 여백 4×UINT16 | 테두리 ID
      const listHeader = concat([u16s(cellLines.length, 0), new Uint8Array(4), u16s(c, r, 1, 1), new Uint8Array(8), u16s(0, 0, 0, 0, 1)]);
      parts.push(record(TAG.LIST_HEADER, level + 1, listHeader));
      for (const line of cellLines) parts.push(...paragraph(line, level + 1));
    });
  });
  return parts;
}

export function buildHwpSection(rows = SAMPLE_ROWS, title = SAMPLE_TITLE, footer = SAMPLE_FOOTER) {
  return concat([...paragraph(title, 0), ...paragraph("", 0, true), ...tableRecords(rows, 1), ...paragraph(footer, 0)]);
}

export const HWP_FLAGS = { compressed: 1, password: 2, distribution: 4 };

function fileHeader(flags) {
  const out = new Uint8Array(256);
  out.set(strToU8("HWP Document File"), 0);
  out.set([0, 0, 0, 5], 32); // 버전 5.0.0.0 (LE: 마지막 바이트가 major)
  new DataView(out.buffer).setUint32(36, flags, true);
  return out;
}

export function buildHwp(options = {}) {
  const flags = options.flags ?? HWP_FLAGS.compressed;
  const section = buildHwpSection(options.rows ?? SAMPLE_ROWS, options.title ?? SAMPLE_TITLE, options.footer ?? SAMPLE_FOOTER);
  const body = flags & HWP_FLAGS.compressed ? deflateSync(section) : section;
  return buildCfb([
    { path: "FileHeader", data: fileHeader(flags) },
    { path: "BodyText/Section0", data: body },
  ]);
}

// ---------------------------------------------------------------- minimal CFB v3 writer

const SECTOR = 512;
const MINI = 64;
const ENDOFCHAIN = 0xfffffffe;
const FREESECT = 0xffffffff;
const FATSECT = 0xfffffffd;
const NOSTREAM = 0xffffffff;

function buildDirectory(streams) {
  const root = { name: "Root Entry", type: 5, children: [] };
  const entries = [root];
  const storages = new Map();
  for (const { path, data } of streams) {
    if (data.length >= 4096) throw new Error(`fixture stream too large for mini stream: ${path}`);
    const parts = path.split("/");
    let parent = root;
    if (parts.length === 2) {
      parent = storages.get(parts[0]);
      if (!parent) {
        parent = { name: parts[0], type: 1, children: [] };
        storages.set(parts[0], parent);
        entries.push(parent);
        root.children.push(parent);
      }
    }
    const entry = { name: parts[parts.length - 1], type: 2, data, children: [] };
    entries.push(entry);
    parent.children.push(entry);
  }
  return entries;
}

/**
 * 모든 스트림을 미니 스트림(< 4096 바이트)에 넣는 최소 CFB 작성기.
 * 경로는 "Stream" 또는 "Storage/Stream" (1단계 저장소까지).
 */
export function buildCfb(streams) {
  const entries = buildDirectory(streams);

  const miniFat = [];
  const miniChunks = [];
  for (const entry of entries.filter((e) => e.type === 2)) {
    const count = Math.max(1, Math.ceil(entry.data.length / MINI));
    entry.start = miniFat.length;
    for (let i = 0; i < count; i++) miniFat.push(i === count - 1 ? ENDOFCHAIN : miniFat.length + 1);
    const padded = new Uint8Array(count * MINI);
    padded.set(entry.data);
    miniChunks.push(padded);
  }
  const miniStream = concat(miniChunks);

  const dirSectors = Math.ceil((entries.length * 128) / SECTOR);
  const miniFatSectors = Math.ceil((miniFat.length * 4) / SECTOR);
  const miniStreamSectors = Math.ceil(miniStream.length / SECTOR);
  const others = dirSectors + miniFatSectors + miniStreamSectors;
  let fatSectors = 1;
  while (fatSectors * (SECTOR / 4) < fatSectors + others) fatSectors++;

  const firstDir = fatSectors;
  const firstMiniFat = firstDir + dirSectors;
  const firstMiniStream = firstMiniFat + miniFatSectors;
  const total = fatSectors + others;

  const fat = new Array(fatSectors * (SECTOR / 4)).fill(FREESECT);
  for (let i = 0; i < fatSectors; i++) fat[i] = FATSECT;
  const chainUp = (start, count) => {
    for (let i = 0; i < count; i++) fat[start + i] = i === count - 1 ? ENDOFCHAIN : start + i + 1;
  };
  chainUp(firstDir, dirSectors);
  chainUp(firstMiniFat, miniFatSectors);
  chainUp(firstMiniStream, miniStreamSectors);

  const out = new Uint8Array((total + 1) * SECTOR);
  const view = new DataView(out.buffer);
  const sectorAt = (s) => (s + 1) * SECTOR;

  // 헤더
  out.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], 0);
  view.setUint16(0x18, 0x3e, true);
  view.setUint16(0x1a, 3, true);
  view.setUint16(0x1c, 0xfffe, true);
  view.setUint16(0x1e, 9, true);
  view.setUint16(0x20, 6, true);
  view.setUint32(0x2c, fatSectors, true);
  view.setUint32(0x30, firstDir, true);
  view.setUint32(0x38, 4096, true);
  view.setUint32(0x3c, miniFatSectors ? firstMiniFat : ENDOFCHAIN, true);
  view.setUint32(0x40, miniFatSectors, true);
  view.setUint32(0x44, ENDOFCHAIN, true);
  for (let i = 0; i < 109; i++) view.setUint32(0x4c + i * 4, i < fatSectors ? i : FREESECT, true);

  fat.forEach((v, i) => view.setUint32(sectorAt(0) + i * 4, v, true)); // FAT 섹터는 0..fatSectors-1 연속
  miniFat.forEach((v, i) => view.setUint32(sectorAt(firstMiniFat) + i * 4, v, true));
  out.set(miniStream, sectorAt(firstMiniStream));

  // 디렉터리: 같은 부모의 자식들은 right 형제 연결 리스트로 잇는다
  const indexOf = new Map(entries.map((e, i) => [e, i]));
  const dirOffset = (i) => sectorAt(firstDir) + i * 128;
  for (let i = 0; i < dirSectors * (SECTOR / 128); i++) {
    const off = dirOffset(i);
    view.setUint32(off + 0x44, NOSTREAM, true);
    view.setUint32(off + 0x48, NOSTREAM, true);
    view.setUint32(off + 0x4c, NOSTREAM, true);
  }
  entries.forEach((entry, i) => {
    const off = dirOffset(i);
    const name = [...entry.name].map((ch) => ch.charCodeAt(0));
    name.forEach((code, k) => view.setUint16(off + k * 2, code, true));
    view.setUint16(off + 0x40, (name.length + 1) * 2, true);
    view.setUint8(off + 0x42, entry.type);
    view.setUint8(off + 0x43, 1);
    if (entry.children.length) view.setUint32(off + 0x4c, indexOf.get(entry.children[0]), true);
    entry.children.forEach((child, k) => {
      const next = entry.children[k + 1];
      if (next) view.setUint32(dirOffset(indexOf.get(child)) + 0x48, indexOf.get(next), true);
    });
    if (entry.type === 5) {
      view.setUint32(off + 0x74, miniStreamSectors ? firstMiniStream : ENDOFCHAIN, true);
      view.setUint32(off + 0x78, miniStream.length, true);
    } else if (entry.type === 2) {
      view.setUint32(off + 0x74, entry.start, true);
      view.setUint32(off + 0x78, entry.data.length, true);
    }
  });
  return out;
}

// ---------------------------------------------------------------- XLSX

function colLetters(index) {
  let n = index + 1;
  let out = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

/**
 * 최소 유효 OOXML Excel(.xlsx) 생성기 (sharedStrings 사용).
 * sheets: [{ name: "시험성적서", rows: [["항목", "값"], ...] }] 또는 rows 배열 단축 전달 가능.
 */
export function buildXlsx(rowsOrSheets = SAMPLE_ROWS, sheetName = "시험성적서") {
  const sheets =
    Array.isArray(rowsOrSheets) && rowsOrSheets.length > 0 && typeof rowsOrSheets[0] === "object" && !Array.isArray(rowsOrSheets[0])
      ? rowsOrSheets
      : [{ name: sheetName, rows: rowsOrSheets }];

  const sharedStrings = [];
  const sharedIndex = new Map();
  const intern = (str) => {
    const key = String(str);
    if (!sharedIndex.has(key)) {
      sharedIndex.set(key, sharedStrings.length);
      sharedStrings.push(key);
    }
    return sharedIndex.get(key);
  };

  const files = {};
  const sheetOverrides = [];
  const wbRels = [];
  const wbSheets = [];

  sheets.forEach((sheet, idx) => {
    const n = idx + 1;
    const rId = `rId${n}`;
    const target = `worksheets/sheet${n}.xml`;
    sheetOverrides.push(
      `<Override PartName="/xl/${target}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
    );
    wbRels.push(
      `<Relationship Id="${rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="${target}"/>`,
    );
    wbSheets.push(`<sheet name="${xmlEscape(sheet.name)}" sheetId="${n}" r:id="${rId}"/>`);

    const rowXml = sheet.rows
      .map((row, rIdx) => {
        const rowNum = rIdx + 1;
        const cellsXml = row
          .map((cell, cIdx) => {
            const ref = `${colLetters(cIdx)}${rowNum}`;
            if (cell && typeof cell === "object" && cell.type === "n") {
              const sAttr = cell.style !== undefined ? ` s="${cell.style}"` : "";
              return `<c r="${ref}"${sAttr}><v>${cell.value}</v></c>`;
            }
            if (cell && typeof cell === "object" && cell.type === "inlineStr") {
              return `<c r="${ref}" t="inlineStr"><is><t>${xmlEscape(String(cell.value))}</t></is></c>`;
            }
            if (cell && typeof cell === "object" && cell.type === "b") {
              return `<c r="${ref}" t="b"><v>${cell.value ? 1 : 0}</v></c>`;
            }
            const sIdx = intern(cell ?? "");
            return `<c r="${ref}" t="s"><v>${sIdx}</v></c>`;
          })
          .join("");
        return `<row r="${rowNum}">${cellsXml}</row>`;
      })
      .join("");

    files[`xl/${target}`] = strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rowXml}</sheetData></worksheet>`,
    );
  });

  const sharedRelId = `rId${sheets.length + 1}`;
  const stylesRelId = `rId${sheets.length + 2}`;
  wbRels.push(
    `<Relationship Id="${sharedRelId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>`,
    `<Relationship Id="${stylesRelId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`,
  );

  files["[Content_Types].xml"] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
      `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
      `<Default Extension="xml" ContentType="application/xml"/>` +
      `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
      `<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>` +
      `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
      sheetOverrides.join("") +
      `</Types>`,
  );
  files["_rels/.rels"] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
      `</Relationships>`,
  );
  files["xl/workbook.xml"] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
      `<sheets>${wbSheets.join("")}</sheets></workbook>`,
  );
  files["xl/_rels/workbook.xml.rels"] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${wbRels.join("")}</Relationships>`,
  );
  files["xl/sharedStrings.xml"] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${sharedStrings.length}" uniqueCount="${sharedStrings.length}">` +
      sharedStrings.map((s) => `<si><t xml:space="preserve">${xmlEscape(s)}</t></si>`).join("") +
      `</sst>`,
  );
  // styles.xml: xf 0 = 일반, xf 1 = numFmtId 14 (내장 날짜 서식)
  files["xl/styles.xml"] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
      `<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/><xf numFmtId="14" fontId="0" fillId="0" borderId="0" applyNumberFormat="1"/></cellXfs>` +
      `</styleSheet>`,
  );

  return zipSync(files, { mtime: FIXED_MTIME });
}

// ---------------------------------------------------------------- CSV / TSV

function csvEscapeCell(value, delimiter) {
  const str = String(value ?? "");
  if (str.includes(delimiter) || str.includes('"') || str.includes("\n") || str.includes("\r")) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/** UTF-8 BOM 포함 CSV(또는 TSV) 바이트 생성 (한국어 Excel 에서 바로 열어도 깨지지 않음) */
export function buildCsv(rows = SAMPLE_ROWS, delimiter = ",") {
  const body = rows.map((row) => row.map((c) => csvEscapeCell(c, delimiter)).join(delimiter)).join("\r\n") + "\r\n";
  const payload = strToU8(body);
  const withBom = new Uint8Array(3 + payload.length);
  withBom.set([0xef, 0xbb, 0xbf], 0);
  withBom.set(payload, 3);
  return withBom;
}

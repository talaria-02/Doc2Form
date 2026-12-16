/**
 * Excel(.xlsx) XML → StructuredDoc 변환기 (외부 의존성 추가 없음 — 기존 fflate + DOMParser 재사용).
 *
 * 보안·안전 가드:
 *  - unzipEntries 의 64MB 항목 상한(Zip Bomb 방어) 그대로 적용
 *  - 비정상 셀 좌표(예: XFD1048576)로 인한 메모리 폭주를 막기 위해 행·열 상한 적용
 *  - 100% 로컬 처리 (INV-1), 네임스페이스 URI 문자열 없이 localName 으로만 비교
 */
import { strFromU8 } from "fflate";
import { DocParseError, buildStructuredDoc, type DocBlock, type DocCell, type StructuredDoc } from "./doc_model";
import { unzipEntries } from "./xml_doc";

export const MAX_XLSX_ROWS = 2000;
export const MAX_XLSX_COLS = 128;
export const MAX_XLSX_SHEETS = 20;
export const MAX_XLSX_MERGES = 2000;
export const MAX_XLSX_TOTAL_CELLS = 50_000;
const MAX_XML_DEPTH = 32;
const MAX_SPAN = 64;

function parseXml(text: string, what: string): Document {
  const doc = new DOMParser().parseFromString(text, "application/xml");
  if (doc.getElementsByTagName("parsererror").length > 0) {
    throw new DocParseError(`${what} XML 을 읽을 수 없습니다 (손상된 Excel 파일)`);
  }
  return doc;
}

const kids = (el: Element, localName?: string): Element[] =>
  Array.from(el.children).filter((c) => localName === undefined || c.localName === localName);

function attr(el: Element | undefined, localName: string): string | null {
  if (!el) return null;
  return Array.from(el.attributes).find((a) => a.localName === localName)?.value ?? null;
}

/** <si> / <is> 내부의 <t> 텍스트를 이어 붙인다 (발음 주석 <rPh> 제외, 재귀 깊이 제한) */
function collectRichText(container: Element, depth = 0): string {
  if (depth > MAX_XML_DEPTH) return "";
  let out = "";
  for (const child of Array.from(container.children)) {
    if (child.localName === "rPh") continue;
    if (child.localName === "t") out += child.textContent ?? "";
    else out += collectRichText(child, depth + 1);
  }
  return out;
}

/** "A1" → 0, "B3" → 1, "AA10" → 26. 유효한 A1 참조가 아니면 -1 */
export function colIndexFromRef(ref: string | null): number {
  const parsed = parseCellRef(ref);
  return parsed ? parsed.col : -1;
}

function parseCellRef(ref: string | null): { row: number; col: number } | null {
  if (!ref) return null;
  const match = /^([A-Za-z]+)(\d+)$/.exec(ref.trim());
  if (!match) return null;
  const letters = match[1]!.toUpperCase();
  const row = Number(match[2]) - 1;
  if (!Number.isInteger(row) || row < 0) return null;
  let col = 0;
  for (let i = 0; i < letters.length; i += 1) {
    col = col * 26 + (letters.charCodeAt(i) - 64);
  }
  return { row, col: col - 1 };
}

/** Excel 내장 날짜 서식 ID (14~22, 45~47) */
const BUILTIN_DATE_FMT_IDS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47]);

function isDateFormatCode(code: string): boolean {
  // 리터럴 문자열("...")·대괄호 조건([Red] 등)을 제거한 뒤 날짜 토큰 확인
  const stripped = code.replace(/"[^"]*"/g, "").replace(/\[[^\]]*\]/g, "").toLowerCase();
  return /[ymd]/.test(stripped) && !/[#0?]/.test(stripped);
}

/** xl/styles.xml 에서 날짜 서식을 쓰는 cellXfs 인덱스 집합을 뽑는다 */
function parseDateStyleIndices(stylesXml: string | undefined): Set<number> {
  const dateStyles = new Set<number>();
  if (!stylesXml) return dateStyles;
  try {
    const doc = parseXml(stylesXml, "xl/styles.xml");
    const customDateFmts = new Set<number>();
    const numFmts = Array.from(doc.getElementsByTagName("*")).find((el) => el.localName === "numFmts");
    if (numFmts) {
      for (const fmt of kids(numFmts, "numFmt")) {
        const id = Number(attr(fmt, "numFmtId"));
        const code = attr(fmt, "formatCode") ?? "";
        if (Number.isInteger(id) && isDateFormatCode(code)) customDateFmts.add(id);
      }
    }
    const cellXfs = Array.from(doc.getElementsByTagName("*")).find((el) => el.localName === "cellXfs");
    if (cellXfs) {
      kids(cellXfs, "xf").forEach((xf, idx) => {
        const numFmtId = Number(attr(xf, "numFmtId"));
        if (BUILTIN_DATE_FMT_IDS.has(numFmtId) || customDateFmts.has(numFmtId)) {
          dateStyles.add(idx);
        }
      });
    }
  } catch {
    // styles.xml 이 없거나 손상되어도 셀 원문 추출은 계속 진행
  }
  return dateStyles;
}

/** Excel 직렬 날짜 숫자 → YYYY-MM-DD */
export function excelSerialToIsoDate(serial: number, use1904 = false): string | null {
  if (!Number.isFinite(serial) || serial < 1 || serial > 2958465) return null;
  const wholeDays = Math.floor(serial);
  const epochOffset = use1904 ? 24107 : wholeDays >= 61 ? 25569 : 25568;
  const date = new Date((wholeDays - epochOffset) * 86_400_000);
  if (Number.isNaN(date.getTime())) return null;
  const y = String(date.getUTCFullYear()).padStart(4, "0");
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function parseSharedStrings(xmlText: string | undefined): string[] {
  if (!xmlText) return [];
  const doc = parseXml(xmlText, "xl/sharedStrings.xml");
  return kids(doc.documentElement, "si").map(collectRichText);
}

function normalizeZipPath(target: string): string {
  const cleaned = target.replace(/^\/+/, "");
  return cleaned.startsWith("xl/") ? cleaned : `xl/${cleaned}`;
}

interface SheetEntry {
  name: string;
  path: string;
}

function resolveSheets(
  entries: Record<string, Uint8Array>,
): { sheets: SheetEntry[]; use1904: boolean } {
  const wbBytes = entries["xl/workbook.xml"];
  const relsBytes = entries["xl/_rels/workbook.xml.rels"];
  let use1904 = false;

  if (wbBytes) {
    const wbDoc = parseXml(strFromU8(wbBytes), "xl/workbook.xml");
    const wbPr = Array.from(wbDoc.getElementsByTagName("*")).find((el) => el.localName === "workbookPr");
    const d1904 = attr(wbPr, "date1904");
    use1904 = d1904 === "1" || d1904 === "true";

    const relMap = new Map<string, string>();
    if (relsBytes) {
      const relDoc = parseXml(strFromU8(relsBytes), "xl/_rels/workbook.xml.rels");
      for (const rel of kids(relDoc.documentElement, "Relationship")) {
        const id = attr(rel, "Id");
        const target = attr(rel, "Target");
        if (id && target) relMap.set(id, normalizeZipPath(target));
      }
    }

    const sheetsEl = Array.from(wbDoc.getElementsByTagName("*")).find((el) => el.localName === "sheets");
    if (sheetsEl) {
      const visible: SheetEntry[] = [];
      const all: SheetEntry[] = [];
      kids(sheetsEl, "sheet").forEach((sheetEl, i) => {
        const name = attr(sheetEl, "name") || `Sheet${i + 1}`;
        const rId = attr(sheetEl, "id");
        const path = (rId ? relMap.get(rId) : undefined) ?? `xl/worksheets/sheet${i + 1}.xml`;
        if (!entries[path]) return;
        const entry = { name, path };
        all.push(entry);
        const state = (attr(sheetEl, "state") ?? "").toLowerCase();
        if (state !== "hidden" && state !== "veryhidden") visible.push(entry);
      });
      const resolved = visible.length > 0 ? visible : all;
      if (resolved.length > 0) return { sheets: resolved, use1904 };
    }
  }

  // 폴백: xl/worksheets/sheet*.xml 숫자순 정렬
  const sheetRe = /^xl\/worksheets\/sheet(\d+)\.xml$/i;
  const fallback = Object.keys(entries)
    .filter((k) => sheetRe.test(k))
    .map((path) => ({ path, n: Number(sheetRe.exec(path)?.[1] ?? 0) }))
    .sort((a, b) => a.n - b.n)
    .map(({ path, n }) => ({ name: `Sheet${n}`, path }));

  return { sheets: fallback, use1904 };
}

function cellText(
  cell: Element,
  sharedStrings: readonly string[],
  dateStyles: ReadonlySet<number>,
  use1904: boolean,
): string {
  const type = attr(cell, "t") ?? "";
  if (type === "inlineStr") {
    const isEl = kids(cell, "is")[0];
    return isEl ? collectRichText(isEl) : "";
  }
  const vEl = kids(cell, "v")[0];
  const raw = vEl?.textContent ?? "";
  if (type === "s") {
    const idx = Number(raw);
    return Number.isInteger(idx) && idx >= 0 && idx < sharedStrings.length ? sharedStrings[idx]! : "";
  }
  if (type === "b") return raw === "1" ? "TRUE" : "FALSE";
  if (type === "str" || type === "e") return raw;
  // 숫자(또는 날짜 직렬값)
  const styleIdx = Number(attr(cell, "s"));
  if (raw !== "" && Number.isInteger(styleIdx) && dateStyles.has(styleIdx)) {
    const iso = excelSerialToIsoDate(Number(raw), use1904);
    if (iso) return iso;
  }
  return raw;
}

interface MergeInfo {
  spans: Map<string, { colSpan: number; rowSpan: number }>;
  covered: Set<string>;
}

function parseMergeCells(doc: Document): MergeInfo {
  const spans = new Map<string, { colSpan: number; rowSpan: number }>();
  const covered = new Set<string>();
  const mergeContainer = Array.from(doc.getElementsByTagName("*")).find((el) => el.localName === "mergeCells");
  if (!mergeContainer) return { spans, covered };
  let mergeCount = 0;
  let coveredCount = 0;
  for (const mc of kids(mergeContainer, "mergeCell")) {
    if (++mergeCount > MAX_XLSX_MERGES) break;
    const ref = attr(mc, "ref");
    if (!ref || !ref.includes(":")) continue;
    const [startRaw, endRaw] = ref.split(":");
    const start = parseCellRef(startRaw ?? null);
    const end = parseCellRef(endRaw ?? null);
    if (!start || !end || end.row < start.row || end.col < start.col) continue;
    if (start.row >= MAX_XLSX_ROWS || start.col >= MAX_XLSX_COLS) continue;
    const endRow = Math.min(end.row, start.row + MAX_SPAN - 1, MAX_XLSX_ROWS - 1);
    const endCol = Math.min(end.col, start.col + MAX_SPAN - 1, MAX_XLSX_COLS - 1);
    spans.set(`${start.row}:${start.col}`, {
      colSpan: endCol - start.col + 1,
      rowSpan: endRow - start.row + 1,
    });
    for (let r = start.row; r <= endRow && coveredCount < MAX_XLSX_TOTAL_CELLS; r += 1) {
      for (let c = start.col; c <= endCol && coveredCount < MAX_XLSX_TOTAL_CELLS; c += 1) {
        if (r === start.row && c === start.col) continue;
        covered.add(`${r}:${c}`);
        coveredCount += 1;
      }
    }
  }
  return { spans, covered };
}

function parseSheetRows(
  sheetXml: string,
  sheetPath: string,
  sharedStrings: readonly string[],
  dateStyles: ReadonlySet<number>,
  use1904: boolean,
): DocCell[][] {
  const doc = parseXml(sheetXml, sheetPath);
  const sheetData = Array.from(doc.getElementsByTagName("*")).find((el) => el.localName === "sheetData");
  if (!sheetData) return [];
  const merges = parseMergeCells(doc);

  const parsedRows: { excelRow: number; cells: string[] }[] = [];
  let maxCol = 0;
  let seqRow = 0;

  for (const rowEl of kids(sheetData, "row")) {
    if (parsedRows.length >= MAX_XLSX_ROWS) break;
    const rAttr = Number(attr(rowEl, "r"));
    const excelRow = Number.isInteger(rAttr) && rAttr >= 1 ? rAttr - 1 : seqRow;
    seqRow = excelRow + 1;

    const cells: string[] = [];
    let nextCol = 0;
    let hasValue = false;

    for (const cEl of kids(rowEl, "c")) {
      const refCol = colIndexFromRef(attr(cEl, "r"));
      const col = refCol >= 0 ? refCol : nextCol;
      nextCol = col + 1;
      if (col >= MAX_XLSX_COLS) continue;
      const value = cellText(cEl, sharedStrings, dateStyles, use1904);
      while (cells.length <= col) cells.push("");
      cells[col] = value;
      if (value.trim() !== "") hasValue = true;
    }

    if (!hasValue) continue;
    while (cells.length > 0 && cells[cells.length - 1] === "") cells.pop();
    if (cells.length > maxCol) maxCol = cells.length;
    parsedRows.push({ excelRow, cells });
  }

  // 병합 셀이 열 너비를 확장하는 경우도 maxCol 에 반영
  for (const { excelRow } of parsedRows) {
    for (let c = 0; c < maxCol; c += 1) {
      const span = merges.spans.get(`${excelRow}:${c}`);
      if (span && c + span.colSpan > maxCol) {
        maxCol = Math.min(MAX_XLSX_COLS, c + span.colSpan);
      }
    }
  }

  return parsedRows.map(({ excelRow, cells }) => {
    const out: DocCell[] = [];
    for (let c = 0; c < maxCol; c += 1) {
      if (merges.covered.has(`${excelRow}:${c}`)) continue;
      const span = merges.spans.get(`${excelRow}:${c}`);
      out.push({
        text: cells[c] ?? "",
        colSpan: span ? Math.min(span.colSpan, maxCol - c) : 1,
        rowSpan: span ? span.rowSpan : 1,
      });
    }
    return out;
  });
}

const WANTED_XLSX_ENTRY = (name: string): boolean =>
  name === "xl/workbook.xml" ||
  name === "xl/_rels/workbook.xml.rels" ||
  name === "xl/sharedStrings.xml" ||
  name === "xl/styles.xml" ||
  /^xl\/worksheets\/[^/]+\.xml$/i.test(name);

export function parseXlsx(bytes: Uint8Array): StructuredDoc {
  const entries = unzipEntries(bytes, WANTED_XLSX_ENTRY);
  const { sheets, use1904 } = resolveSheets(entries);
  if (sheets.length === 0) {
    throw new DocParseError("워크시트(xl/worksheets/*.xml)가 없습니다 — 올바른 Excel(.xlsx) 파일이 아닙니다");
  }
  const sharedStrings = entries["xl/sharedStrings.xml"]
    ? parseSharedStrings(strFromU8(entries["xl/sharedStrings.xml"]))
    : [];
  const dateStyles = entries["xl/styles.xml"]
    ? parseDateStyleIndices(strFromU8(entries["xl/styles.xml"]))
    : new Set<number>();

  const blocks: DocBlock[] = [];
  let totalCells = 0;
  for (const sheet of sheets.slice(0, MAX_XLSX_SHEETS)) {
    const raw = entries[sheet.path];
    if (!raw) continue;
    const rows = parseSheetRows(strFromU8(raw), sheet.path, sharedStrings, dateStyles, use1904);
    if (rows.length === 0) continue;
    const cappedRows: DocCell[][] = [];
    for (const row of rows) {
      if (totalCells + row.length > MAX_XLSX_TOTAL_CELLS && cappedRows.length > 0) break;
      cappedRows.push(row);
      totalCells += row.length;
    }
    if (cappedRows.length === 0) continue;
    blocks.push({ kind: "paragraph", text: sheet.name });
    blocks.push({ kind: "table", table: { tableIndex: -1, rows: cappedRows } });
    if (totalCells >= MAX_XLSX_TOTAL_CELLS) break;
  }

  if (blocks.length === 0) {
    throw new DocParseError("Excel 시트에 읽을 수 있는 셀 데이터가 없습니다");
  }
  return buildStructuredDoc("xlsx", blocks);
}

/**
 * CSV / TSV → StructuredDoc 변환기 (외부 의존성 0개, RFC 4180 준수).
 *
 * 인코딩 처리:
 *  - UTF-8 BOM(0xEF 0xBB 0xBF) 자동 제거
 *  - strict UTF-8 디코딩 실패 시 한국어 Excel 기본 CSV 인코딩(EUC-KR/CP949)으로 자동 폴백
 */
import { DocParseError, buildStructuredDoc, type DocCell, type StructuredDoc } from "./doc_model";

export const MAX_CSV_ROWS = 5000;
export const MAX_CSV_COLS = 128;
export const MAX_CSV_BYTES = 20 * 1024 * 1024;
export const MAX_CSV_CELL_CHARS = 10_000;

const hasUtf8Bom = (bytes: Uint8Array): boolean =>
  bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;

/** UTF-8(BOM 포함) 우선 디코딩, 실패 시 EUC-KR 폴백 */
export function decodeCsvBytes(bytes: Uint8Array): string {
  const payload = hasUtf8Bom(bytes) ? bytes.subarray(3) : bytes;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(payload);
  } catch {
    try {
      return new TextDecoder("euc-kr").decode(payload);
    } catch {
      return new TextDecoder("utf-8").decode(payload);
    }
  }
}

/** 따옴표 밖 첫 유효 행의 쉼표·탭 빈도로 구분자를 결정한다 */
export function detectDelimiter(text: string, fileName = ""): "," | "\t" {
  if (fileName.toLowerCase().endsWith(".tsv")) return "\t";
  let inQuotes = false;
  let commas = 0;
  let tabs = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (ch === '"') {
      if (inQuotes && text[i + 1] === '"') {
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }
    if (!inQuotes) {
      if (ch === "\n" || ch === "\r") {
        if (commas > 0 || tabs > 0) break;
        continue;
      }
      if (ch === ",") commas += 1;
      else if (ch === "\t") tabs += 1;
    }
  }
  return tabs > commas && tabs > 0 ? "\t" : ",";
}

/** RFC 4180 기반 CSV/TSV 파서 (따옴표 안 줄바꿈·"" 이스케이프 지원) */
export function parseDelimitedRows(text: string, delimiter: "," | "\t"): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  const pushField = (): void => {
    if (row.length < MAX_CSV_COLS) {
      row.push(field.length > MAX_CSV_CELL_CHARS ? field.slice(0, MAX_CSV_CELL_CHARS) : field);
    }
    field = "";
  };

  const pushRow = (): void => {
    if (rows.length >= MAX_CSV_ROWS) return;
    if (row.some((c) => c.trim() !== "")) rows.push(row);
    row = [];
  };

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else if (ch === "\r" && text[i + 1] === "\n") {
        field += "\n";
        i += 1;
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"' && field === "") {
      inQuotes = true;
    } else if (ch === delimiter) {
      pushField();
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && text[i + 1] === "\n") i += 1;
      pushField();
      pushRow();
      if (rows.length >= MAX_CSV_ROWS) break;
    } else {
      field += ch;
    }
  }

  if (field !== "" || row.length > 0) {
    pushField();
    pushRow();
  }

  return rows;
}

export function parseCsv(bytes: Uint8Array, fileName = ""): StructuredDoc {
  if (bytes.length > MAX_CSV_BYTES) {
    throw new DocParseError("CSV/TSV 파일이 너무 큽니다 (최대 20MB)");
  }
  const text = decodeCsvBytes(bytes);
  const delimiter = detectDelimiter(text, fileName);
  const rawRows = parseDelimitedRows(text, delimiter);
  if (rawRows.length === 0) {
    throw new DocParseError("CSV/TSV 파일에 읽을 수 있는 데이터가 없습니다");
  }
  const maxCols = rawRows.reduce((m, r) => Math.max(m, r.length), 0);
  const rows: DocCell[][] = rawRows.map((r) =>
    Array.from({ length: maxCols }, (_, i): DocCell => ({ text: r[i] ?? "", colSpan: 1, rowSpan: 1 })),
  );
  return buildStructuredDoc("csv", [{ kind: "table", table: { tableIndex: -1, rows } }]);
}

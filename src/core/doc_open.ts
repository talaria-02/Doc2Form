/**
 * 업로드 파일 형식 판별(매직 바이트 우선, 확장자 보조)과 구조화 문서 파싱 진입점.
 */
import { parseCsv } from "./csv_doc";
import { DocParseError, type DocFormat, type StructuredDoc } from "./doc_model";
import { isCfb, parseHwp } from "./hwp_binary";
import { parseXlsx } from "./xlsx_doc";
import { parseDocx, parseHwpx, unzipEntries } from "./xml_doc";

export type SourceFormat = "pdf" | DocFormat;

export const ACCEPTED_EXTENSIONS = [".pdf", ".docx", ".hwpx", ".hwp", ".xlsx", ".csv", ".tsv"] as const;

const startsWith = (bytes: Uint8Array, sig: readonly number[]): boolean => sig.every((b, i) => bytes[i] === b);
const PDF_SIG = [0x25, 0x50, 0x44, 0x46]; // %PDF
const ZIP_SIG = [0x50, 0x4b, 0x03, 0x04]; // PK\x03\x04

function extensionOf(fileName: string): string {
  const dot = fileName.lastIndexOf(".");
  return dot >= 0 ? fileName.slice(dot).toLowerCase() : "";
}

function zipKind(bytes: Uint8Array): DocFormat | null {
  const names: string[] = [];
  try {
    // 압축 해제 없이 파일 이름만 수집
    unzipEntries(bytes, (name) => {
      names.push(name);
      return false;
    });
  } catch {
    return null;
  }
  if (names.includes("word/document.xml")) return "docx";
  if (names.includes("xl/workbook.xml") || names.some((n) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(n))) return "xlsx";
  if (names.some((n) => /^Contents\/section\d+\.xml$/i.test(n))) return "hwpx";
  return null;
}

/** 지원 형식이면 형식명, 아니면 null */
export function detectSourceFormat(fileName: string, bytes: Uint8Array): SourceFormat | null {
  if (startsWith(bytes, PDF_SIG)) return "pdf";
  const ext = extensionOf(fileName);
  if (isCfb(bytes)) {
    // OLE2: 한글 5.0 (구형 .doc/.xls 는 미지원)
    return ext === ".doc" || ext === ".xls" ? null : "hwp";
  }
  if (startsWith(bytes, ZIP_SIG)) return zipKind(bytes);
  if (ext === ".csv" || ext === ".tsv") return "csv";
  // 일부 PDF 는 앞에 쓰레기 바이트가 있다 — 확장자로 보조 판정
  return ext === ".pdf" ? "pdf" : null;
}

export function unsupportedFileMessage(fileName: string): string {
  const ext = extensionOf(fileName);
  if (ext === ".doc") return "구형 Word(.doc)는 지원하지 않습니다. Word 에서 .docx 로 저장한 뒤 올려 주세요.";
  if (ext === ".xls") return "구형 Excel(.xls)은 지원하지 않습니다. Excel 에서 .xlsx 또는 .csv 로 저장한 뒤 올려 주세요.";
  return `지원하지 않는 파일입니다: ${fileName} (PDF, Word .docx, 한글 .hwpx/.hwp, Excel .xlsx, CSV/TSV 가능)`;
}

export function parseStructuredDoc(bytes: Uint8Array, format: DocFormat, fileName = ""): StructuredDoc {
  switch (format) {
    case "docx":
      return parseDocx(bytes);
    case "hwpx":
      return parseHwpx(bytes);
    case "hwp":
      return parseHwp(bytes);
    case "xlsx":
      return parseXlsx(bytes);
    case "csv":
      return parseCsv(bytes, fileName);
    default: {
      const exhaustive: never = format;
      throw new DocParseError(`알 수 없는 형식: ${String(exhaustive)}`);
    }
  }
}

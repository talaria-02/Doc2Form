/**
 * 구조화 문서(Word .docx / 한글 .hwpx·.hwp) 공통 모델과 위치 기반 값 추출 (DOM 비의존 순수 로직).
 *
 * 위치 규칙 (같은 양식의 다른 파일에서도 동일 위치를 가리키도록 단순·결정적으로 정의):
 *  - blocks   : 본문 최상위 블록을 문서 순서대로. 한글은 표가 문단 안에 들어 있으므로 "문단 → 그 문단의 표들" 순.
 *  - tables   : blocks 중 표만 문서 순서대로 (tableIndex). 셀 안의 중첩 표는 셀 텍스트로 평탄화한다.
 *  - 셀 주소  : rowIndex = 표의 행 순서, colIndex = 그 행 안의 물리 셀 순서 (병합으로 빠진 셀은 세지 않음).
 */
import type { DocTarget } from "../shared/types";

export type DocFormat = "docx" | "hwpx" | "hwp" | "xlsx" | "csv";

export interface DocCell {
  text: string;
  colSpan: number;
  rowSpan: number;
}

export interface DocTable {
  tableIndex: number;
  rows: DocCell[][];
}

export type DocBlock = { kind: "paragraph"; text: string } | { kind: "table"; table: DocTable };

export interface StructuredDoc {
  format: DocFormat;
  blocks: DocBlock[];
  tables: DocTable[];
}

/** 파서가 만든 블록 목록(표의 tableIndex 미정)에서 문서 순서대로 tableIndex 를 매겨 모델을 완성한다 */
export function buildStructuredDoc(format: DocFormat, rawBlocks: readonly DocBlock[]): StructuredDoc {
  const tables: DocTable[] = [];
  const blocks = rawBlocks.map((block): DocBlock => {
    if (block.kind === "paragraph") return block;
    const table = { tableIndex: tables.length, rows: block.table.rows };
    tables.push(table);
    return { kind: "table", table };
  });
  return { format, blocks, tables };
}

export const FORMAT_LABEL: Record<DocFormat, string> = {
  docx: "Word",
  hwpx: "한글(HWPX)",
  hwp: "한글(HWP)",
  xlsx: "Excel",
  csv: "CSV/TSV",
};

export function describeDocTarget(target: DocTarget): string {
  return target.kind === "cell"
    ? `표${target.tableIndex + 1} ${target.rowIndex + 1}행 ${target.colIndex + 1}열`
    : `문단 ${target.blockIndex + 1}`;
}

export function docTargetKey(target: DocTarget): string {
  return target.kind === "cell" ? `c:${target.tableIndex}:${target.rowIndex}:${target.colIndex}` : `b:${target.blockIndex}`;
}

export function sameDocTarget(a: DocTarget | undefined, b: DocTarget | undefined): boolean {
  return a !== undefined && b !== undefined && docTargetKey(a) === docTargetKey(b);
}

export function cellAt(doc: StructuredDoc, tableIndex: number, rowIndex: number, colIndex: number): DocCell | undefined {
  return doc.tables[tableIndex]?.rows[rowIndex]?.[colIndex];
}

/** 위치의 원문 텍스트 (줄은 "\n"). 위치가 문서에 없으면 null */
export function extractDocText(doc: StructuredDoc, target: DocTarget): string | null {
  if (target.kind === "cell") return cellAt(doc, target.tableIndex, target.rowIndex, target.colIndex)?.text ?? null;
  const block = doc.blocks[target.blockIndex];
  return block?.kind === "paragraph" ? block.text : null;
}

const MAX_LABEL_LENGTH = 24;

function asLabel(text: string | undefined): string | null {
  const clean = (text ?? "").replace(/\s+/g, " ").trim();
  if (clean === "") return null;
  return clean.length > MAX_LABEL_LENGTH ? `${clean.slice(0, MAX_LABEL_LENGTH)}…` : clean;
}

/**
 * 새 필드의 기본 라벨 추천: 같은 행의 왼쪽 셀(머리글 칸) → 같은 열의 첫 행 → null.
 * 예: | 접수일자 | 2026. 12. 14 | 에서 값 셀을 누르면 "접수일자".
 */
export function suggestLabel(doc: StructuredDoc, target: DocTarget): string | null {
  if (target.kind !== "cell") return null;
  const row = doc.tables[target.tableIndex]?.rows[target.rowIndex];
  const left = target.colIndex > 0 ? asLabel(row?.[target.colIndex - 1]?.text) : null;
  if (left) return left;
  if (target.rowIndex === 0) return null;
  return asLabel(cellAt(doc, target.tableIndex, 0, target.colIndex)?.text);
}

/** 사용자에게 보여줄 파싱 오류 (한국어 안내 문구) */
export class DocParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DocParseError";
  }
}

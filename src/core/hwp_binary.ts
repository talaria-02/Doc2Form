/**
 * 구형 한글 HWP 5.0 (OLE2 / Compound File Binary) 경량 로컬 파서.
 *  - CFB: 헤더 → FAT/DIFAT → 디렉터리 → (미니)스트림을 메모리에서 직접 읽는다.
 *  - HWP: FileHeader 의 압축/암호/배포용 플래그 확인 → BodyText/Section* 를 raw deflate 해제(fflate) →
 *         레코드 트리(PARA_HEADER / PARA_TEXT / CTRL_HEADER 'tbl ' / LIST_HEADER)에서 문단·표 셀 텍스트 추출.
 * 외부 통신 없음 (INV-1). 참고 사양: 한글과컴퓨터 "한글 문서 파일 형식 5.0" 공개 문서.
 */
import { Inflate } from "fflate";
import { DocParseError, buildStructuredDoc, type DocBlock, type DocCell, type StructuredDoc } from "./doc_model";

// ---------------------------------------------------------------- CFB

const CFB_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const END_OF_CHAIN = 0xfffffffe;
const FREE_SECT = 0xffffffff;
const NO_STREAM = 0xffffffff;
const HEADER_DIFAT_COUNT = 109;
const DIR_ENTRY_SIZE = 128;
const ENTRY_STORAGE = 1;
const ENTRY_STREAM = 2;
const ENTRY_ROOT = 5;
const MINI_STREAM_CUTOFF = 4096;
/** 섹션 하나의 압축 해제 상한 및 전체 누적 상한 (deflate·CFB 폭탄 방지) */
export const MAX_SECTION_BYTES = 64 * 1024 * 1024;
export const MAX_TOTAL_SECTION_BYTES = 64 * 1024 * 1024;
export const MAX_HWP_SECTIONS = 64;
export const MAX_CFB_STREAMS = 128;
export const MAX_HWP_TABLE_ROWS = 2000;
const MAX_HWP_DEPTH = 16;
const MAX_SPAN = 64;

export function isCfb(bytes: Uint8Array): boolean {
  return CFB_MAGIC.every((b, i) => bytes[i] === b);
}

const corrupt = (): DocParseError => new DocParseError("HWP(OLE) 파일 구조가 손상되었습니다");

interface DirEntry {
  name: string;
  type: number;
  left: number;
  right: number;
  child: number;
  start: number;
  size: number;
}

/** CFB 의 모든 스트림을 "Storage/Stream" 경로 → 바이트로 읽는다 */
export function readCfbStreams(bytes: Uint8Array, wanted: (path: string) => boolean = () => true): Map<string, Uint8Array> {
  if (bytes.length < 512 || !isCfb(bytes)) throw new DocParseError("OLE2(CFB) 형식이 아닙니다");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u32 = (off: number): number => {
    if (off + 4 > bytes.length) throw corrupt();
    return view.getUint32(off, true);
  };
  const sectorShift = view.getUint16(0x1e, true);
  if (sectorShift !== 9 && sectorShift !== 12) throw corrupt();
  const sectorSize = 1 << sectorShift;
  const miniSectorSize = 64; // CFB 사양 고정값 (헤더 값을 믿지 않음)
  const miniCutoff = MINI_STREAM_CUTOFF;
  const totalSectors = Math.ceil(bytes.length / sectorSize);
  const sectorOffset = (s: number): number => (s + 1) * sectorSize;

  // DIFAT → FAT 섹터 목록
  const fatSectors: number[] = [];
  for (let i = 0; i < HEADER_DIFAT_COUNT; i++) {
    const s = u32(0x4c + i * 4);
    if (s !== FREE_SECT) fatSectors.push(s);
  }
  let difat = u32(0x44);
  for (let guard = 0; difat !== END_OF_CHAIN && difat !== FREE_SECT; guard++) {
    if (guard > totalSectors) throw corrupt();
    const base = sectorOffset(difat);
    const perSector = sectorSize / 4 - 1;
    for (let i = 0; i < perSector; i++) {
      const s = u32(base + i * 4);
      if (s !== FREE_SECT) fatSectors.push(s);
    }
    difat = u32(base + perSector * 4);
  }
  if (new Set(fatSectors).size !== fatSectors.length || fatSectors.some((s) => s >= totalSectors)) throw corrupt();
  const fat: number[] = fatSectors.flatMap((s) => Array.from({ length: sectorSize / 4 }, (_, i) => u32(sectorOffset(s) + i * 4)));

  /** 섹터 체인. 순환·범위 밖 섹터는 손상으로 처리 (작은 파일로 거대 할당/무한 루프 유도 차단) */
  const chain = (start: number, table: readonly number[], limit: number): number[] => {
    const out: number[] = [];
    const seen = new Set<number>();
    for (let s = start; s !== END_OF_CHAIN && s !== FREE_SECT; s = table[s] ?? END_OF_CHAIN) {
      if (s >= limit || seen.has(s)) throw corrupt();
      seen.add(s);
      out.push(s);
    }
    return out;
  };
  const readChain = (start: number): Uint8Array => {
    const sectors = chain(start, fat, totalSectors);
    const out = new Uint8Array(sectors.length * sectorSize);
    sectors.forEach((s, i) => {
      const off = sectorOffset(s);
      out.set(bytes.subarray(off, Math.min(off + sectorSize, bytes.length)), i * sectorSize);
    });
    return out;
  };

  // 디렉터리
  const dirBytes = readChain(u32(0x30));
  const dirView = new DataView(dirBytes.buffer);
  const entries: DirEntry[] = [];
  for (let off = 0; off + DIR_ENTRY_SIZE <= dirBytes.length; off += DIR_ENTRY_SIZE) {
    const nameLen = Math.min(64, dirView.getUint16(off + 0x40, true));
    let name = "";
    for (let i = 0; i + 2 < nameLen; i += 2) name += String.fromCharCode(dirView.getUint16(off + i, true));
    entries.push({
      name,
      type: dirView.getUint8(off + 0x42),
      left: dirView.getUint32(off + 0x44, true),
      right: dirView.getUint32(off + 0x48, true),
      child: dirView.getUint32(off + 0x4c, true),
      start: dirView.getUint32(off + 0x74, true),
      size: dirView.getUint32(off + 0x78, true),
    });
  }
  const root = entries[0];
  if (!root || root.type !== ENTRY_ROOT) throw corrupt();

  // 미니 스트림
  const miniStream = readChain(root.start).subarray(0, root.size);
  const miniFatBytes = readChain(u32(0x3c));
  const miniFatView = new DataView(miniFatBytes.buffer, miniFatBytes.byteOffset, miniFatBytes.byteLength);
  const miniFat = Array.from({ length: Math.floor(miniFatBytes.length / 4) }, (_, i) => miniFatView.getUint32(i * 4, true));
  let totalReadBytes = 0;
  const readStream = (entry: DirEntry): Uint8Array => {
    const out = (() => {
      if (entry.size < miniCutoff) {
        // 선언된 크기를 믿지 않고 실제 체인 길이로 제한 (조작된 파일의 거대 할당 방지)
        const sectors = chain(entry.start, miniFat, Math.ceil(miniStream.length / miniSectorSize));
        const buf = new Uint8Array(Math.min(entry.size, sectors.length * miniSectorSize));
        sectors.forEach((s, i) => {
          const piece = miniStream.subarray(s * miniSectorSize, (s + 1) * miniSectorSize);
          buf.set(piece.subarray(0, Math.max(0, Math.min(piece.length, buf.length - i * miniSectorSize))), i * miniSectorSize);
        });
        return buf;
      }
      return readChain(entry.start).subarray(0, entry.size);
    })();
    totalReadBytes += out.length;
    if (totalReadBytes > MAX_TOTAL_SECTION_BYTES) throw new DocParseError(HWP_MESSAGES.tooLarge);
    return out;
  };

  // 디렉터리 트리 순회 (반복형 — 긴 형제 체인으로 인한 스택 오버플로 방지). 필요한 스트림만 읽는다.
  const streams = new Map<string, Uint8Array>();
  const visited = new Set<number>();
  const stack: { index: number; prefix: string }[] = [{ index: root.child, prefix: "" }];
  while (stack.length > 0) {
    const { index, prefix } = stack.pop()!;
    if (index === NO_STREAM || visited.has(index)) continue;
    const entry = entries[index];
    if (!entry) continue;
    visited.add(index);
    stack.push({ index: entry.left, prefix }, { index: entry.right, prefix });
    const path = `${prefix}${entry.name}`;
    if (entry.type === ENTRY_STREAM && wanted(path)) {
      if (streams.size >= MAX_CFB_STREAMS) throw new DocParseError(HWP_MESSAGES.tooLarge);
      streams.set(path, readStream(entry));
    } else if (entry.type === ENTRY_STORAGE) {
      stack.push({ index: entry.child, prefix: `${path}/` });
    }
  }
  return streams;
}

// ---------------------------------------------------------------- HWP records

const HWPTAG_BEGIN = 0x10;
export const HWPTAG = {
  PARA_HEADER: HWPTAG_BEGIN + 50,
  PARA_TEXT: HWPTAG_BEGIN + 51,
  CTRL_HEADER: HWPTAG_BEGIN + 55,
  LIST_HEADER: HWPTAG_BEGIN + 56,
  TABLE: HWPTAG_BEGIN + 61,
} as const;
/** MAKE_4CHID('t','b','l',' ') */
export const CTRL_ID_TABLE = 0x74626c20;

interface HwpRecord {
  tag: number;
  level: number;
  data: Uint8Array;
  children: HwpRecord[];
}

function parseRecordTree(bytes: Uint8Array): HwpRecord[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const roots: HwpRecord[] = [];
  const stack: HwpRecord[] = [];
  let off = 0;
  while (off + 4 <= bytes.length) {
    const header = view.getUint32(off, true);
    off += 4;
    let size = header >>> 20;
    if (size === 0xfff) {
      if (off + 4 > bytes.length) break;
      size = view.getUint32(off, true);
      off += 4;
    }
    if (off + size > bytes.length) throw new DocParseError("HWP 본문 레코드가 잘려 있습니다 (손상된 파일)");
    const record: HwpRecord = { tag: header & 0x3ff, level: (header >>> 10) & 0x3ff, data: bytes.subarray(off, off + size), children: [] };
    off += size;
    while (stack.length > 0 && (stack[stack.length - 1]?.level ?? -1) >= record.level) stack.pop();
    const parent = stack[stack.length - 1];
    if (parent) parent.children.push(record);
    else roots.push(record);
    stack.push(record);
  }
  return roots;
}

/** 1 WCHAR 로 끝나는 제어 문자 (그 밖의 0~31 은 8 WCHAR 확장/인라인 제어) */
const CHAR_CONTROLS = new Set([0, 10, 13, 24, 25, 26, 27, 28, 29, 30, 31]);
const INLINE_TAB = 9;
const CONTROL_WCHARS = 8;

export function decodeParaText(data: Uint8Array): string {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let out = "";
  for (let i = 0; i + 1 < data.length; ) {
    const c = view.getUint16(i, true);
    if (c >= 32) {
      out += String.fromCharCode(c);
      i += 2;
    } else if (CHAR_CONTROLS.has(c)) {
      if (c === 10) out += "\n";
      else if (c === 30 || c === 31) out += " ";
      i += 2;
    } else {
      if (c === INLINE_TAB) out += "\t";
      i += CONTROL_WCHARS * 2;
    }
  }
  return out;
}

const u16 = (data: Uint8Array, off: number): number => (off + 2 <= data.length ? data[off]! | (data[off + 1]! << 8) : 0);
const u32le = (data: Uint8Array, off: number): number =>
  off + 4 <= data.length ? (data[off]! | (data[off + 1]! << 8) | (data[off + 2]! << 16) | (data[off + 3]! << 24)) >>> 0 : 0;

const paragraphText = (para: HwpRecord): string =>
  para.children.filter((r) => r.tag === HWPTAG.PARA_TEXT).map((r) => decodeParaText(r.data)).join("");

const tableControlsOf = (para: HwpRecord): HwpRecord[] =>
  para.children.filter((r) => r.tag === HWPTAG.CTRL_HEADER && u32le(r.data, 0) === CTRL_ID_TABLE);

interface RawCell {
  row: number;
  col: number;
  colSpan: number;
  rowSpan: number;
  paras: HwpRecord[];
}

/** 셀 텍스트: 문단 텍스트 + 문단 안 중첩 표를 평탄화 (재귀 깊이 제한) */
function cellText(paras: readonly HwpRecord[], depth = 0): string {
  if (depth > MAX_HWP_DEPTH) return "";
  return paras
    .flatMap((p) => [
      paragraphText(p),
      ...tableControlsOf(p).map((t) =>
        tableRows(t, depth + 1)
          .map((row) => row.map((c) => c.text).join(" "))
          .join("\n"),
      ),
    ])
    .join("\n");
}

/**
 * 표 컨트롤 하위: TABLE(행·열 수) → [LIST_HEADER(셀 주소) → 그 셀의 PARA_HEADER들]* .
 * LIST_HEADER: UINT16 문단수, UINT16, UINT32 속성 다음(오프셋 8)에 열 주소, 행 주소, 열 병합, 행 병합 (각 UINT16).
 */
function tableRows(ctrl: HwpRecord, depth = 0): DocCell[][] {
  if (depth > MAX_HWP_DEPTH) return [];
  const tableRecord = ctrl.children.find((r) => r.tag === HWPTAG.TABLE);
  const cells: RawCell[] = [];
  for (const record of ctrl.children) {
    if (record.tag === HWPTAG.LIST_HEADER) {
      cells.push({
        col: u16(record.data, 8),
        row: u16(record.data, 10),
        colSpan: Math.min(MAX_SPAN, Math.max(1, u16(record.data, 12))),
        rowSpan: Math.min(MAX_SPAN, Math.max(1, u16(record.data, 14))),
        paras: record.children.filter((r) => r.tag === HWPTAG.PARA_HEADER),
      });
    } else if (record.tag === HWPTAG.PARA_HEADER) {
      cells[cells.length - 1]?.paras.push(record);
    }
  }
  const byRow = new Map<number, RawCell[]>();
  for (const cell of cells) {
    if (cell.row >= MAX_HWP_TABLE_ROWS) continue;
    let list = byRow.get(cell.row);
    if (!list) {
      list = [];
      byRow.set(cell.row, list);
    }
    list.push(cell);
  }
  const declared = tableRecord ? u16(tableRecord.data, 4) : 0;
  let lastCellRow = 0;
  for (const rowIdx of byRow.keys()) {
    if (rowIdx + 1 > lastCellRow) lastCellRow = rowIdx + 1;
  }
  const rowCount = Math.min(MAX_HWP_TABLE_ROWS, Math.min(Math.max(declared, lastCellRow), lastCellRow + MAX_EMPTY_TRAILING_ROWS));
  return Array.from({ length: rowCount }, (_, r) =>
    (byRow.get(r) ?? [])
      .sort((a, b) => a.col - b.col)
      .map((c) => ({ text: cellText(c.paras, depth + 1), colSpan: c.colSpan, rowSpan: c.rowSpan })),
  );
}

/** 선언된 행 수가 실제 셀보다 클 때 허용하는 빈 행 수 (조작된 65535행 선언 방지) */
const MAX_EMPTY_TRAILING_ROWS = 8;

export function hwpSectionBlocks(section: Uint8Array): DocBlock[] {
  return parseRecordTree(section)
    .filter((r) => r.tag === HWPTAG.PARA_HEADER)
    .flatMap((para): DocBlock[] => [
      { kind: "paragraph", text: paragraphText(para) },
      ...tableControlsOf(para).map((ctrl): DocBlock => ({ kind: "table", table: { tableIndex: -1, rows: tableRows(ctrl) } })),
    ]);
}

// ---------------------------------------------------------------- HWP document

const HWP_SIGNATURE = "HWP Document File";
const FLAG_COMPRESSED = 1 << 0;
const FLAG_PASSWORD = 1 << 1;
const FLAG_DISTRIBUTION = 1 << 2;

export const HWP_MESSAGES = {
  encrypted: "암호가 설정된 한글 문서는 열 수 없습니다. 한글에서 암호를 해제한 뒤 다시 올려 주세요.",
  distribution: "배포용(보기 전용) 한글 문서는 본문이 암호화되어 있어 지원하지 않습니다. 원본 문서나 .hwpx 로 저장한 파일을 올려 주세요.",
  notHwp5: "HWP 5.0 문서가 아닙니다 (HWP 3.0 등 구버전은 지원하지 않음). 한글에서 .hwpx 로 저장한 뒤 다시 올려 주세요.",
  noBody: "HWP 본문(BodyText)을 찾을 수 없습니다. 한글에서 .hwpx 로 저장한 뒤 다시 올려 주세요.",
  inflate: "HWP 본문 압축을 풀 수 없습니다 (손상된 파일).",
  tooLarge: "HWP 본문이 너무 큽니다 (압축 해제 64MB 초과). 손상되었거나 비정상적인 파일입니다.",
} as const;

/** 스트리밍 inflate + 출력 상한 (deflate 폭탄 방지) */
function inflateSection(data: Uint8Array, remainingBudget: number): Uint8Array {
  const limit = Math.min(MAX_SECTION_BYTES, remainingBudget);
  const chunks: Uint8Array[] = [];
  let total = 0;
  let tooLarge = false;
  const inflater = new Inflate((chunk) => {
    total += chunk.length;
    if (total > limit) tooLarge = true;
    else chunks.push(chunk);
  });
  try {
    for (let off = 0; off < data.length && !tooLarge; off += INFLATE_INPUT_CHUNK) {
      inflater.push(data.subarray(off, off + INFLATE_INPUT_CHUNK), off + INFLATE_INPUT_CHUNK >= data.length);
    }
  } catch {
    throw new DocParseError(HWP_MESSAGES.inflate);
  }
  if (tooLarge) throw new DocParseError(HWP_MESSAGES.tooLarge);
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

const INFLATE_INPUT_CHUNK = 64 * 1024;

export function parseHwp(bytes: Uint8Array): StructuredDoc {
  const streams = readCfbStreams(bytes, (path) => path === "FileHeader" || /^BodyText\/Section\d+$/.test(path));
  const header = streams.get("FileHeader");
  const signature = header ? String.fromCharCode(...header.subarray(0, HWP_SIGNATURE.length)) : "";
  if (!header || signature !== HWP_SIGNATURE || header.length < 40 || header[35] !== 5) throw new DocParseError(HWP_MESSAGES.notHwp5);
  const flags = u32le(header, 36);
  if (flags & FLAG_PASSWORD) throw new DocParseError(HWP_MESSAGES.encrypted);
  if (flags & FLAG_DISTRIBUTION) throw new DocParseError(HWP_MESSAGES.distribution);

  const sections = [...streams.keys()]
    .map((path) => ({ path, m: /^BodyText\/Section(\d+)$/.exec(path) }))
    .filter((s): s is { path: string; m: RegExpExecArray } => s.m !== null)
    .sort((a, b) => Number(a.m[1]) - Number(b.m[1]));
  if (sections.length === 0) throw new DocParseError(HWP_MESSAGES.noBody);
  if (sections.length > MAX_HWP_SECTIONS) throw new DocParseError(HWP_MESSAGES.tooLarge);
  const compressed = (flags & FLAG_COMPRESSED) !== 0;
  let remainingBudget = MAX_TOTAL_SECTION_BYTES;
  const blocks = sections.flatMap(({ path }) => {
    const raw = streams.get(path) ?? new Uint8Array();
    const section = compressed ? inflateSection(raw, remainingBudget) : raw;
    remainingBudget -= section.length;
    if (remainingBudget < 0) throw new DocParseError(HWP_MESSAGES.tooLarge);
    return hwpSectionBlocks(section);
  });
  return buildStructuredDoc("hwp", blocks);
}

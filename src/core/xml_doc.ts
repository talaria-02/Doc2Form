/**
 * Word(.docx: word/document.xml) · 한글(.hwpx: Contents/section*.xml) XML → StructuredDoc.
 * 100% 로컬: fflate 로 ZIP 을 메모리에서 풀고 브라우저 내장 DOMParser 로 읽는다 (INV-1).
 * 네임스페이스 URI 문자열을 번들에 넣지 않도록 요소/속성은 localName 으로만 비교한다.
 */
import { Unzip, UnzipInflate, UnzipPassThrough, strFromU8, unzipSync } from "fflate";
import { DocParseError, buildStructuredDoc, type DocBlock, type DocCell, type StructuredDoc } from "./doc_model";

// ---------------------------------------------------------------- XML helpers

function parseXml(text: string, what: string): Document {
  const doc = new DOMParser().parseFromString(text, "application/xml");
  if (doc.getElementsByTagName("parsererror").length > 0) throw new DocParseError(`${what} XML 을 읽을 수 없습니다 (손상된 파일)`);
  return doc;
}

const kids = (el: Element, localName?: string): Element[] =>
  Array.from(el.children).filter((c) => localName === undefined || c.localName === localName);

const firstKid = (el: Element, localName: string): Element | undefined => kids(el, localName)[0];

function attr(el: Element | undefined, localName: string): string | null {
  if (!el) return null;
  return Array.from(el.attributes).find((a) => a.localName === localName)?.value ?? null;
}

const MAX_SPAN = 64;
const MAX_XML_DEPTH = 32;

function positiveInt(value: string | null, fallback = 1): number {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? Math.min(n, MAX_SPAN) : fallback;
}

const joinLines = (lines: readonly string[]): string => lines.join("\n");

/** 압축 해제 후 전체 누적 최대 크기 (다중 엔트리·헤더 위조 zip 폭탄 방어) */
export const MAX_ENTRY_BYTES = 64 * 1024 * 1024;
export const MAX_TOTAL_UNZIP_BYTES = 64 * 1024 * 1024;
export const MAX_MATCHED_ENTRIES = 64;
export const MAX_ZIP_ENTRIES = 2000;

/**
 * 지정 파일들만 스트리밍 압축 해제한다 (H-3).
 * ZIP 헤더의 originalSize 를 신뢰하지 않고 실제 해제 청크 바이트를 누적 계수해
 * 헤더 위조 및 다중 시트/섹션 누적 zip 폭탄을 해제 도중 즉시 차단한다.
 */
export function unzipEntries(bytes: Uint8Array, wanted: (name: string) => boolean): Record<string, Uint8Array> {
  // 1단계: 압축 해제(0바이트 할당) 없이 Central Directory 무결성·엔트리 수·선언 크기 총합 사전 검증
  let seenEntries = 0;
  let matchedCount = 0;
  let declaredTotal = 0;
  let oversized = false;
  let tooMany = false;
  const matchedNames = new Set<string>();
  try {
    unzipSync(bytes, {
      filter: (file) => {
        seenEntries += 1;
        if (seenEntries > MAX_ZIP_ENTRIES) {
          tooMany = true;
          return false;
        }
        if (!wanted(file.name)) return false;
        matchedCount += 1;
        if (matchedCount > MAX_MATCHED_ENTRIES) {
          tooMany = true;
          return false;
        }
        declaredTotal += file.originalSize;
        if (file.originalSize > MAX_ENTRY_BYTES || declaredTotal > MAX_TOTAL_UNZIP_BYTES) {
          oversized = true;
          return false;
        }
        matchedNames.add(file.name);
        return false;
      },
    });
  } catch {
    throw new DocParseError("압축(ZIP) 구조를 읽을 수 없습니다 (손상되었거나 암호가 걸린 파일)");
  }
  if (oversized) throw new DocParseError("문서 내부 파일이 너무 큽니다 (64MB 초과). 손상되었거나 비정상적인 파일입니다.");
  if (tooMany) throw new DocParseError("문서 내부 항목 수가 너무 많습니다. 손상되었거나 비정상적인 파일입니다.");
  if (matchedNames.size === 0) return {};

  // 2단계: 실제 해제 바이트를 스트리밍 계수해 헤더 크기 위조(0바이트 선언 등) 폭탄까지 차단
  const result: Record<string, Uint8Array> = {};
  let totalDecompressed = 0;
  let corruptZip = false;

  const unzipper = new Unzip();
  unzipper.register(UnzipPassThrough);
  unzipper.register(UnzipInflate);

  unzipper.onfile = (file) => {
    if (oversized || corruptZip || !matchedNames.has(file.name)) return;
    const chunks: Uint8Array[] = [];
    let entryBytes = 0;
    file.ondata = (err, chunk, final) => {
      if (err) {
        corruptZip = true;
        return;
      }
      if (oversized || corruptZip) return;
      entryBytes += chunk.length;
      totalDecompressed += chunk.length;
      if (entryBytes > MAX_ENTRY_BYTES || totalDecompressed > MAX_TOTAL_UNZIP_BYTES) {
        oversized = true;
        chunks.length = 0;
        return;
      }
      if (chunk.length > 0) chunks.push(chunk);
      if (final) {
        const merged = new Uint8Array(entryBytes);
        let off = 0;
        for (const c of chunks) {
          merged.set(c, off);
          off += c.length;
        }
        result[file.name] = merged;
      }
    };
    file.start();
  };

  try {
    unzipper.push(bytes, true);
  } catch {
    throw new DocParseError("압축(ZIP) 구조를 읽을 수 없습니다 (손상되었거나 암호가 걸린 파일)");
  }
  if (oversized) throw new DocParseError("문서 내부 파일이 너무 큽니다 (64MB 초과). 손상되었거나 비정상적인 파일입니다.");
  if (corruptZip) throw new DocParseError("압축(ZIP) 구조를 읽을 수 없습니다 (손상되었거나 암호가 걸린 파일)");
  return result;
}

// ---------------------------------------------------------------- DOCX

/** w:p 안의 텍스트: w:t / w:tab("\t") / w:br·w:cr("\n"). 삭제된 변경 추적 텍스트(w:delText)는 제외 */
function docxRunText(node: Element, depth = 0): string {
  if (depth > MAX_XML_DEPTH) return "";
  let out = "";
  for (const child of Array.from(node.children)) {
    switch (child.localName) {
      case "t":
        out += child.textContent ?? "";
        break;
      case "tab":
        out += "\t";
        break;
      case "br":
      case "cr":
        out += "\n";
        break;
      case "del":
      case "delText":
      case "pPr":
      case "rPr":
        break;
      default:
        out += docxRunText(child, depth + 1);
    }
  }
  return out;
}

/** 블록 컨테이너(body, sdtContent, 셀 등)의 직계 p/tbl 을 순서대로 펼친다 (w:sdt/customXml 은 투명하게 통과) */
function docxBlockElements(container: Element, depth = 0): Element[] {
  if (depth > MAX_XML_DEPTH) return [];
  return kids(container).flatMap((child) => {
    if (child.localName === "p" || child.localName === "tbl") return [child];
    if (child.localName === "sdt") {
      const content = firstKid(child, "sdtContent");
      return content ? docxBlockElements(content, depth + 1) : [];
    }
    if (child.localName === "customXml") return docxBlockElements(child, depth + 1);
    return [];
  });
}

/** 중첩 표를 포함한 셀/컨테이너의 텍스트 (문단 단위 줄바꿈) */
function docxContainerText(container: Element, depth = 0): string {
  if (depth > MAX_XML_DEPTH) return "";
  return joinLines(
    docxBlockElements(container, depth).map((el) =>
      el.localName === "p"
        ? docxRunText(el, depth + 1)
        : docxTableRows(el, depth + 1)
            .map((row) => row.map((c) => c.text).join(" "))
            .join("\n"),
    ),
  );
}

function docxTableRows(tbl: Element, depth = 0): DocCell[][] {
  if (depth > MAX_XML_DEPTH) return [];
  return kids(tbl, "tr").map((tr) =>
    kids(tr, "tc").map((tc) => {
      const tcPr = firstKid(tc, "tcPr");
      const gridSpan = tcPr ? firstKid(tcPr, "gridSpan") : undefined;
      return { text: docxContainerText(tc, depth + 1), colSpan: positiveInt(attr(gridSpan, "val")), rowSpan: 1 };
    }),
  );
}

export function parseDocxXml(documentXml: string): StructuredDoc {
  const xml = parseXml(documentXml, "word/document.xml");
  const body = Array.from(xml.getElementsByTagName("*")).find((el) => el.localName === "body");
  if (!body) throw new DocParseError("Word 본문(w:body)을 찾을 수 없습니다");
  const blocks = docxBlockElements(body).map(
    (el): DocBlock =>
      el.localName === "p"
        ? { kind: "paragraph", text: docxRunText(el) }
        : { kind: "table", table: { tableIndex: -1, rows: docxTableRows(el) } },
  );
  return buildStructuredDoc("docx", blocks);
}

export function parseDocx(bytes: Uint8Array): StructuredDoc {
  const entry = unzipEntries(bytes, (name) => name === "word/document.xml")["word/document.xml"];
  if (!entry) throw new DocParseError("word/document.xml 이 없습니다 — 올바른 Word(.docx) 파일이 아닙니다");
  return parseDocxXml(strFromU8(entry));
}

// ---------------------------------------------------------------- HWPX

/** hp:p 의 자기 텍스트 (hp:run > hp:t). 표 안의 텍스트는 제외 */
function hwpxParagraphText(p: Element): string {
  return kids(p, "run")
    .flatMap((run) => kids(run, "t"))
    .map(hwpxTextOf)
    .join("");
}

/** hp:t: 문자 + <hp:tab/> · <hp:lineBreak/> 같은 인라인 요소 */
function hwpxTextOf(t: Element): string {
  let out = "";
  for (const node of Array.from(t.childNodes)) {
    if (node.nodeType === 3 || node.nodeType === 4) out += node.nodeValue ?? "";
    else if (node.nodeType === 1) {
      const name = (node as Element).localName;
      if (name === "tab") out += "\t";
      else if (name === "lineBreak") out += "\n";
      else out += node.textContent ?? "";
    }
  }
  return out;
}

const hwpxTablesOf = (p: Element): Element[] => kids(p, "run").flatMap((run) => kids(run, "tbl"));

function hwpxCellText(tc: Element, depth = 0): string {
  if (depth > MAX_XML_DEPTH) return "";
  const subList = firstKid(tc, "subList");
  const paragraphs = subList ? kids(subList, "p") : [];
  return joinLines(
    paragraphs.flatMap((p) => [
      hwpxParagraphText(p),
      ...hwpxTablesOf(p).map((tbl) =>
        hwpxTableRows(tbl, depth + 1)
          .map((row) => row.map((c) => c.text).join(" "))
          .join("\n"),
      ),
    ]),
  );
}

function hwpxTableRows(tbl: Element, depth = 0): DocCell[][] {
  if (depth > MAX_XML_DEPTH) return [];
  return kids(tbl, "tr").map((tr) =>
    kids(tr, "tc").map((tc) => {
      const span = firstKid(tc, "cellSpan");
      return {
        text: hwpxCellText(tc, depth + 1),
        colSpan: positiveInt(attr(span, "colSpan")),
        rowSpan: positiveInt(attr(span, "rowSpan")),
      };
    }),
  );
}

export function hwpxSectionBlocks(sectionXml: string, name: string): DocBlock[] {
  const root = parseXml(sectionXml, name).documentElement;
  return kids(root, "p").flatMap((p): DocBlock[] => [
    { kind: "paragraph", text: hwpxParagraphText(p) },
    ...hwpxTablesOf(p).map((tbl): DocBlock => ({ kind: "table", table: { tableIndex: -1, rows: hwpxTableRows(tbl) } })),
  ]);
}

const SECTION_RE = /^Contents\/section(\d+)\.xml$/i;

export function parseHwpx(bytes: Uint8Array): StructuredDoc {
  const entries = unzipEntries(bytes, (name) => SECTION_RE.test(name));
  const sections = Object.keys(entries)
    .map((name) => ({ name, n: Number(SECTION_RE.exec(name)?.[1] ?? 0) }))
    .sort((a, b) => a.n - b.n);
  if (sections.length === 0) throw new DocParseError("Contents/section0.xml 이 없습니다 — 올바른 한글(.hwpx) 파일이 아닙니다");
  const blocks = sections.flatMap(({ name }) => hwpxSectionBlocks(strFromU8(entries[name] ?? new Uint8Array()), name));
  return buildStructuredDoc("hwpx", blocks);
}

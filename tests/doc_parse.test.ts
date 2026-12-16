// @vitest-environment jsdom
/**
 * Word(.docx) / 한글(.hwpx, .hwp 5.0) 로컬 파서 단위 테스트.
 * 픽스처는 scripts/doc_fixtures.mjs 로 메모리에서 생성한다 (네트워크 없음).
 */
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import {
  HWP_FLAGS,
  SAMPLE_ROWS,
  SAMPLE_ROWS_ALT,
  SAMPLE_TITLE,
  buildCfb,
  buildDocx,
  buildDocxXml,
  buildHwp,
  buildHwpSection,
  buildHwpx,
} from "../scripts/doc_fixtures.mjs";
import {
  buildStructuredDoc,
  cellAt,
  describeDocTarget,
  docTargetKey,
  extractDocText,
  sameDocTarget,
  suggestLabel,
  type StructuredDoc,
} from "../src/core/doc_model";
import { detectSourceFormat, parseStructuredDoc, unsupportedFileMessage } from "../src/core/doc_open";
import { HWP_MESSAGES, decodeParaText, hwpSectionBlocks, parseHwp, readCfbStreams } from "../src/core/hwp_binary";
import { hwpxSectionBlocks, parseDocx, parseDocxXml, parseHwpx } from "../src/core/xml_doc";

const valueOf = (doc: StructuredDoc, row: number): string | undefined => cellAt(doc, 0, row, 1)?.text;

function expectSampleStructure(doc: StructuredDoc, rows = SAMPLE_ROWS): void {
  expect(doc.tables).toHaveLength(1);
  expect(doc.tables[0]!.rows).toHaveLength(rows.length);
  rows.forEach(([label, value], r) => {
    expect(cellAt(doc, 0, r, 0)?.text).toBe(label);
    expect(valueOf(doc, r)).toBe(value);
  });
  expect(doc.blocks[0]).toEqual({ kind: "paragraph", text: SAMPLE_TITLE });
}

const FORMATS = [
  ["docx", (rows?: typeof SAMPLE_ROWS) => buildDocx(rows), parseDocx],
  ["hwpx", (rows?: typeof SAMPLE_ROWS) => buildHwpx(rows), parseHwpx],
  ["hwp", (rows?: typeof SAMPLE_ROWS) => buildHwp({ rows }), parseHwp],
] as const;

describe.each(FORMATS)("%s 파서", (format, build, parse) => {
  it("제목 문단과 표(항목|값) 셀 텍스트를 정확히 추출한다 (셀 안 여러 문단은 줄바꿈)", () => {
    const doc = parse(build());
    expect(doc.format).toBe(format);
    expectSampleStructure(doc);
    expect(valueOf(doc, 8)).toBe("KS B 0802 시험방법에 따름.\n시료는 의뢰인 제공품임.");
  });

  it("같은 양식의 다른 파일에서도 동일 셀 위치로 다른 값을 추출한다", () => {
    expectSampleStructure(parse(build(SAMPLE_ROWS_ALT)), SAMPLE_ROWS_ALT);
  });

  it("detectSourceFormat 이 매직 바이트로 형식을 판별한다", () => {
    expect(detectSourceFormat(`x.${format}`, build())).toBe(format);
    expect(parseStructuredDoc(build(), format).tables).toHaveLength(1);
  });

  it("파싱 + 9개 셀 추출이 50ms 미만", () => {
    const bytes = build();
    parse(bytes); // JIT 워밍업
    const started = performance.now();
    const doc = parse(bytes);
    const values = SAMPLE_ROWS.map((_, r) => extractDocText(doc, { kind: "cell", tableIndex: 0, rowIndex: r, colIndex: 1 }));
    const elapsed = performance.now() - started;
    expect(values.every((v) => v !== null)).toBe(true);
    expect(elapsed).toBeLessThan(50);
  });
});

describe("DOCX 세부 규칙", () => {
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  const wrap = (body: string): string => `<w:document ${W}><w:body>${body}</w:body></w:document>`;

  it("w:tab / w:br 은 탭·줄바꿈, 삭제된 변경 추적 텍스트(w:delText)는 제외", () => {
    const doc = parseDocxXml(
      wrap(`<w:p><w:r><w:t>A</w:t><w:tab/><w:t>B</w:t><w:br/><w:t>C</w:t></w:r><w:del><w:r><w:delText>지움</w:delText></w:r></w:del></w:p>`),
    );
    expect(doc.blocks).toEqual([{ kind: "paragraph", text: "A\tB\nC" }]);
  });

  it("콘텐츠 컨트롤(w:sdt) 안의 문단도 본문 순서대로 펼치고 gridSpan 을 colSpan 으로 읽는다", () => {
    const doc = parseDocxXml(
      wrap(
        `<w:sdt><w:sdtContent><w:p><w:r><w:t>안</w:t></w:r></w:p></w:sdtContent></w:sdt>` +
          `<w:tbl><w:tr><w:tc><w:tcPr><w:gridSpan w:val="2"/></w:tcPr><w:p><w:r><w:t>병합</w:t></w:r></w:p></w:tc></w:tr></w:tbl>`,
      ),
    );
    expect(doc.blocks[0]).toEqual({ kind: "paragraph", text: "안" });
    expect(doc.tables[0]!.rows[0]![0]).toEqual({ text: "병합", colSpan: 2, rowSpan: 1 });
  });

  it("셀 안 중첩 표는 셀 텍스트로 평탄화하고 별도 tableIndex 를 매기지 않는다", () => {
    const doc = parseDocxXml(
      wrap(
        `<w:tbl><w:tr><w:tc><w:p><w:r><w:t>바깥</w:t></w:r></w:p>` +
          `<w:tbl><w:tr><w:tc><w:p><w:r><w:t>a</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>b</w:t></w:r></w:p></w:tc></w:tr></w:tbl>` +
          `</w:tc></w:tr></w:tbl>`,
      ),
    );
    expect(doc.tables).toHaveLength(1);
    expect(cellAt(doc, 0, 0, 0)?.text).toBe("바깥\na b");
  });

  it("문서 XML 이 깨졌거나 본문이 없으면 한국어 오류", () => {
    expect(() => parseDocxXml("<w:document")).toThrow(/손상된 파일/);
    expect(() => parseDocxXml(`<w:document ${W}></w:document>`)).toThrow(/w:body/);
    expect(() => parseDocx(zipSync({ "a.txt": strToU8("x") }))).toThrow(/word\/document\.xml/);
    expect(() => parseDocx(new Uint8Array([1, 2, 3]))).toThrow(/ZIP/);
  });

  it("buildDocxXml 픽스처 XML 을 직접 파싱해도 같은 결과", () => {
    expectSampleStructure(parseDocxXml(buildDocxXml()));
  });
});

describe("HWPX 세부 규칙", () => {
  const NS = 'xmlns:hs="urn:hs" xmlns:hp="urn:hp"';

  it("hp:tab / hp:lineBreak 처리, 표가 든 문단은 '문단 → 표' 순서의 블록이 된다", () => {
    const blocks = hwpxSectionBlocks(
      `<hs:sec ${NS}><hp:p><hp:run><hp:t>가<hp:tab/>나<hp:lineBreak/>다</hp:t></hp:run></hp:p>` +
        `<hp:p><hp:run><hp:tbl><hp:tr><hp:tc><hp:subList><hp:p><hp:run><hp:t>셀</hp:t></hp:run></hp:p></hp:subList>` +
        `<hp:cellSpan colSpan="3" rowSpan="2"/></hp:tc></hp:tr></hp:tbl></hp:run></hp:p></hs:sec>`,
      "section0.xml",
    );
    expect(blocks[0]).toEqual({ kind: "paragraph", text: "가\t나\n다" });
    expect(blocks[1]).toEqual({ kind: "paragraph", text: "" });
    expect(blocks[2]).toEqual({ kind: "table", table: { tableIndex: -1, rows: [[{ text: "셀", colSpan: 3, rowSpan: 2 }]] } });
  });

  it("여러 section 파일을 번호 순서(section2 < section10)로 이어 붙인다", () => {
    const sec = (t: string): Uint8Array => strToU8(`<hs:sec ${NS}><hp:p><hp:run><hp:t>${t}</hp:t></hp:run></hp:p></hs:sec>`);
    const doc = parseHwpx(zipSync({ "Contents/section10.xml": sec("열"), "Contents/section2.xml": sec("둘") }));
    expect(doc.blocks.map((b) => (b.kind === "paragraph" ? b.text : ""))).toEqual(["둘", "열"]);
  });

  it("section 이 없으면 한국어 오류", () => {
    expect(() => parseHwpx(zipSync({ mimetype: strToU8("application/hwp+zip") }))).toThrow(/올바른 한글/);
  });
});

function hwp5Header(flags: number): Uint8Array {
  const header = new Uint8Array(256);
  header.set(strToU8("HWP Document File"));
  header[35] = 5;
  header[36] = flags;
  return header;
}

describe("HWP 5.0 바이너리", () => {
  it("비압축 본문도 읽는다", () => {
    expectSampleStructure(parseHwp(buildHwp({ flags: 0 })));
  });

  it("암호 설정 문서는 명확한 한국어 안내로 거부한다", () => {
    expect(() => parseHwp(buildHwp({ flags: HWP_FLAGS.compressed | HWP_FLAGS.password }))).toThrow(HWP_MESSAGES.encrypted);
  });

  it("배포용(보기 전용) 문서는 명확한 한국어 안내로 거부한다", () => {
    expect(() => parseHwp(buildHwp({ flags: HWP_FLAGS.compressed | HWP_FLAGS.distribution }))).toThrow(HWP_MESSAGES.distribution);
  });

  it("FileHeader 가 HWP 5.0 이 아니거나 본문이 없으면 안내 메시지", () => {
    expect(() => parseHwp(buildCfb([{ path: "FileHeader", data: strToU8("HWP Document File V3.00") }]))).toThrow(HWP_MESSAGES.notHwp5);
    expect(() => parseHwp(buildCfb([{ path: "FileHeader", data: hwp5Header(0) }]))).toThrow(HWP_MESSAGES.noBody);
  });

  it("압축 플래그인데 본문 deflate 가 깨졌으면 손상 안내", () => {
    const broken = buildCfb([
      { path: "FileHeader", data: hwp5Header(HWP_FLAGS.compressed) },
      { path: "BodyText/Section0", data: new Uint8Array([0xff, 0xff, 0xff, 0xff]) },
    ]);
    expect(() => parseHwp(broken)).toThrow(/압축|손상/);
  });

  it("CFB 가 아니거나 잘린 파일은 거부한다", () => {
    expect(() => readCfbStreams(strToU8("not a cfb file at all"))).toThrow(/OLE2/);
    expect(() => readCfbStreams(buildHwp().subarray(0, 600))).toThrow();
  });

  it("CFB 스트림을 저장소 경로로 읽는다", () => {
    const streams = readCfbStreams(buildCfb([{ path: "A", data: strToU8("hello") }, { path: "S/B", data: strToU8("world") }]));
    expect(new TextDecoder().decode(streams.get("A"))).toBe("hello");
    expect(new TextDecoder().decode(streams.get("S/B"))).toBe("world");
  });

  it("PARA_TEXT 제어 문자: 줄바꿈(10)·탭(9, 8WCHAR)·확장 제어(8WCHAR)·고정폭 빈칸(31)", () => {
    const codes = [0x41, 10, 0x42, 9, 0, 0, 0, 0, 0, 0, 9, 0x43, 11, 1, 2, 3, 4, 5, 6, 11, 0x44, 31, 0x45, 13];
    expect(decodeParaText(new Uint8Array(new Uint16Array(codes).buffer))).toBe("A\nB\tCD E");
  });
});

describe("악성/손상 입력 방어 (코드 리뷰 반영)", () => {
  const sectorOf = (index: number): number => (index + 1) * 512;

  it("FAT 체인 순환(자기 참조)은 무한 루프·거대 할당 없이 손상으로 거부한다", () => {
    const cfb = buildHwp().slice();
    const view = new DataView(cfb.buffer);
    const firstDir = view.getUint32(0x30, true);
    view.setUint32(sectorOf(0) + firstDir * 4, firstDir, true); // 디렉터리 섹터가 자기 자신을 가리킴
    expect(() => readCfbStreams(cfb)).toThrow(/손상/);
  });

  it("DIFAT 가 파일 밖 섹터나 중복 섹터를 가리키면 거부한다", () => {
    const outside = buildHwp().slice();
    new DataView(outside.buffer).setUint32(0x4c, 999_999, true);
    expect(() => readCfbStreams(outside)).toThrow(/손상/);
    const dup = buildHwp().slice();
    new DataView(dup.buffer).setUint32(0x50, 0, true); // 두 번째 DIFAT 슬롯도 섹터 0
    new DataView(dup.buffer).setUint32(0x2c, 2, true);
    expect(() => readCfbStreams(dup)).toThrow(/손상/);
  });

  it("비표준 섹터 크기 헤더는 거부한다", () => {
    const cfb = buildHwp().slice();
    new DataView(cfb.buffer).setUint16(0x1e, 20, true);
    expect(() => readCfbStreams(cfb)).toThrow(/손상/);
  });

  it("ZIP 헤더가 거대한 압축 해제 크기를 선언하면 할당 전에 거부한다", () => {
    const zip = buildDocx().slice();
    const view = new DataView(zip.buffer);
    for (let off = 0; off + 46 <= zip.length; off++) {
      if (view.getUint32(off, true) === 0x02014b50) view.setUint32(off + 24, 0xfffffff0, true); // 중앙 디렉터리 원본 크기 위조
    }
    expect(() => parseDocx(zip)).toThrow(/너무 큽니다|ZIP/);
  });

  it("HWP 표가 65535행을 선언해도 실제 셀 행 기준(+소량)으로 제한된다", () => {
    const section = buildHwpSection().slice();
    const view = new DataView(section.buffer);
    const tableHeader = (77 | (2 << 10) | (20 << 20)) >>> 0; // TABLE, level 2, 20 bytes
    let patched = false;
    for (let off = 0; off + 10 <= section.length; off++) {
      if (view.getUint32(off, true) === tableHeader) {
        view.setUint16(off + 4 + 4, 65535, true);
        patched = true;
        break;
      }
    }
    expect(patched).toBe(true);
    const started = performance.now();
    const blocks = hwpSectionBlocks(section);
    const table = blocks.find((b) => b.kind === "table");
    expect(table?.kind === "table" && table.table.rows.length).toBeLessThanOrEqual(SAMPLE_ROWS.length + 8);
    expect(performance.now() - started).toBeLessThan(200);
  });
});

describe("detectSourceFormat / 안내 문구", () => {
  it("PDF 매직, 알 수 없는 ZIP, 구형 .doc, 확장자 보조 판정", () => {
    expect(detectSourceFormat("a.pdf", strToU8("%PDF-1.7"))).toBe("pdf");
    expect(detectSourceFormat("a.pdf", strToU8("\n%PDF-1.7"))).toBe("pdf");
    expect(detectSourceFormat("a.zip", zipSync({ "x.txt": strToU8("x") }))).toBeNull();
    expect(detectSourceFormat("a.doc", buildCfb([{ path: "WordDocument", data: strToU8("x") }]))).toBeNull();
    expect(detectSourceFormat("a.txt", strToU8("hello"))).toBeNull();
    expect(detectSourceFormat("a.zip", strToU8("PK\u0003\u0004broken"))).toBeNull();
  });

  it("미지원 파일 안내", () => {
    expect(unsupportedFileMessage("old.doc")).toMatch(/\.docx 로 저장/);
    expect(unsupportedFileMessage("a.txt")).toMatch(/지원하지 않는 파일/);
  });
});

describe("doc_model", () => {
  const doc = parseDocx(buildDocx());

  it("extractDocText: 셀·문단·범위 밖·표 블록", () => {
    expect(extractDocText(doc, { kind: "cell", tableIndex: 0, rowIndex: 0, colIndex: 1 })).toBe("KTR-2026-12345");
    expect(extractDocText(doc, { kind: "block", blockIndex: 0 })).toBe(SAMPLE_TITLE);
    expect(extractDocText(doc, { kind: "block", blockIndex: 1 })).toBeNull(); // 표 블록
    expect(extractDocText(doc, { kind: "block", blockIndex: 99 })).toBeNull();
    expect(extractDocText(doc, { kind: "cell", tableIndex: 3, rowIndex: 0, colIndex: 0 })).toBeNull();
  });

  it("suggestLabel: 왼쪽 머리글 셀 → 첫 행 같은 열 → null, 긴 라벨은 말줄임", () => {
    expect(suggestLabel(doc, { kind: "cell", tableIndex: 0, rowIndex: 1, colIndex: 1 })).toBe("접수일자");
    expect(suggestLabel(doc, { kind: "block", blockIndex: 0 })).toBeNull();
    expect(suggestLabel(doc, { kind: "cell", tableIndex: 0, rowIndex: 0, colIndex: 0 })).toBeNull();
    const cell = (text: string): { text: string; colSpan: number; rowSpan: number } => ({ text, colSpan: 1, rowSpan: 1 });
    const grid = buildStructuredDoc("docx", [
      { kind: "table", table: { tableIndex: -1, rows: [[cell("아주 긴 머리글 텍스트가 스물네 글자를 넘어가면 잘립니다")], [cell("값")]] } },
    ]);
    expect(suggestLabel(grid, { kind: "cell", tableIndex: 0, rowIndex: 1, colIndex: 0 })).toMatch(/…$/);
  });

  it("describeDocTarget / docTargetKey / sameDocTarget", () => {
    const cell = { kind: "cell", tableIndex: 0, rowIndex: 2, colIndex: 1 } as const;
    expect(describeDocTarget(cell)).toBe("표1 3행 2열");
    expect(describeDocTarget({ kind: "block", blockIndex: 4 })).toBe("문단 5");
    expect(docTargetKey(cell)).toBe("c:0:2:1");
    expect(sameDocTarget(cell, { ...cell })).toBe(true);
    expect(sameDocTarget(cell, undefined)).toBe(false);
    expect(sameDocTarget(cell, { kind: "block", blockIndex: 0 })).toBe(false);
  });
});

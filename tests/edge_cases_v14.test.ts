// @vitest-environment jsdom
import { strToU8, zipSync } from "fflate";
import { beforeEach, describe, expect, it } from "vitest";
import { fillFields, fillFieldsAsync, injectValue, undoSnapshot } from "../src/content/injector";
import { applyTransform } from "../src/core/postprocess";
import { parseXlsx } from "../src/core/xlsx_doc";
import { isTransformKind } from "../src/shared/types";

beforeEach(() => {
  document.body.innerHTML = "";
});

describe("TDD 1 — 한국형 쪼개진 입력칸 (split_1 / split_2 / split_3)", () => {
  it("전화번호·사업자번호·이메일·성적서번호에서 각 조각을 정확히 추출한다", () => {
    expect(isTransformKind("split_1")).toBe(true);
    expect(isTransformKind("split_2")).toBe(true);
    expect(isTransformKind("split_3")).toBe(true);

    // 전화번호 (앞에 'Tel. ' 접두어가 붙어도 숫자 하이픈 토큰에서 추출)
    expect(applyTransform("Tel. 02-1234-5678", "split_1")).toBe("02");
    expect(applyTransform("Tel. 02-1234-5678", "split_2")).toBe("1234");
    expect(applyTransform("Tel. 02-1234-5678", "split_3")).toBe("5678");

    // 사업자등록번호
    expect(applyTransform("123-45-67890", "split_1")).toBe("123");
    expect(applyTransform("123-45-67890", "split_2")).toBe("45");
    expect(applyTransform("123-45-67890", "split_3")).toBe("67890");

    // 이메일 (id @ domain)
    expect(applyTransform("담당자: qa.test@ktr.or.kr", "split_1")).toBe("qa.test");
    expect(applyTransform("담당자: qa.test@ktr.or.kr", "split_2")).toBe("ktr.or.kr");
    expect(applyTransform("담당자: qa.test@ktr.or.kr", "split_3")).toBe("");

    // 성적서 번호
    expect(applyTransform("KTR-2026-12345", "split_1")).toBe("KTR");
    expect(applyTransform("KTR-2026-12345", "split_2")).toBe("2026");
    expect(applyTransform("KTR-2026-12345", "split_3")).toBe("12345");
  });
});

describe("TDD 2 — 커스텀 달력 (AntD DatePicker Enter 확정)", () => {
  it("Enter 키 없이 blur 되면 값을 초기화하는 커스텀 DatePicker 에도 날짜를 보정·확정한다", () => {
    document.body.innerHTML = `
      <div class="ant-picker">
        <div class="ant-picker-input">
          <input id="dp" type="text" placeholder="Select date" />
        </div>
      </div>`;
    const input = document.getElementById("dp") as HTMLInputElement;
    let committed = "";
    let draft = "";
    input.addEventListener("input", () => {
      draft = input.value;
    });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") committed = draft;
    });
    input.addEventListener("blur", () => {
      // 실제 AntD rc-picker 처럼 Enter 로 확정 안 된 draft 는 blur 시 이전 확정값으로 되돌림
      input.value = committed;
    });

    expect(injectValue(input, "2026년 12월 14일")).toEqual({ ok: true });
    expect(committed).toBe("2026-12-14");
    expect(input.value).toBe("2026-12-14");
  });
});

describe("TDD 3 — Excel (.xlsx) 병합 셀(<mergeCells>) & 숨김 시트(state=hidden)", () => {
  it("state='hidden' / 'veryHidden' 시트는 건너뛰고 보이는 시트의 mergeCells 를 colSpan/rowSpan 으로 반영한다", () => {
    const wbXml =
      `<?xml version="1.0" encoding="UTF-8"?>` +
      `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
      `<sheets>` +
      `<sheet name="숨김코드표" sheetId="1" state="hidden" r:id="rId1"/>` +
      `<sheet name="매우숨김" sheetId="2" state="veryHidden" r:id="rId2"/>` +
      `<sheet name="시험성적서" sheetId="3" r:id="rId3"/>` +
      `</sheets></workbook>`;
    const relsXml =
      `<?xml version="1.0" encoding="UTF-8"?>` +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>` +
      `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>` +
      `<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet3.xml"/>` +
      `</Relationships>`;
    const hiddenSheet =
      `<?xml version="1.0" encoding="UTF-8"?>` +
      `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>` +
      `<row r="1"><c r="A1" t="inlineStr"><is><t>내부코드</t></is></c></row>` +
      `</sheetData></worksheet>`;
    const visibleSheet =
      `<?xml version="1.0" encoding="UTF-8"?>` +
      `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>` +
      `<row r="1"><c r="A1" t="inlineStr"><is><t>시험성적서 제목</t></is></c></row>` +
      `<row r="2"><c r="A2" t="inlineStr"><is><t>시료정보</t></is></c><c r="B2" t="inlineStr"><is><t>스테인리스 볼트</t></is></c></row>` +
      `<row r="3"><c r="B3" t="inlineStr"><is><t>M8 규격</t></is></c></row>` +
      `</sheetData>` +
      `<mergeCells count="2"><mergeCell ref="A1:B1"/><mergeCell ref="A2:A3"/></mergeCells>` +
      `</worksheet>`;

    const bytes = zipSync({
      "xl/workbook.xml": strToU8(wbXml),
      "xl/_rels/workbook.xml.rels": strToU8(relsXml),
      "xl/worksheets/sheet1.xml": strToU8(hiddenSheet),
      "xl/worksheets/sheet2.xml": strToU8(hiddenSheet),
      "xl/worksheets/sheet3.xml": strToU8(visibleSheet),
    });

    const doc = parseXlsx(bytes);
    // 숨김 시트 2개는 제외되고 보이는 "시험성적서" 1개만 남아야 함
    expect(doc.tables).toHaveLength(1);
    const rows = doc.tables[0]!.rows;
    // 1행: A1:B1 가로 병합 → 셀 1개, colSpan=2
    expect(rows[0]).toHaveLength(1);
    expect(rows[0]![0]).toEqual({ text: "시험성적서 제목", colSpan: 2, rowSpan: 1 });
    // 2행: A2:A3 세로 병합 → A2 는 rowSpan=2, B2 는 일반 셀
    expect(rows[1]![0]).toEqual({ text: "시료정보", colSpan: 1, rowSpan: 2 });
    expect(rows[1]![1]).toEqual({ text: "스테인리스 볼트", colSpan: 1, rowSpan: 1 });
    // 3행: A3 는 A2 에 흡수되어 생략되고 B3 만 1칸으로 남음
    expect(rows[2]).toHaveLength(1);
    expect(rows[2]![0]).toEqual({ text: "M8 규격", colSpan: 1, rowSpan: 1 });
  });
});

describe("TDD 4 — maxlength 초과 차단 + 연쇄 드롭다운 재시도 + SPA/ID변경 시나리오", () => {
  it("maxlength 보다 긴 값은 조용히 잘라내지 않고 원래 값을 유지한 채 명확한 실패 이유를 보고한다", () => {
    document.body.innerHTML = `<input id="tel1" type="text" maxlength="4" value="" />`;
    const input = document.getElementById("tel1") as HTMLInputElement;

    const { result } = fillFields(document, [
      { fieldId: "f-tel", label: "전화 앞자리", selector: "#tel1", value: "010-1234-5678" },
    ]);
    expect(result.filledCount).toBe(0);
    expect(result.failedFields).toHaveLength(1);
    expect(result.failedFields[0]?.reason).toContain("4자");
    expect(input.value).toBe("");

    // 분할된 3글자는 정상 통과
    const ok = fillFields(document, [{ fieldId: "f-tel", label: "전화 앞자리", selector: "#tel1", value: "010" }]);
    expect(ok.result.filledCount).toBe(1);
    expect(input.value).toBe("010");
  });

  it("1번 드롭다운(시/도) 선택 후 80ms 뒤에 채워지는 2번 드롭다운(시/군/구)도 fillFieldsAsync 로 자동 성공한다", async () => {
    document.body.innerHTML = `
      <select id="sido">
        <option value="">선택</option>
        <option value="GG">경기도</option>
        <option value="SE">서울특별시</option>
      </select>
      <select id="sigungu">
        <option value="">시/도를 먼저 선택하세요</option>
      </select>`;
    const sido = document.getElementById("sido") as HTMLSelectElement;
    const sigungu = document.getElementById("sigungu") as HTMLSelectElement;
    sido.addEventListener("change", () => {
      setTimeout(() => {
        sigungu.innerHTML =
          sido.value === "GG"
            ? `<option value="">선택</option><option value="SN">성남시</option><option value="SW">수원시</option>`
            : `<option value="">선택</option><option value="GN">강남구</option>`;
      }, 80);
    });

    const { result, snapshot } = await fillFieldsAsync(document, [
      { fieldId: "f1", label: "시/도", selector: "#sido", value: "경기도" },
      { fieldId: "f2", label: "시/군/구", selector: "#sigungu", value: "성남시" },
    ]);
    expect(result.filledCount).toBe(2);
    expect(sido.value).toBe("GG");
    expect(sigungu.value).toBe("SN");
    expect(undoSnapshot(snapshot)).toBe(2);
    expect(sido.selectedIndex).toBe(0);
  });

  it("SPA 페이지 전환·DOM 재생성·ID 변경 뒤에도 labelAnchor 복구와 안전 Undo 가 정상 동작한다", async () => {
    document.body.innerHTML = `
      <div id="page">
        <label for="old_id">성적서 번호</label><input id="old_id" value="초기값" />
      </div>`;
    const first = await fillFieldsAsync(document, [
      { fieldId: "f1", label: "성적서 번호", selector: "#old_id", labelAnchor: "성적서 번호", value: "KTR-1" },
    ]);
    expect(first.result.filledCount).toBe(1);

    // SPA 페이지 전환으로 DOM 교체 + ID 변경 시뮬레이션
    document.getElementById("page")!.innerHTML = `
      <label for="new_hash_999">성적서 번호</label><input id="new_hash_999" value="" />`;
    // 이전 페이지 스냅샷 Undo 는 에러 없이 0건 복원
    expect(undoSnapshot(first.snapshot)).toBe(0);

    // 바뀐 페이지에서 옛 selector("#old_id") 로 주입해도 labelAnchor 로 자동 복구
    const second = await fillFieldsAsync(document, [
      { fieldId: "f1", label: "성적서 번호", selector: "#old_id", labelAnchor: "성적서 번호", value: "KTR-2" },
    ]);
    expect(second.result.filledCount).toBe(1);
    expect((document.getElementById("new_hash_999") as HTMLInputElement).value).toBe("KTR-2");
  });
});
